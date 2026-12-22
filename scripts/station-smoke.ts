/**
 * Plan stations (#490) over real websockets: an operator places Keystone beside
 * two players' ships, they go over, walk, see each other only through open
 * doors, and return. A third player who is no tester learns nothing.
 */
import assert from "node:assert/strict";
import { tables, type DbConnection } from "../packages/net/src/generated";
import {
  stationDeckId,
  stationStructure,
} from "../packages/sim/src/station-structure";
import { stationPowerSmoke } from "./station-power-smoke";
import { stationWaysSmoke } from "./station-ways-smoke";

type Client = () => Promise<{ connection: DbConnection; token: string }>;
type Wait = (fn: () => boolean, message: string) => Promise<void>;
const station = stationStructure("keystone", 1)!;
export async function stationPlayer(client: Client, wait: Wait, name: string) {
  const { connection: c, token } = await client();
  await c.reducers.enterLab({ name });
  await c.reducers.claimInputControl({});
  let applied = false;
  c.subscriptionBuilder()
    .onApplied(() => (applied = true))
    .subscribe([
      tables.visibleStations,
      tables.ownStationVisit,
      tables.currentInteriorCrew,
      tables.visibleCrewPresentation,
      tables.visibleStationDoors,
      tables.visibleStationLifts,
      tables.visibleStationGates,
      tables.visibleStationSections,
      tables.ownStationPower,
    ]);
  await wait(
    () =>
      applied &&
      c.db.ownShips.count() === 1n &&
      c.db.visibleShipMotion.count() > 0n,
    name + " aboard",
  );
  const actor = () => [...c.db.ownCharacters.iter()][0]!;
  let sequence = 0n;
  const push = (dx: number, dy: number, sprint = false) =>
    c.reducers.setIntent({
      sequence: ++sequence,
      throttle: 0,
      turn: 0,
      dx,
      dy,
      sprint,
    });
  return {
    c,
    token,
    name,
    actor,
    at: () => [actor().localX, actor().localY] as [number, number],
    push,
    /** Hold the way to each point in turn; fails when no progress is made. */
    async walkTo(
      points: readonly (readonly [number, number])[],
      sprint = true,
    ) {
      for (const [x, y] of points)
        for (let tries = 0; ; tries++) {
          const { localX, localY } = actor(),
            dx = x - localX,
            dy = y - localY,
            d = Math.hypot(dx, dy);
          if (d < 0.5) break;
          assert(
            tries < 400,
            `${name} stuck at ${localX.toFixed(2)},${localY.toFixed(2)} on the way to ${x},${y}`,
          );
          const scale = Math.min(1, d / 1.2) / d;
          await push(dx * scale, dy * scale, sprint && d > 3);
          await new Promise((r) => setTimeout(r, 60));
        }
      await push(0, 0);
    },
  };
}
export type StationPlayer = Awaited<ReturnType<typeof stationPlayer>>;

/** Keystone 40 m south of a ship, visible to the given characters only. */
export function placeKeystone(
  operator: (reducer: string, ...args: string[]) => void,
  ship: { x: number; y: number },
  systemId: string,
  testers: readonly string[],
) {
  const op = `station-${Date.now()}`;
  operator(
    "operator_place_station",
    ...[
      op,
      "keystone-test",
      "keystone",
      1,
      systemId,
      "Keystone",
      "federation",
      ship.x - 134,
      // 32 m from the window wall of the Wharf: near enough to look in.
      ship.y - 170,
      0,
      "testers",
    ].map((v) => JSON.stringify(v)),
  );
  testers.forEach((id, i) =>
    operator(
      "operator_set_station_tester",
      JSON.stringify(`${op}-${i}`),
      JSON.stringify(id),
      "true",
    ),
  );
}

export async function stationSmoke(
  client: Client,
  wait: Wait,
  operator: (reducer: string, ...args: string[]) => void,
) {
  const [a, b, stranger] = await Promise.all(
    ["Keystone One", "Keystone Two", "Keystone None"].map((name) =>
      stationPlayer(client, wait, name),
    ),
  );
  const players = [a!, b!, stranger!];
  try {
    const home = [...a!.c.db.visibleShipMotion.iter()].find(
      (m) => m.shipId === a!.actor().shipId,
    )!;
    const shipOf = new Map(players.map((p) => [p, p.actor().shipId]));
    placeKeystone(operator, home, home.systemId, [
      a!.actor().id,
      b!.actor().id,
    ]);
    await wait(
      () =>
        a!.c.db.visibleStations.count() === 1n &&
        b!.c.db.visibleStations.count() === 1n,
      "testers see the station",
    );
    const { stationId, planId } = [...a!.c.db.visibleStations.iter()][0]!;
    assert.equal(planId, "keystone");
    assert.equal(stranger!.c.db.visibleStations.count(), 0n);
    await assert.rejects(stranger!.c.reducers.enterStation({ stationId }));

    for (const p of [b!, a!]) {
      if (p === a) {
        // Still in space, through the glass; the stranger is told nothing.
        await wait(
          () =>
            [...a!.c.db.currentInteriorCrew.iter()].some(
              (row) =>
                row.characterId === b!.actor().id && row.shipId === stationId,
            ),
          "a person behind the glass seen from the ship",
        );
        assert.ok(
          ![...stranger!.c.db.currentInteriorCrew.iter()].some(
            (row) => row.shipId === stationId,
          ),
        );
      }
      await p.c.reducers.enterStation({ stationId });
      await wait(
        () =>
          p.actor().shipId === stationId &&
          p.c.db.ownStationVisit.count() === 1n,
        p.name + " aboard the station",
      );
    }
    const visit = [...a!.c.db.ownStationVisit.iter()][0]!;
    assert.equal(visit.returnShipId, shipOf.get(a!));
    assert.equal(station.roomAt(2, ...a!.at())?.id, "wharf");
    const sees = (p: StationPlayer, q: StationPlayer) =>
      [...p.c.db.currentInteriorCrew.iter()].find(
        (row) => row.characterId === q.actor().id,
      );
    await wait(() => !!sees(a!, b!) && !!sees(b!, a!), "both in the Wharf");
    assert.equal(sees(a!, b!)!.deckId, stationDeckId(stationId, 2));

    // From the Wharf into the locker room, by the plan's own door. The Arrivals
    // hall will not do: its windows show the Wharf.
    const walkable = station.plan.doors.filter(
      (d) => d.deck === 2 && d.kind !== "window",
    );
    const between = (p: string, q: string) =>
      walkable.find(
        (d) => (d.a === p && d.b === q) || (d.a === q && d.b === p),
      )!.at as [number, number];
    // Into the EVA room, five metres past its door: the reach of a door grows
    // with its width. A solid wall and a shut door hide Two in the Wharf.
    const eva = between("wharf", "eva"),
      wharf = between("wharf", "arrivals");
    await a!.walkTo([
      [a!.at()[0], eva[1] + 2],
      [eva[0], eva[1] + 2],
      [eva[0], eva[1] - 5],
    ]);
    assert.equal(station.roomAt(2, ...a!.at())?.id, "eva");
    await wait(() => !sees(a!, b!) && !sees(b!, a!), "door hides the Wharf");
    assert.equal(stranger!.c.db.currentInteriorCrew.count(), 1n);
    await a!.walkTo([
      [eva[0], eva[1] + 2],
      [wharf[0], wharf[1] + 2],
    ]);
    await wait(() => !!sees(a!, b!), "back in the Wharf, both in view");

    // On to the Arrivals hall together.
    await a!.walkTo([[wharf[0], wharf[1] - 5]]);
    assert.equal(station.roomAt(2, ...a!.at())?.id, "arrivals");
    await b!.walkTo([
      [b!.at()[0], wharf[1] + 2],
      [wharf[0], wharf[1] + 2],
    ]);
    const { liftId, ...ways } = await stationWaysSmoke(a!, b!, stranger!, wait);
    const power = await stationPowerSmoke(a!, b!, stranger!, liftId, wait);
    for (const p of [a!, b!]) {
      await p.c.reducers.leaveStation({});
      await wait(
        () =>
          p.actor().shipId === shipOf.get(p) &&
          p.c.db.ownStationVisit.count() === 0n &&
          p.c.db.ownConstructionLocation.count() === 1n,
        p.name + " back on their ship",
      );
    }
    return {
      entered: 2,
      hiddenFromStrangers: true,
      doorHidesRoom: true,
      ...ways,
      ...power,
    };
  } finally {
    for (const p of players) p.c.disconnect();
  }
}
