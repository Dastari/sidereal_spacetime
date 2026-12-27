/**
 * A landing pad with a hangar for each ship, over real websockets: two pilots land on the same pad, go
 * down one after the other, walk out of the same hangar room without ever meeting there, meet in the
 * passage before it, and fly away again. While a ship is down no other connection receives its id.
 */
import assert from "node:assert/strict";
import {
  KEYSTONE_PLAN as plan,
  type StationPoint,
} from "../packages/content/src/station-plan";
import { DbConnection, tables } from "../packages/net/src/generated";
import { PLAIN_VIEWS } from "./visibility-leak-smoke";
import { motionInStation } from "../packages/sim/src/station-docking";
import { stationStructure } from "../packages/sim/src/station-structure";
import { prefabEvaModel, rotate } from "../packages/sim/src/eva";
import { STARTER_CATALOG, STARTER_PREFAB } from "./native-starter-smoke";
import {
  flyIn,
  fly,
  gameTime,
  goAboard,
  goAshore,
  operation,
  patient,
  subscribeBerths,
  takeSeat,
} from "./station-dock-smoke";
import {
  leaveStationCleanly,
  placeKeystone,
  stationPlayer,
  type StationPlayer,
} from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
type Operator = (reducer: string, ...args: string[]) => void;
type Rows = Record<string, { iter(): Iterable<unknown> } | undefined>;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const PAD_ID = "P1",
  station = stationStructure(plan.id, plan.revision)!,
  mouth = plan.berths.find(({ id }) => id === PAD_ID)!.at,
  /** By the lock of the hangar, and in the passage behind it. */
  BY_LOCK: StationPoint = [47, 15],
  PASSAGE: StationPoint = [47, 23];

/** Every view that a player can subscribe to, on a connection of its own. */
async function watchEverything(
  options: { host: string; database: string },
  { token }: StationPlayer,
  wait: Wait,
) {
  let applied = false;
  const c = DbConnection.builder()
    .withUri(options.host)
    .withDatabaseName(options.database)
    .withToken(token)
    .onConnect((c) => {
      c.subscriptionBuilder()
        .onApplied(() => (applied = true))
        .subscribe(PLAIN_VIEWS.map((key) => tables[key]) as never);
    })
    .build();
  await wait(() => applied, "a second screen with every view");
  return {
    /** Views with a row that contains the text. */
    naming: (text: string) =>
      Object.keys(tables).filter((key) =>
        [...((c.db as unknown as Rows)[key]?.iter() ?? [])].some((row) =>
          JSON.stringify(row, (_k, v) =>
            typeof v === "bigint" ? String(v) : v,
          ).includes(text),
        ),
      ),
    close: () => c.disconnect(),
  };
}

export async function stationPadSmoke(
  client: Client,
  shortWait: Wait,
  operator: Operator,
  options: { host: string; database: string },
) {
  const wait = patient(shortWait);
  const players = await Promise.all(
    ["Pad One", "Pad Two"].map((name) =>
      stationPlayer(client, wait, name, station),
    ),
  );
  const [a, b] = players as [StationPlayer, StationPlayer];
  const stationId = "keystone-test",
    ships = new Map(players.map((p) => [p, p.actor().shipId])),
    ship = (p: StationPlayer) => ships.get(p)!,
    claim = (p: StationPlayer) => p.c.db.ownStationBerth.shipId.find(ship(p)),
    phase = (p: StationPlayer) => claim(p)?.phase,
    /** The other player's screen shows this ship in space. */
    seenBy = (viewer: StationPlayer, p: StationPlayer) =>
      !!viewer.c.db.visibleShipMotion.shipId.find(ship(p)),
    crewOf = (p: StationPlayer) =>
      [...p.c.db.currentInteriorCrew.iter()].map((row) => row.characterId);
  let spy: Awaited<ReturnType<typeof watchEverything>> | undefined;

  const land = async (p: StationPlayer) => {
    const { toX, toY, toHeading } = claim(p)!;
    await flyIn(
      p,
      [
        [-40, mouth[1]],
        [toX, toY],
      ],
      toHeading,
    );
    const touched = Date.now();
    await fly(p, 0, 0);
    await wait(() => phase(p) === "sinking", p.name + " goes down");
    await wait(() => phase(p) === "docked", p.name + " is down");
    return Date.now() - touched;
  };
  /** From the foot of the stairs round the ship to the lock. */
  const wayOut = (p: StationPlayer): StationPoint[] => {
    const { entryId, toX, toY, toHeading } = claim(p)!,
      { hatch, normal } = prefabEvaModel(
        STARTER_PREFAB,
        STARTER_CATALOG,
      ).entries.find(({ id }) => id === entryId)!,
      [hx, hy] = rotate(hatch, toHeading),
      [nx, ny] = rotate(normal, toHeading),
      foot: StationPoint = [toX + hx + nx * 4, toY + hy + ny * 4];
    return [
      foot,
      ...(foot[1] < toY
        ? ([
            [50, foot[1]],
            [50, BY_LOCK[1]],
          ] as StationPoint[])
        : []),
      BY_LOCK,
    ];
  };
  /** From the pilot's seat. */
  const leave = async (p: StationPlayer) => {
    await p.c.reducers.leaveStationBerth({ operationId: operation() });
    await wait(() => phase(p) === "rising", p.name + " goes up");
    await wait(() => phase(p) === "departing", p.name + " is let go");
    // The nose points at the back wall: out the way they came.
    for (
      const inTime = gameTime(p, 60);
      phase(p) === "departing" && inTime();
    ) {
      await fly(p, -0.5, 0);
      await sleep(80);
    }
    await fly(p, 0, 0);
    assert(!claim(p), p.name + " is out, the pad is free");
  };

  try {
    const start = a.c.db.visibleShipMotion.shipId.find(ship(a))!;
    placeKeystone(
      operator,
      start,
      start.systemId,
      players.map((p) => p.actor().id),
      undefined,
      // Not the way of the hangar step: its ship is left just where the pad would be.
      { at: [-110, mouth[1]], heading: -Math.PI / 2 },
      plan.revision,
    );
    await Promise.all(players.map((p) => subscribeBerths(p, wait)));
    await wait(
      () =>
        players.every((p) => {
          const row = p.c.db.visibleStations.stationId.find(stationId);
          return !!row && Math.abs(motionInStation(row, start).x + 110) < 1;
        }),
      "the station with the pad is there",
    );
    await Promise.all(players.map(takeSeat));
    const ask = (p: StationPlayer) =>
      p.c.reducers.requestStationBerth({
        stationId,
        berthId: PAD_ID,
        operationId: operation(),
      });
    await ask(a);
    await wait(() => phase(a) === "assigned", "the pad is reserved");
    await ask(b);
    await wait(() => phase(b) === "hold", "the second ship waits");
    spy = await watchEverything(options, b, wait);
    assert(seenBy(b, a), "a ship on its way in is in space");

    const landMs = await land(a);
    // Down: out of space, and the pad belongs to the next one.
    await wait(() => !seenBy(b, a), "a ship below is gone from space");
    await wait(() => phase(b) === "assigned", "the pad is free again");
    await wait(() => !spy!.naming(ship(a)).length, "nothing names that ship");
    await land(b);

    const locks = await Promise.all(
      players.map(async (p) => {
        await sleep(3500);
        const lock = await goAshore(p, wait);
        await p.walkTo(wayOut(p));
        // Both crews must reach the same point. A late final step from
        // the first walk can still take one past the lock after key-up.
        for (let tries = 0; tries < 3; tries++) {
          await sleep(300);
          const [x, y] = p.at();
          if (Math.hypot(x - BY_LOCK[0], y - BY_LOCK[1]) < 0.5) break;
          await p.walkTo([BY_LOCK], false);
        }
        return lock;
      }),
    );
    const spot = (p: StationPlayer) => p.at();
    assert(
      Math.hypot(spot(a)[0] - spot(b)[0], spot(a)[1] - spot(b)[1]) < 1.5,
      "both stand at the same place of the same room",
    );
    const [idA, idB] = players.map((p) => p.actor().id) as [string, string];
    assert(!crewOf(a).includes(idB) && !crewOf(b).includes(idA));
    assert.deepEqual(
      [ship(a), idA].flatMap((id) => spy!.naming(id)),
      [],
      "a hangar tells nobody else who is in it",
    );
    // Out into the passage that belongs to everybody: there they meet.
    await a.walkTo([PASSAGE]);
    await b.walkTo([PASSAGE]);
    await wait(
      () => crewOf(a).includes(idB) && crewOf(b).includes(idA),
      "they meet in the passage",
    );
    // By name at the lock: the second comes along into the hangar of the first.
    await a.walkTo([[45.5, 23]]);
    await b.walkTo([[48.5, 23]]);
    const pass = (allowed: boolean) =>
      a.c.reducers.letIntoHangar({
        shipId: ship(a),
        characterId: idB,
        allowed,
      });
    await assert.rejects(
      b.c.reducers.letIntoHangar({
        ...{ shipId: ship(a), characterId: idB, allowed: true },
      }),
      /Only the owner/,
    );
    await pass(true);
    await wait(
      () => !!b.c.db.ownHangars.shipId.find(ship(a)),
      "the guest learns of the hangar",
    );
    // The lock still leads to their own ship, so they are told of no other.
    assert(!b.c.db.ownHangars.shipId.find(ship(a))!.enters && !seenBy(b, a));
    await b.c.reducers.chooseHangar({ shipId: ship(a) });
    await wait(
      () => !!b.c.db.ownHangars.shipId.find(ship(a))?.enters && seenBy(b, a),
      "the lock leads into the hangar of the first, whose ship is seen",
    );
    const back = async (p: StationPlayer, i: number) => {
      await p.walkTo([BY_LOCK, ...wayOut(p).reverse().slice(1)]);
      await goAboard(p, ship(p), locks[i]!, wayOut(p)[0]);
    };
    await b.walkTo([PASSAGE, BY_LOCK]);
    await a.walkTo([PASSAGE, BY_LOCK]);
    await wait(
      () => crewOf(a).includes(idB) && crewOf(b).includes(idA),
      "they stand in the same hangar",
    );
    await back(a, 0);
    await takeSeat(a);
    await assert.rejects(
      a.c.reducers.leaveStationBerth({ operationId: operation() }),
      /still in your hangar/,
    );
    await pass(false);
    await wait(
      () => !b.c.db.ownHangars.shipId.find(ship(a)) && !seenBy(b, a),
      "shut out, the guest stands before the lock and sees nothing of it",
    );
    await b.walkTo([PASSAGE]);
    await back(b, 1);
    await takeSeat(b);
    await leave(a);
    await wait(() => seenBy(b, a) || phase(b) === "docked", "a flies again");
    await leave(b);
    await wait(() => seenBy(a, b) && seenBy(b, a), "both are in space again");
    return { landMs };
  } finally {
    spy?.close();
    for (const p of players) {
      await leaveStationCleanly(operator, p, wait);
      await p.c.reducers
        .leaveStationBerth({ operationId: operation() })
        .catch(() => {});
      await p.c.reducers
        .cancelStationBerth({ operationId: operation() })
        .catch(() => {});
      p.c.disconnect();
    }
  }
}
