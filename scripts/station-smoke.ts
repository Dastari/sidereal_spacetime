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
import { wharfVisibility } from "./station-visibility-smoke";
import { stationShopSmoke } from "./station-shop-smoke";
import { nextSequence } from "./native-starter-smoke";
import { stationPowerSmoke } from "./station-power-smoke";
import { roundFurniture } from "./station-smoke-route";
import { coverStart, stationCoverSmoke } from "./station-cover-smoke";
import { stationSeatSmoke } from "./station-seat-smoke";
import { stationWaysSmoke } from "./station-ways-smoke";
import {
  crewPassSmoke,
  crewActionSmoke,
  stationStateLeakSmoke,
  publishVisibilityStation,
} from "./visibility-leak-smoke";

type Client = () => Promise<{ connection: DbConnection; token: string }>;
type Wait = (fn: () => boolean, message: string) => Promise<void>;
const station = stationStructure("keystone", 3)!;
export async function stationPlayer(
  client: Client,
  wait: Wait,
  name: string,
  /** The plan they walk in, if it is not Keystone as it is live. */
  floor = station,
) {
  const { connection: c, token } = await client();
  await c.reducers.enterLab({ name });
  await c.reducers.claimInputControl({});
  let applied = false;
  c.subscriptionBuilder()
    .onApplied(() => (applied = true))
    .subscribe([
      tables.visibleStations,
      tables.ownStationVisit,
      tables.ownStationState,
      tables.ownStationRooms,
      tables.ownStationRole,
      tables.currentInteriorCrew,
      tables.visibleCrewPresentation,
      tables.visibleCrewStance,
      tables.visibleCrewWork,
      tables.visibleStationDoors,
      tables.visibleStationLifts,
      tables.visibleStationGates,
      tables.visibleStationSections,
      tables.visibleStationMachines,
      tables.visibleStationBatteries,
      tables.visibleBrokenCameras,
      tables.visibleWatchingCameras,
      tables.visibleDrones,
      tables.visibleTractorBeamLinks,
      tables.visibleSalvageContainers,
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
  // Like the game: say once on which floor the next commands are made.
  let floorId = "";
  const push = (dx: number, dy: number, sprint = false) => {
    const { shipId } = actor();
    if (shipId !== floorId)
      c.reducers.setWalkFloor({ floorId: shipId }).catch(() => (floorId = ""));
    floorId = shipId;
    return c.reducers.setIntent({
      sequence: nextSequence(c),
      throttle: 0,
      turn: 0,
      dx,
      dy,
      sprint,
    });
  };
  /** From the pilot seat. */
  const fly = (throttle: number, turn: number) =>
    c.reducers.setIntent({
      sequence: nextSequence(c),
      throttle,
      turn,
      dx: 0,
      dy: 0,
      sprint: false,
    });
  return {
    c,
    token,
    name,
    actor,
    at: () => [actor().localX, actor().localY] as [number, number],
    push,
    fly,
    /** Hold the way to each point in turn; fails when no progress is made. */
    async walkTo(
      points: readonly (readonly [number, number])[],
      sprint = true,
    ) {
      for (const point of points)
        for (const [i, [x, y], way] of roundFurniture(
          floor,
          [...c.db.ownStationVisit.iter()][0]?.deck ?? 2,
          [actor().localX, actor().localY],
          point,
        ).map((p, i, all) => [i, p, all] as const))
          for (let tries = 0; ; tries++) {
            const { localX, localY } = actor(),
              dx = x - localX,
              dy = y - localY,
              d = Math.hypot(dx, dy);
            // A corner is turned close, or the wall catches a shoulder.
            if (d < (i < way.length - 1 ? 0.3 : 0.5)) break;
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

/**
 * Keystone 32 m from a ship, its Wharf windows facing it, visible to the given
 * characters only. South of the ship, or turned so that a second ship is near
 * enough to go over too: behind the first one, or beyond the station.
 * `pose` puts the ship at a point of the plan instead.
 */
type Operator = (reducer: string, ...args: string[]) => void;
let placed = 0;
/**
 * Puts a player into a room of a station, as an operator does, also one who is on that station already.
 * They are there once their own rows say so: the command holds up this process, so right after it the
 * rows still show the old place, and a way planned from there leads into a wall. The server counts
 * every such move in the revision of the visit.
 */
export async function putAboard(
  operator: Operator,
  p: Pick<StationPlayer, "c" | "actor">,
  wait: Wait,
  stationId: string,
  roomId = "wharf",
) {
  const visit = () => [...p.c.db.ownStationVisit.iter()][0],
    before = visit()?.revision;
  operator(
    "operator_place_character",
    ...[
      `aboard-${Date.now()}-${++placed}`,
      p.actor().id,
      stationId,
      roomId,
    ].map((v) => JSON.stringify(v)),
  );
  await wait(() => {
    const { shipId, localX, localY } = p.actor(),
      now = visit();
    return (
      shipId === stationId &&
      !!now &&
      now.revision !== before &&
      station.roomAt(now.deck, localX, localY)?.id === roomId
    );
  }, `${p.actor().name} in ${roomId} of the station`);
}
/** In front of the berth board in the Wharf, where the shuttle is called. */
export const SHUTTLE_STOP = [124, 132.5] as const;
/** By the shuttle back to their ship. */
export async function shuttleHome(
  operator: Operator,
  p: StationPlayer,
  wait: Wait,
  shipId: string,
) {
  const { stationId } = [...p.c.db.ownStationVisit.iter()][0]!;
  // On a busy computer the last command of the walk may still carry them past the board: then again.
  for (let tries = 1; ; tries++)
    try {
      await putAboard(operator, p, wait, stationId);
      await p.walkTo([[p.at()[0], SHUTTLE_STOP[1]], [...SHUTTLE_STOP]]);
      await p.c.reducers.leaveStation({});
      break;
    } catch (error) {
      if (tries === 3 || !/departures boards/.test(String(error))) throw error;
    }
  await wait(
    () =>
      p.actor().shipId === shipId &&
      p.c.db.ownStationVisit.count() === 0n &&
      p.c.db.ownConstructionLocation.count() === 1n,
    p.name + " back on their ship",
  );
}

/**
 * Best-effort cleanup for smoke `finally` blocks: if `p` is still aboard a
 * station (including after an assertion failure or security combat), clear aim,
 * wait for respawn if dead, and shuttle them back to their ship so later steps
 * can reposition the test station without hitting `"Someone is on the station"`.
 */
export async function leaveStationCleanly(
  operator: Operator,
  p: StationPlayer,
  wait: Wait,
) {
  const visit = () => [...p.c.db.ownStationVisit.iter()][0],
    vitals = () => [...p.c.db.ownCharacterVitals.iter()][0];
  // Security may shoot them on the way: then once more after they are back.
  for (let tries = 3; visit() && tries; tries--)
    try {
      await p.c.reducers
        .setCombatAim({ active: false, angle: 0 })
        .catch(() => {});
      if (vitals() && vitals()!.state !== "active")
        await wait(
          () => !visit() || vitals()?.state === "active",
          p.name + " alive for station cleanup",
        );
      const current = visit();
      if (current) await shuttleHome(operator, p, wait, current.returnShipId);
    } catch {
      // Cleanup must not mask the original step failure or stall if disconnected.
    }
}

export function placeKeystone(
  operator: (reducer: string, ...args: string[]) => void,
  ship: { x: number; y: number },
  systemId: string,
  testers: readonly string[],
  second?: { x: number; y: number },
  pose?: { at: readonly [number, number]; heading: number },
  revision = station.plan.revision,
  stationId = "keystone-test",
) {
  let up: readonly [number, number] = [0, 1];
  if (second) {
    const dx = second.x - ship.x,
      dy = second.y - ship.y,
      d = Math.hypot(dx, dy) || 1;
    assert(d < 420, `ships ${d.toFixed(0)} m apart, too far for one station`);
    const side = d < 215 ? 1 : -1;
    up = [(side * dx) / d, (side * dy) / d];
  }
  // 32 m from the window wall of the Wharf: near enough to look in.
  const [x, y] = pose?.at ?? [134, 170],
    [s, c] = pose
      ? [Math.sin(pose.heading), Math.cos(pose.heading)]
      : [-up[0], up[1]];
  const op = `station-${Date.now()}`;
  operator(
    "operator_place_station",
    ...[
      op,
      stationId,
      "keystone",
      revision,
      systemId,
      "Keystone",
      "federation",
      ship.x - (x * c - y * s),
      ship.y - (x * s + y * c),
      Math.atan2(s, c),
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
  write: (sql: string) => void,
) {
  let wharfView: Awaited<ReturnType<typeof wharfVisibility>> | undefined;
  let disposeCrew: (() => void) | undefined;
  const players = await Promise.all(
    ["Keystone One", "Keystone Two", "Keystone Three"].map((name) =>
      stationPlayer(client, wait, name),
    ),
  );
  const motionOf = (p: StationPlayer) =>
    [...p.c.db.visibleShipMotion.iter()].find(
      (m) => m.shipId === p.actor().shipId,
    )!;
  // New ships berth left and right of the middle in turn, so any two may lie
  // far apart: the two that are nearest to each other are the testers.
  const gap = (one: StationPlayer, two: StationPlayer) => {
    const p = motionOf(one),
      q = motionOf(two);
    return Math.hypot(p.x - q.x, p.y - q.y);
  };
  const [a, b, stranger] = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 2, 0],
  ]
    .map((order) => order.map((n) => players[n]!))
    .sort((p, q) => gap(p[0]!, p[1]!) - gap(q[0]!, q[1]!))[0]!;
  try {
    const layout = await publishVisibilityStation(
      a!.c,
      operator,
      station.plan.id,
    );
    const home = motionOf(a!);
    const shipOf = new Map(players.map((p) => [p, p.actor().shipId]));
    placeKeystone(
      operator,
      home,
      home.systemId,
      [a!.actor().id, b!.actor().id],
      motionOf(b!),
      undefined,
      layout.revision,
    );
    await wait(
      () =>
        a!.c.db.visibleStations.count() === 1n &&
        b!.c.db.visibleStations.count() === 1n,
      "testers see the station",
    );
    const { stationId, planId } = [...a!.c.db.visibleStations.iter()][0]!;
    assert.equal(planId, "keystone");
    await layout.shell(b!.c, stranger!.c);
    assert.equal(stranger!.c.db.visibleStations.count(), 0n);
    await assert.rejects(stranger!.c.reducers.enterStation({ stationId }));
    // Keep the same subscription. Losing permission removes the whole report.
    for (const allowed of [true, false]) {
      operator(
        "operator_set_station_tester",
        JSON.stringify("route-report-" + allowed),
        JSON.stringify(stranger!.actor().id),
        String(allowed),
      );
      await wait(
        () =>
          !!stranger!.c.db.visibleStations.stationId.find(stationId)?.routes ===
          allowed,
        "station route reports follow tester access",
      );
    }
    // Nobody is taken from a ship to the station any more: they dock or float across (#772).
    await assert.rejects(a!.c.reducers.enterStation({ stationId }), /Dock/);

    const checkAction = await crewActionSmoke(a!.c, b!.c, wait);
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
      await putAboard(operator, p, wait, stationId);
    }
    const visit = [...a!.c.db.ownStationVisit.iter()][0]!;
    assert.equal(visit.returnShipId, shipOf.get(a!));
    assert.equal(station.roomAt(2, ...a!.at())?.id, "wharf");
    const sees = (p: StationPlayer, q: StationPlayer) =>
      [...p.c.db.currentInteriorCrew.iter()].find(
        (row) => row.characterId === q.actor().id,
      );
    await wait(() => !!sees(a!, b!) && !!sees(b!, a!), "both in the Wharf");
    await wait(
      () => layout.seesWharf(a!.c) && layout.seesWharf(b!.c),
      "edited room visible aboard",
    );
    assert.equal(sees(a!, b!)!.deckId, stationDeckId(stationId, 2));

    const crew = await crewPassSmoke(a!.c, b!.c, stranger!.c, wait, (on) =>
      operator(
        "operator_set_crew_passes",
        JSON.stringify("crew-switch-" + Date.now()),
        String(on),
      ),
    );
    await checkAction();
    wharfView = await wharfVisibility(
      a!,
      b!,
      stranger!,
      stationId,
      wait,
      write,
    );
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
    await wait(
      () => !layout.seesWharf(a!.c) && layout.seesWharf(b!.c),
      "closed door removes the edited room from only one subscription",
    );
    await crew.closed();
    await wharfView.closed();
    assert.equal(stranger!.c.db.currentInteriorCrew.count(), 1n);
    await a!.walkTo([
      [eva[0], eva[1] + 2],
      [wharf[0], wharf[1] + 2],
    ]);
    await wait(() => !!sees(a!, b!), "back in the Wharf, both in view");

    await wait(
      () => layout.seesWharf(a!.c),
      "the room returns without replacing the subscription",
    );
    await wharfView.returned();
    wharfView.clean();
    wharfView = undefined;
    disposeCrew = await crew.finish();
    const shopping = await stationShopSmoke(b!, wait);

    // On to the Arrivals hall together.
    await a!.walkTo([coverStart(wharf)]);
    assert.equal(station.roomAt(2, ...a!.at())?.id, "arrivals");
    await b!.walkTo([
      [b!.at()[0], wharf[1] + 2],
      [wharf[0], wharf[1] + 1.5],
    ]);
    const cover = await stationCoverSmoke(a!, b!, wait);
    const seats = await stationSeatSmoke(a!, b!, wait);
    const { liftId, ...ways } = await stationWaysSmoke(a!, b!, stranger!, wait);
    const power = await stationPowerSmoke(a!, b!, stranger!, liftId, wait);
    await assert.rejects(a!.c.reducers.leaveStation({}), /departures boards/);
    const state = await stationStateLeakSmoke(a!.c, b!.c, stranger!.c, wait);
    for (const p of [a!, b!])
      await shuttleHome(operator, p, wait, shipOf.get(p)!);
    await state.left();
    return {
      entered: 2,
      hiddenFromStrangers: true,
      doorHidesRoom: true,
      shopping,
      ...cover,
      ...seats,
      ...ways,
      ...power,
    };
  } finally {
    wharfView?.clean();
    disposeCrew?.();
    for (const p of players) {
      await leaveStationCleanly(operator, p, wait);
      p.c.disconnect();
    }
  }
}
