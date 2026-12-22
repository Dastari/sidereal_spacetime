import assert from "node:assert/strict";
import type { DbConnection } from "../packages/net/src/generated";
import { prefabById } from "../packages/content/src/prefabs/index";
import { defaultPrefabComponentCatalog } from "../packages/content/src/ship-prefab-catalog";
import { WALK_SPEED_MPS } from "../packages/sim/src/index";
import { prefabFlightModel } from "../packages/sim/src/prefab-flight";
import { prefabPilotPose } from "../packages/sim/src/construction-pilot";
import { prefabWalkRoute } from "../packages/sim/src/prefab-construction";
import { traversalWait as wait } from "./traversal-smoke";

/** The starter ship the standard smoke configures (the owner-picked Wren). */
export const STARTER_PREFAB_ID = "fed.s.wren";
export const STARTER_PREFAB = prefabById(STARTER_PREFAB_ID)!;
export const STARTER_CATALOG = defaultPrefabComponentCatalog();
export const STARTER_FLIGHT_MODEL = prefabFlightModel(
  STARTER_PREFAB,
  STARTER_CATALOG,
);
/** Derived pilot seat and approach, ship-local metres. */
export const STARTER_PILOT_POSE = prefabPilotPose(
  STARTER_FLIGHT_MODEL.station!,
);

// Each socket owns one monotonic lease sequence across walking and flight probes.
export const intentSequences = new WeakMap<DbConnection, bigint>();
export const nextSequence = (c: DbConnection) => {
  const next = (intentSequences.get(c) ?? 0n) + 1n;
  intentSequences.set(c, next);
  return next;
};
export async function walkNative(c: DbConnection, x: number, y: number) {
  // stepActor moves at quarter speed without gravity or maglocks. Reserve
  // travel time for that case as well as a responsive final approach.
  const start = [...c.db.ownCharacters.iter()][0]!;
  const distance = Math.hypot(x - start.localX, y - start.localY);
  const travelMs = (1000 * distance) / (WALK_SPEED_MPS * 0.25);
  let best = distance;
  let stallAt = Date.now() + 15000;
  const end = stallAt + travelMs;
  const stop = () =>
    c.reducers.setIntent({
      sequence: nextSequence(c),
      throttle: 0,
      turn: 0,
      dx: 0,
      dy: 0,
      sprint: false,
    });
  let stopped = false;
  let brakingDistance = 0.35;
  let nudge = 1;
  const begun = Date.now(),
    seen: string[] = [];
  try {
    while (Date.now() < Math.min(stallAt, end)) {
      const { localX, localY } = [...c.db.ownCharacters.iter()][0]!;
      const dx = x - localX,
        dy = y - localY;
      const remaining = Math.hypot(dx, dy);
      seen.push(`${Date.now() - begun}:${remaining.toFixed(2)}`);
      if (remaining < 0.07) {
        // A late server step can advance the outgoing command while accepting
        // the stop. Qualify the settled pose before asking for the seat.
        await stop();
        stopped = true;
        const settled = [...c.db.ownCharacters.iter()][0]!;
        if (Math.hypot(x - settled.localX, y - settled.localY) < 0.07) return;
        brakingDistance = WALK_SPEED_MPS * 0.3;
        continue;
      }
      if (remaining < best - 0.01) {
        best = remaining;
        stallAt = Date.now() + 15000;
      }
      // Late server steps pay a held command for up to 350 ms at once. Close by, that walks
      // past the point again and again (#516): nudge, stop, and look where that ended.
      const near = remaining < 1;
      const scale = near
        ? Math.max(1 / nudge, remaining)
        : Math.max(brakingDistance, remaining);
      stopped = false;
      await c.reducers.setIntent({
        sequence: nextSequence(c),
        throttle: 0,
        turn: 0,
        dx: dx / scale,
        dy: dy / scale,
        sprint: false,
      });
      await new Promise((r) => setTimeout(r, 60));
      if (near) {
        await stop();
        stopped = true;
        // Without gravity the body moves at a quarter of the speed: push harder.
        const at = [...c.db.ownCharacters.iter()][0]!;
        const moved = Math.hypot(at.localX - localX, at.localY - localY);
        if (moved < remaining * 0.3) nudge = Math.min(8, nudge * 2);
        else if (moved > remaining) nudge = Math.max(1, nudge / 2);
        continue;
      }
      // Brake over at least one observed command interval. On a powered
      // deck several sweeps can arrive together between observations.
      const after = [...c.db.ownCharacters.iter()][0]!;
      const moved = Math.hypot(after.localX - localX, after.localY - localY);
      brakingDistance = Math.max(
        brakingDistance,
        Math.min(WALK_SPEED_MPS * 0.3, (1.5 * moved * scale) / remaining),
      );
    }
    const a = [...c.db.ownCharacters.iter()][0]!;
    throw Error(
      `Native walk blocked at ${a.localX},${a.localY} toward ${x},${y}; last ms:metres left ${seen.slice(-12).join(" ")}`,
    );
  } finally {
    if (!stopped) await stop();
  }
}
/** Walk the starter ship's door-aware route from here to a ship-local point. */
export async function walkStarterTo(
  c: DbConnection,
  to: readonly [number, number],
) {
  const a = [...c.db.ownCharacters.iter()][0]!;
  for (const [x, y] of prefabWalkRoute(
    STARTER_PREFAB,
    STARTER_CATALOG,
    [a.localX, a.localY],
    [to[0], to[1]],
  ))
    await walkNative(c, x, y);
}
export async function enterNativePilot(c: DbConnection) {
  await walkStarterTo(c, STARTER_PILOT_POSE.approach);
  await acquireNativePilot(c);
}
type EventTable = {
  onInsert?: (cb: (...args: unknown[]) => void) => void;
  removeOnInsert?: (cb: (...args: unknown[]) => void) => void;
  onUpdate?: (cb: (...args: unknown[]) => void) => void;
  removeOnUpdate?: (cb: (...args: unknown[]) => void) => void;
};

/**
 * Wake immediately when SpacetimeDB delivers a fresh power/flight row update
 * instead of burning up to 40 ms in `traversalWait` polling against the
 * server's 100 ms power-freshness window. Falls back to `traversalWait` for
 * minimal test doubles that omit event registration methods.
 */
async function waitForPilotReadiness(
  c: DbConnection,
  ready: () => boolean,
  message: string,
  timeout = 20000,
) {
  const tables = [
    c.db.ownShipPower,
    c.db.ownAuthoredFlights,
    c.db.ownAuthoredFlightPhysics,
  ] as unknown as (EventTable | undefined)[];
  const eventCapable = tables.some(
    (t) =>
      typeof t?.onInsert === "function" || typeof t?.onUpdate === "function",
  );
  if (!eventCapable) {
    await wait(ready, message, timeout);
    return;
  }
  if (ready()) return;
  await new Promise<void>((resolve, reject) => {
    const cleanups: (() => void)[] = [];
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const cleanup of cleanups) cleanup();
      if (err) reject(err);
      else resolve();
    };
    const check = () => {
      if (ready()) finish();
    };
    const timer = setTimeout(
      () => finish(Error("Traversal review timeout: " + message)),
      timeout,
    );
    for (const table of tables) {
      if (typeof table?.onInsert === "function") {
        table.onInsert(check);
        if (typeof table.removeOnInsert === "function")
          cleanups.push(() => table.removeOnInsert!(check));
      }
      if (typeof table?.onUpdate === "function") {
        table.onUpdate(check);
        if (typeof table.removeOnUpdate === "function")
          cleanups.push(() => table.removeOnUpdate!(check));
      }
    }
    check();
  });
}

export async function acquireNativePilot(c: DbConnection) {
  // Wait for a newly observed powered solve. The actor-filtered power view is
  // already server-freshness checked. Its tick is floor(solvedMicros / 50_000),
  // not the exact solve timestamp: local wall-clock age adds quantization, clock
  // skew and delivery latency, so it cannot impose a tighter freshness gate.
  // The single entry command below still receives exact server-time, station
  // proximity, access and power validation; never retry an authority rejection.
  const currentFlight = () => {
    const shipId = [...c.db.ownCharacters.iter()][0]?.shipId;
    return [...c.db.ownAuthoredFlights.iter()].find((f) => f.shipId === shipId);
  };
  const initial = currentFlight();
  const initialPowerTick =
    (initial && c.db.ownShipPower.shipId.find(initial.shipId)?.tick) ?? 0n;
  let lastReadiness: Record<string, unknown> = {};
  const ready = () => {
    const flight = currentFlight();
    const power = flight && c.db.ownShipPower.shipId.find(flight.shipId);
    const physics =
      flight && c.db.ownAuthoredFlightPhysics.shipId.find(flight.shipId);
    lastReadiness = {
      active: flight?.active,
      flightAdmitted: flight?.flightAdmitted,
      physicsStatus: physics?.status,
      corePowered: power?.corePowered,
      newPoweredTickObserved: !!power && power.tick > initialPowerTick,
    };
    return (
      !!flight?.active &&
      flight.flightAdmitted &&
      physics?.status === "ready" &&
      !!power?.corePowered &&
      power.tick > initialPowerTick
    );
  };
  try {
    await waitForPilotReadiness(
      c,
      ready,
      "starter fresh powered tick and compiled flight ready",
    );
  } catch (error) {
    console.error(
      "Starter readiness timeout: " + JSON.stringify(lastReadiness),
    );
    throw error;
  }
  const f = currentFlight()!;
  assert(
    f?.active && f.flightAdmitted,
    "starter ship has accepted active flight admission",
  );
  // Send one command; a real authority failure still fails the smoke.
  await c.reducers.enterAuthoredPilot({
    stationId: f.stationId,
    expectedStationRevision: f.stationRevision,
    operationId: crypto.randomUUID(),
  });
  await wait(
    () => currentFlight()?.seatState === "seated",
    "native pilot entry",
  );
}
export async function leaveNativePilot(c: DbConnection) {
  await c.reducers.leaveAuthoredPilot({});
  await wait(
    () => [...c.db.ownAuthoredFlights.iter()][0]?.seatState === "none",
    "native pilot supported exit",
  );
}
