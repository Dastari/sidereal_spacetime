/**
 * A guest aboard learns what the owner changed only of the rooms in sight (#493).
 *
 * The owner has moved one thing in every room, each by an amount of its own. The guest subscribes to
 * every public view: the amounts of the rooms the server shows must be there, all others nowhere.
 */
import assert from "node:assert/strict";
import { DbConnection, tables } from "../packages/net/src/generated";
import { prefabShipObjects } from "../packages/sim/src/prefab-deck-objects";
import { isRoomSocket } from "../packages/content/src/wayfarer-furnishings";
import type { ownerSql } from "./lifecycle-smoke";
import { STARTER_CATALOG, STARTER_PREFAB } from "./native-starter-smoke";

const text = (v: unknown) =>
  JSON.stringify(v, (_, x) => (typeof x === "bigint" ? String(x) : x));

export async function visitorRoomsSmoke(options: {
  host: string;
  database: string;
  client: () => Promise<{ connection: DbConnection; token: string }>;
  wait: (fn: () => boolean, label: string) => Promise<void>;
  sql: ReturnType<typeof ownerSql>;
  /** Changes a table, as the owner of the test database. */
  write: (statement: string) => void;
}) {
  const { client, wait, write } = options,
    open: DbConnection[] = [];
  const enter = async (name: string) => {
    const { connection: c, token } = await client();
    open.push(c);
    await c.reducers.enterLab({ name });
    await c.reducers.claimInputControl({});
    await wait(() => c.db.ownWorldAdmission.count() === 1n, `${name} aboard`);
    return { c, token, actor: () => [...c.db.ownCharacters.iter()][0]! };
  };
  try {
    const host = await enter("Room Host"),
      guest = await enter("Room Guest"),
      { shipId } = host.actor();

    const moved = new Map<string, { source: string; dx: number }>();
    for (const { sourceId, room } of prefabShipObjects(
      STARTER_PREFAB,
      STARTER_CATALOG,
    ))
      // Only things in the sockets of a room can be moved.
      if (room && isRoomSocket(sourceId) && !moved.has(room))
        moved.set(room, { source: sourceId, dx: (moved.size * 8 + 1) / 1024 });
    assert(moved.size > 1, "the starter ship has several furnished rooms");
    const overrides = Object.fromEntries(
      [...moved.values()].map(({ source, dx }) => [
        source,
        { dx, dy: 0, yaw: 0, snap: false, deleted: false },
      ]),
    );
    write(
      `INSERT INTO ship_furnishing_state (ship_id, revision, overrides_json) VALUES ('${shipId}', 1, '${JSON.stringify(overrides)}')`,
    );

    let spyReady = false;
    const spy = DbConnection.builder()
      .withUri(options.host)
      .withDatabaseName(options.database)
      .withToken(guest.token)
      .onConnect((c) => {
        c.subscriptionBuilder()
          .onApplied(() => (spyReady = true))
          .subscribe(Object.values(tables) as never);
      })
      .build();
    open.push(spy);
    await wait(() => spyReady, "guest subscribed to every view");
    const told = () => {
      const all = Object.keys(tables)
        .flatMap((key) => {
          const table = (
            spy.db as unknown as Record<string, { iter(): Iterable<unknown> }>
          )[key];
          return [...table.iter()].map(text);
        })
        .join("\n");
      return [...moved].flatMap(([room, { dx }]) =>
        all.includes(`:${dx},`) ? [`room-${room}`] : [],
      );
    };
    assert.deepEqual(told(), [], "from their own ship a player learns nothing");

    // Alongside, then aboard with an invitation.
    const [at] = options.sql(
      ["x", "y", "cell_x", "cell_y"],
      `ship_world_motion WHERE ship_id = '${shipId}'`,
    );
    write(
      `UPDATE ship_world_motion SET x = ${Number(at.x) + 30}, y = ${Number(at.y) + 30}, cell_x = ${at.cell_x}, cell_y = ${at.cell_y}, vx = 0, vy = 0, omega = 0, motion_id = 0 WHERE ship_id = '${guest.actor().shipId}'`,
    );
    const [instance] = options.sql(
      ["revision"],
      `construction_instance WHERE id = '${shipId}'`,
    );
    const flight = [...host.c.db.ownAuthoredFlights.iter()].find(
      (f) => f.shipId === shipId,
    )!;
    await host.c.reducers.grantShipPassenger({
      shipId,
      granteeId: guest.actor().id,
      expectedInstanceRevision: BigInt(String(instance.revision)),
      expectedFlightRevision: flight.revision,
      durationSeconds: 600,
      operationId: crypto.randomUUID(),
    });
    const grant = () =>
      [...spy.db.ownPassengerGrants.iter()].find((g) => g.shipId === shipId);
    await wait(() => !!grant(), "invitation");
    const place = [...guest.c.db.ownConstructionLocation.iter()][0]!;
    await guest.c.reducers.boardShipPassenger({
      grantId: grant()!.id,
      expectedGrantRevision: grant()!.revision,
      expectedVisitId: place.visitId,
      expectedLocationRevision: place.revision,
      expectedAdmissionRevision: [...guest.c.db.ownWorldAdmission.iter()][0]!
        .revision,
      operationId: crypto.randomUUID(),
    });
    await wait(() => guest.actor().shipId === shipId, "guest aboard");
    /** The rooms of a built ship have ids of their own; the design names them. */
    const seen = () => {
      const row = [...spy.db.ownInteriorVisibility.iter()][0],
        ship = [...spy.db.ownConstructionInstances.iter()].find(
          ({ id }) => id === shipId,
        );
      if (!row || !ship) return [];
      const ids = JSON.parse(row.visibleRoomIdsJson) as string[],
        names = JSON.parse(ship.documentJson).prefab.identities as Record<
          string,
          string
        >;
      return Object.keys(names).filter((name) => ids.includes(names[name]));
    };
    await wait(
      () => seen().length > 0 && spy.db.ownInteriorRooms.count() > 0n,
      "rooms in sight",
    );
    const visible = seen(),
      known = told(),
      all = [...moved.keys()].map((room) => `room-${room}`);
    assert.deepEqual(
      known,
      all.filter((room) => visible.includes(room)),
      "exactly the changes in the rooms in sight",
    );
    assert(known.length < all.length, "some rooms stay hidden");
    return { changedRooms: all.length, told: known };
  } finally {
    for (const c of open) c.disconnect();
  }
}
