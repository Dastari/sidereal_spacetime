/**
 * Station berths (#490) over real websockets: a pilot asks for a berth, flies the lane, is taken by the
 * clamps, walks out onto the Wharf and back, and leaves; a second ship gets another berth meanwhile.
 */
import assert from "node:assert/strict";
import { KEYSTONE_PLAN as plan } from "../packages/content/src/station-plan";
import { tables } from "../packages/net/src/generated";
import {
  berthFrame,
  motionInStation,
  shipBerths,
} from "../packages/sim/src/station-docking";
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
type Operator = (reducer: string, ...args: string[]) => void;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
let serial = 0;
const operation = () => `dock-smoke-${Date.now()}-${++serial}`;

/** What a pilot does by hand: turn towards a point ahead on the line, slow down near its end. */
export function steer(
  ship: { x: number; y: number; heading: number },
  line: readonly StationPoint[],
  cruise: number,
  align?: number,
) {
  const at: StationPoint = [ship.x, ship.y],
    near = nearestAlong(line, at),
    end = line.at(-1)!,
    left = Math.hypot(end[0] - at[0], end[1] - at[1]);
  const { at: aim } = pointAlong(line, near.along + 16);
  const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  const want =
    align !== undefined && left < 6
      ? align
      : Math.atan2(-(aim[0] - at[0]), aim[1] - at[1]);
  const error = wrap(want - ship.heading);
  return {
    left,
    turn: Math.max(-1, Math.min(1, error * 1.6)),
    throttle:
      (Math.min(cruise, Math.max(2.4, left / 4)) *
        Math.max(0.1, Math.cos(error))) /
      30,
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
async function takeSeat({ c }: StationPlayer) {
  for (let tries = 0; ; tries++)
    try {
      return await enterNativePilot(c);
    } catch (error) {
      if (tries > 20 || !isStaleShipPowerError(error)) throw error;
    }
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
  for (const end = Date.now() + seconds * 1000; ;) {
    const claim = p.c.db.ownStationBerth.shipId.find(shipId);
    if (claim?.phase !== "assigned") return;
    const ship = motionInStation(
      host!,
      p.c.db.visibleShipMotion.shipId.find(shipId)!,
    );
    assert(
      Date.now() < end,
      `not at the berth in time: ${JSON.stringify(ship)}`,
    );
    const { turn, throttle } = steer(ship, line, 22, align);
    await fly(p, throttle, turn);
    await sleep(80);
  }
}

export async function stationDockSmoke(
  client: Client,
  wait: Wait,
  operator: Operator,
) {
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
      [44, 186],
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

    const { toX, toY, toHeading } = claimOf(a!)!;
    await flyIn(
      a!,
      [
        [-165, 186],
        [80, 186],
        [toX - 24, toY + 7],
        [toX, toY],
      ],
      toHeading,
    );
    const touched = Date.now();
    await wait(() => claimOf(a!)?.phase === "docked", "clamped");
    const clamps = Date.now() - touched;
    const at = motionInStation(host()!, motion());
    assert(Math.hypot(at.x - toX, at.y - toY) < 0.05, "held at the berth");
    // The helm is off while the station holds the ship.
    await a!.fly(1, 1);
    await sleep(600);
    const held = motionInStation(host()!, motion());
    assert(Math.hypot(held.x - toX, held.y - toY) < 0.05, "stays held");
    await a!.fly(0, 0);

    // Out through the airlock onto the Wharf, and back.
    await sleep(3500);
    await leaveNativePilot(a!.c);
    const { inside: lock, normal } = prefabEvaModel(
      STARTER_PREFAB,
      STARTER_CATALOG,
    ).entries.find(({ id }) => id === claimOf(a!)!.entryId)!;
    await walkStarterTo(a!.c, [
      lock[0] - normal[0] * 0.5,
      lock[1] - normal[1] * 0.5,
    ]);
    for (let i = 0; i < 200 && a!.actor().shipId === shipId; i++) {
      await a!.push(normal[0], normal[1]);
      await sleep(60);
    }
    await wait(() => a!.actor().shipId === stationId, "on the station");
    const frame = berthFrame(
      plan,
      shipBerths(plan).find(({ id }) => id === "N2")!,
    );
    const inside: StationPoint = [
      frame.at[0] - frame.out[0] * 4,
      frame.at[1] - frame.out[1] * 4,
    ];
    await a!.walkTo([frame.at, inside]);
    const room = stationStructure(plan.id, plan.revision)!.roomAt(
      2,
      ...a!.at(),
    );
    assert.equal(room?.id, "wharf");
    // Home the same way.
    await wait(() => !!claimOf(a!, shipId), "own ship still known");
    for (let i = 0; i < 200 && a!.actor().shipId === stationId; i++) {
      const [x] = a!.at();
      await a!.push(Math.max(-1, Math.min(1, (frame.at[0] - x) * 2)), 1);
      await sleep(60);
    }
    await a!.push(0, 0);
    assert.equal(a!.actor().shipId, shipId, "back aboard");

    await takeSeat(a!);
    await a!.c.reducers.leaveStationBerth({ operationId: operation() });
    await wait(() => claimOf(a!)?.phase === "departing", "let go");
    assert(
      motionInStation(host()!, motion()).y - toY > 12,
      "pushed clear of the wall",
    );
    return { berth: "N2", clampMs: clamps, walked: "both ways" };
  } finally {
    for (const p of players) {
      await p.c.reducers
        .cancelStationBerth({ operationId: operation() })
        .catch(() => {});
      p.c.disconnect();
    }
  }
}
