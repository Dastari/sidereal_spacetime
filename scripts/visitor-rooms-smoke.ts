/**
 * A guest aboard learns what the owner changed only of the rooms in sight (#493).
 *
 * The owner has moved one thing in every room, each by an amount of its own. The guest subscribes to
 * every public view: the amounts of the rooms the server shows must be there, all others nowhere.
 * Then the ship itself is changed: each room gets a name of its own, and the same must hold for the
 * names, the machines and the furniture of the rooms.
 */
import { planToShip } from "../packages/sim/src/prefab-cargo-sockets";
import { equipBottle, fightFire } from "./fire-smoke";
import assert from "node:assert/strict";
import { DbConnection, tables } from "../packages/net/src/generated";
import { PLAIN_VIEWS, visitorRepairSmoke } from "./visibility-leak-smoke";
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
      { shipId } = host.actor(),
      ownShipId = guest.actor().shipId;

    const bottles = [
      await equipBottle(host.c, options),
      await equipBottle(guest.c, options),
    ];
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
          .subscribe(PLAIN_VIEWS.map((key) => tables[key]) as never);
      })
      .build();
    open.push(spy);
    await wait(() => spyReady, "guest subscribed to every view");
    /** All rows the guest has, by the name of their view, but for those of their own ship: it has the
     * same design. */
    const views = () =>
      Object.keys(tables).map((key) => {
        const table = (
          spy.db as unknown as Record<string, { iter(): Iterable<unknown> }>
        )[key];
        // Documents inside a row are text of their own, with marks before each quote.
        return [
          key,
          [...table.iter()]
            .map(text)
            .filter((row) => !row.includes(ownShipId))
            .join("\n")
            .replaceAll(/\\+"/g, '"'),
        ] as const;
      });
    const told = () => {
      const all = views()
        .map(([, rows]) => rows)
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
      `UPDATE ship_world_motion SET x = ${Number(at.x) + 30}, y = ${Number(at.y) + 30}, cell_x = ${at.cell_x}, cell_y = ${at.cell_y}, vx = 0, vy = 0, omega = 0, motion_id = 0 WHERE ship_id = '${ownShipId}'`,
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
    const [{ document_json }] = options.sql(
        ["document_json"],
        `construction_instance WHERE id = '${shipId}'`,
      ),
      document = JSON.parse(String(document_json)),
      { document: design, identities } = document.prefab as {
        document: typeof STARTER_PREFAB;
        identities: Record<string, string>;
      };
    // The owner supplies the test's key. The guest shell cannot name even a stock room.
    const seen = () => {
      const row = [...spy.db.ownInteriorVisibility.iter()][0],
        ship = [...spy.db.ownConstructionInstances.iter()].find(
          ({ id }) => id === shipId,
        );
      if (!row || !ship) return [];
      const ids = JSON.parse(row.visibleRoomIdsJson) as string[];
      const shell = JSON.parse(ship.documentJson).prefab;
      assert(
        shell.document.rooms.every(
          (room: { label: string }) => room.label === "Room",
        ),
      );
      assert(
        !Object.keys(shell.identities).some((key) => key.startsWith("room-")),
      );
      return Object.keys(identities).filter((name) =>
        ids.includes(identities[name]),
      );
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

    const nameOf = (room: string) => `Owner's name of ${room}`;
    for (const room of design.rooms) {
      Object.assign(room, { label: nameOf(room.id) });
      const built = document.layout.rooms.find(
        ({ id }: { id: string }) => id === identities[`room-${room.id}`],
      );
      if (built) built.name = nameOf(room.id);
    }
    write(
      `UPDATE construction_instance SET document_json = '${JSON.stringify(document).replaceAll("'", "''")}' WHERE id = '${shipId}'`,
    );
    /** Where the guest finds something of a room: its name, or a thing that stands in it. */
    const found = (room: (typeof design.rooms)[number]) => {
      const [x0, y0, x1, y1] = room.rect,
        things = design.mounts
          .filter(
            ({ attach, at: [x, y] }) =>
              attach === "interior" && x >= x0 && x < x1 && y >= y0 && y < y1,
          )
          .flatMap(({ id }) => [
            `"id":"${id}"`,
            `mount:${id}"`,
            `mount-${id}"`,
            identities[`mount:${id}`] ?? "",
            identities[`mount-${id}`] ?? "",
          ])
          .filter(Boolean);
      return views().flatMap(([view, rows]) =>
        [nameOf(room.id), ...things]
          .filter((mark) => rows.includes(mark))
          .map((mark) => `${view}: ${mark}`),
      );
    };
    const ofShip = () =>
      design.rooms.filter(({ id }) => visible.includes(`room-${id}`));
    await wait(
      () =>
        ofShip().every((room) =>
          found(room).includes(`ownInteriorRooms: ${nameOf(room.id)}`),
        ),
      "new names of the rooms in sight",
    );
    const hidden = design.rooms.filter((room) => !ofShip().includes(room));
    assert.deepEqual(hidden.flatMap(found), [], "nothing of the hidden rooms");
    const fire = await fightFire(host.c, guest.c, spy, bottles, options);
    // A fire beyond the guest's room knowledge must never appear on the wire.
    host.c.subscriptionBuilder().subscribe(tables.visibleFireScene);
    const unseen = hidden[0]!;
    const [l, b, r, t] = unseen.rect;
    const [x, y] = planToShip(design)((l + r) / 2, (b + t) / 2);
    write(
      `UPDATE character SET local_x = ${x}, local_y = ${y} WHERE id = '${host.actor().id}'`,
    );
    await host.c.reducers.enterDeveloper({});
    await host.c.reducers.startFireHere({});
    await host.c.reducers.leaveDeveloper({});
    await wait(
      () =>
        [...host.c.db.visibleFireScene.iter()].some(
          (row) => row.roomId === unseen.id && row.kind === "fire",
        ),
      "captain sees the other fire",
    );
    assert(
      ![...spy.db.visibleFireScene.iter()].some(
        (row) => row.roomId === unseen.id,
      ),
      "the guest cannot see the fire through a shut room",
    );
    await wait(
      () => spy.db.ownFireAlarms.count() === 1n,
      "alarm beyond a closed door",
    );
    assert.deepEqual(
      [...spy.db.ownFireAlarms.iter()].map((row) => ({ ...row })),
      [{ name: unseen.label.toUpperCase() }],
      "only the real room name",
    );
    await visitorRepairSmoke(host.c, spy, shipId, write, wait);
    await wait(
      () => !spy.db.ownFireAlarms.count(),
      "leaving ends alarms without resubscribing",
    );
    return {
      fire,
      changedRooms: all.length,
      told: known,
      hidden: hidden.length,
    };
  } finally {
    for (const c of open) c.disconnect();
  }
}
