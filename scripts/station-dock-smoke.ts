/**
 * Station berths (#490) over real websockets: a pilot asks for a berth, flies the lane, is taken by the
 * clamps, walks out onto the Wharf and back, and leaves; a second ship gets another berth meanwhile.
 */
import assert from "node:assert/strict";
import { KEYSTONE_PLAN as plan } from "../packages/content/src/station-plan";
import { tables } from "../packages/net/src/generated";
import { motionInStation } from "../packages/sim/src/station-docking";
import { nearestAlong, pointAlong } from "../packages/sim/src/station-lanes";
import { stationStructure } from "../packages/sim/src/station-structure";
import type { StationPoint } from "../packages/content/src/station-plan";
import {
  enterNativePilot,
  leaveNativePilot,
  STARTER_CATALOG,
  STARTER_PREFAB,
  walkStarterTo,
} from "./native-starter-smoke";
import { isStaleShipPowerError } from "./smoke-phase";
import { prefabEvaModel } from "../packages/sim/src/eva";
import {
  placeKeystone,
  stationPlayer,
  type StationPlayer,
} from "./station-smoke";

type Client = Parameters<typeof stationPlayer>[0];
type Wait = Parameters<typeof stationPlayer>[1];
/** Clamps take up to 12 s and leaving a collar 9.5 s, longer than the smoke test waits for anything else. */
export const patient =
  (wait: Wait): Wait =>
  async (done, message) => {
    for (let tries = 4; ; tries--)
      try {
        return await wait(done, message);
      } catch (error) {
        if (tries === 1) throw error;
      }
  };
type Operator = (reducer: string, ...args: string[]) => void;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
let serial = 0;
const operation = () => `dock-smoke-${Date.now()}-${++serial}`;

/** What a pilot does by hand: nose towards a point ahead on the line and against the drift, slower near the end. */
export function steer(
  ship: ReturnType<typeof motionInStation>,
  line: readonly StationPoint[],
  cruise: number,
  align: number,
) {
  const at: StationPoint = [ship.x, ship.y],
    end = line.at(-1)!,
    left = Math.hypot(end[0] - at[0], end[1] - at[1]),
    speed = Math.min(cruise, Math.max(2, left / 5));
  const { at: aim } = pointAlong(line, nearestAlong(line, at).along + 14);
  const far = Math.hypot(aim[0] - at[0], aim[1] - at[1]) || 1,
    x = (aim[0] - at[0]) / far - (0.5 * ship.vx) / speed,
    y = (aim[1] - at[1]) / far - (0.5 * ship.vy) / speed;
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  // Where the nose will point once the turn is stopped.
  const error = wrap(
    (left < 6 ? align : Math.atan2(-x, y)) - ship.heading - ship.omega * 0.4,
  );
  return {
    turn: Math.max(-1, Math.min(1, error * 1.8)),
    throttle: (speed * Math.max(0, Math.cos(error))) / 30,
  };
}

async function subscribeBerths(p: StationPlayer, wait: Wait) {
  let applied = false;
  p.c
    .subscriptionBuilder()
    .onApplied(() => (applied = true))
    .subscribe([
      tables.ownAuthoredFlights,
      tables.ownShipPower,
      tables.ownAuthoredFlightPhysics,
      tables.visibleStationBerths,
      tables.ownStationBerth,
      tables.ownSimulationStats,
    ]);
  await wait(() => applied, "berth rows");
}

/** Helm command. On a busy computer one may meet a late power reading and be refused: the next follows at once. */
let refused = 0;
async function fly(p: StationPlayer, throttle: number, turn: number) {
  try {
    await p.fly(throttle, turn);
    refused = 0;
  } catch (error) {
    const [flight] = [...p.c.db.ownAuthoredFlights.iter()];
    if (++refused > 20 || flight?.seatState !== "seated") throw error;
  }
}

/** Into the pilot seat. On a busy computer the power row may be a tick too old: then ask again. */
export async function takeSeat({ c }: StationPlayer) {
  for (let tries = 0; ; tries++)
    try {
      return await enterNativePilot(c);
    } catch (error) {
      if (tries > 20 || !isStaleShipPowerError(error)) throw error;
    }
}

/**
 * True until the world has made the steps of so many seconds, 20 for each. A busy computer makes fewer
 * in a second, and ships and people then move less. The server writes its statistics after every 20
 * steps, so each new row is one second of the game. (`serverTick` follows the clock and skips lost
 * steps.) Ask often: a row that was never looked at does not count.
 */
function gameTime({ c }: StationPlayer, seconds: number) {
  const row = () => [...c.db.ownSimulationStats.iter()][0]?.tick,
    end = Date.now() + 10 * 60_000;
  let last = row(),
    passed = 0;
  return () => {
    const next = row();
    if (next !== last) passed++;
    last = next;
    return passed < seconds && Date.now() < end;
  };
}

/** Fly a line in the station frame until the clamps have the ship. */
export async function flyIn(
  p: StationPlayer,
  line: readonly StationPoint[],
  align: number,
  seconds = 90,
) {
  const [host] = [...p.c.db.visibleStations.iter()];
  const shipId = p.actor().shipId;
  for (const inTime = gameTime(p, seconds); ;) {
    const claim = p.c.db.ownStationBerth.shipId.find(shipId);
    if (claim?.phase !== "assigned") return;
    const ship = motionInStation(
      host!,
      p.c.db.visibleShipMotion.shipId.find(shipId)!,
    );
    assert(inTime(), `not at the berth in time: ${JSON.stringify(ship)}`);
    const { turn, throttle } = steer(ship, line, 16, align);
    await fly(p, throttle, turn);
    await sleep(80);
  }
}

/** From the reservation to the berth, out into the station, back aboard and away. */
async function visitBerth(
  p: StationPlayer,
  wait: Wait,
  way: {
    /** The way in, up to the last leg to the berth. */
    line: readonly StationPoint[];
    ashore: readonly StationPoint[];
    room: string;
    /** How far the clamps push the ship out when it leaves. */
    clearM: number;
  },
) {
  const shipId = p.actor().shipId,
    { stationId, berthId, toX, toY, toHeading } =
      p.c.db.ownStationBerth.shipId.find(shipId)!;
  const phase = () => p.c.db.ownStationBerth.shipId.find(shipId)?.phase;
  const ship = () =>
    motionInStation(
      p.c.db.visibleStations.stationId.find(stationId)!,
      p.c.db.visibleShipMotion.shipId.find(shipId)!,
    );
  const off = () => Math.hypot(ship().x - toX, ship().y - toY);

  await flyIn(p, [...way.line, [toX, toY]], toHeading);
  const touched = Date.now();
  await wait(() => phase() === "docked", "clamped at " + berthId);
  const clampMs = Date.now() - touched;
  await wait(() => off() < 0.05, "held at the berth");
  // The helm is off while the station holds the ship.
  await fly(p, 1, 1);
  await sleep(600);
  assert(off() < 0.05, "stays held");
  await fly(p, 0, 0);

  await sleep(3500);
  await leaveNativePilot(p.c);
  const { entryId } = p.c.db.ownStationBerth.shipId.find(shipId)!;
  const { inside, normal } = prefabEvaModel(
    STARTER_PREFAB,
    STARTER_CATALOG,
  ).entries.find(({ id }) => id === entryId)!;
  const lock: StationPoint = [
    inside[0] - normal[0] * 0.5,
    inside[1] - normal[1] * 0.5,
  ];
  // On a busy server the last step may already carry them across the open door.
  await walkStarterTo(p.c, lock).catch((error) => {
    if (p.actor().shipId !== stationId) throw error;
  });
  for (let i = 0; i < 200 && p.actor().shipId === shipId; i++) {
    await p.push(normal[0], normal[1]);
    await sleep(60);
  }
  await wait(() => p.actor().shipId === stationId, "on the station");
  await p.walkTo(way.ashore);
  assert.equal(
    stationStructure(plan.id, plan.revision)!.roomAt(2, ...p.at())?.id,
    way.room,
  );

  // Home the same way.
  await p.walkTo([...way.ashore].reverse().slice(1));
  const c = Math.cos(toHeading),
    s = Math.sin(toHeading),
    home = [toX + lock[0] * c - lock[1] * s, toY + lock[0] * s + lock[1] * c];
  // The last command may still carry them out again: aboard counts once they have stayed there.
  const aboard = () => p.actor().shipId === shipId;
  for (const inTime = gameTime(p, 60); inTime();) {
    if (aboard()) {
      await p.push(0, 0);
      for (const rest = gameTime(p, 2); rest() && aboard();) await sleep(25);
      if (aboard()) break;
    }
    const [x, y] = p.at(),
      d = Math.hypot(home[0]! - x, home[1]! - y) || 1;
    await p.push((home[0]! - x) / d, (home[1]! - y) / d);
    await sleep(60);
  }
  await p.push(0, 0);
  assert(
    aboard(),
    `back aboard: on ${p.actor().shipId} at ${p.at().join()}, home ${home.join()}`,
  );

  await takeSeat(p);
  await p.c.reducers.leaveStationBerth({ operationId: operation() });
  await wait(() => phase() === "departing", "let go");
  assert(off() >= way.clearM, "pushed clear of the wall");
  return { berthId, clampMs };
}

export async function stationDockSmoke(
  client: Client,
  shortWait: Wait,
  operator: Operator,
) {
  const wait = patient(shortWait);
  const players = await Promise.all(
    ["Berth One", "Berth Two"].map((name) => stationPlayer(client, wait, name)),
  );
  const eastOf = (p: StationPlayer) =>
    p.c.db.visibleShipMotion.shipId.find(p.actor().shipId)!.x;
  // The first one to go in is the one ahead in the lane.
  players.sort((p, q) => eastOf(q) - eastOf(p));
  const [a, b] = players;
  try {
    const shipId = a!.actor().shipId;
    const motion = () => a!.c.db.visibleShipMotion.shipId.find(shipId)!;
    const start = motion(),
      stationId = "keystone-test";
    // The ship begins in the lane, 90 m before berth N2.
    placeKeystone(
      operator,
      start,
      start.systemId,
      players.map((p) => p.actor().id),
      undefined,
      { at: [44, 186], heading: 0 },
    );
    await Promise.all(players.map((p) => subscribeBerths(p, wait)));
    const host = () => a!.c.db.visibleStations.stationId.find(stationId);
    await wait(() => !!host(), "the station is known");
    const ask = (p: StationPlayer, berthId: string) =>
      p.c.reducers.requestStationBerth({
        stationId,
        berthId,
        operationId: operation(),
      });
    const claimOf = (p: StationPlayer, id = p.actor().shipId) =>
      p.c.db.ownStationBerth.shipId.find(id);

    await assert.rejects(ask(a!, "N2"), /pilot seat/);
    await Promise.all(players.map(takeSeat));
    await ask(a!, "N2");
    await wait(() => claimOf(a!)?.phase === "assigned", "N2 is reserved");
    await ask(b!, "N2");
    await wait(() => claimOf(b!)?.phase === "hold", "the second ship waits");
    await ask(b!, "");
    await wait(() => claimOf(b!)?.phase === "assigned", "another berth");
    assert.notEqual(claimOf(b!)!.berthId, "N2");
    // A reservation names nobody.
    const other = [...b!.c.db.visibleStationBerths.iter()].find(
      ({ berthId }) => berthId === "N2",
    )!;
    assert.equal(other.shipId, "");

    const collar = await visitBerth(a!, wait, {
      line: [
        [-165, 186],
        [80, 186],
        [110, 154.5],
      ],
      ashore: [
        [134, 138],
        [134, 134],
      ],
      room: "wharf",
      clearM: 12,
    });

    return collar;
  } finally {
    for (const p of players) {
      await p.c.reducers
        .cancelStationBerth({ operationId: operation() })
        .catch(() => {});
      p.c.disconnect();
    }
  }
}

/** A hangar: through the curtain onto the marked spot, out to Freight Street and back, and away. */
export async function stationHangarSmoke(
  client: Client,
  shortWait: Wait,
  operator: Operator,
) {
  const wait = patient(shortWait);
  const p = await stationPlayer(client, wait, "Hangar One");
  try {
    const shipId = p.actor().shipId,
      start = p.c.db.visibleShipMotion.shipId.find(shipId)!,
      claim = () => p.c.db.ownStationBerth.shipId.find(shipId);
    const stationId = "keystone-test";
    // Ships of earlier players wait in a row every 50 m along x. The station is turned by a quarter, so
    // that its freight lane does not lead through them.
    placeKeystone(operator, start, start.systemId, [p.actor().id], undefined, {
      at: [-110, 84],
      heading: Math.PI / 2,
    });
    await subscribeBerths(p, wait);
    await wait(() => {
      const row = p.c.db.visibleStations.stationId.find(stationId);
      return !!row && Math.abs(motionInStation(row, start).x + 110) < 1;
    }, "the station is there");
    await takeSeat(p);
    await p.c.reducers.requestStationBerth({
      stationId,
      berthId: "H2",
      operationId: operation(),
    });
    await wait(() => claim()?.phase === "assigned", "H2 is reserved");
    return await visitBerth(p, wait, {
      line: [[-165, 84]],
      ashore: [
        [44, 78],
        [51, 84],
        [58, 84],
      ],
      room: "street",
      clearM: 0,
    });
  } finally {
    await p.c.reducers
      .cancelStationBerth({ operationId: operation() })
      .catch(() => {});
    p.c.disconnect();
  }
}
