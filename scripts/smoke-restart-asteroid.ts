/**
 * Restart persistence check for the moving approach asteroid (#355).
 *
 * Immediate restarts still verify the asteroid through Smoke Beta's normal
 * `visible_body_motion` / `visible_body_descriptions` views (within 400 m).
 * Delayed restarts where the drifting asteroid has legitimately left Beta's
 * 400 m discovery radius verify persistence independently through operator-only
 * SQL on `body_world_motion` (positive velocity + advancing server ticks) and
 * assert that Beta's ordinary actor views do not leak the out-of-range body.
 */
import assert from "node:assert/strict";
import {
  SPACE_DISCOVERY_RADIUS_METERS,
  withinSpaceDiscovery,
} from "../packages/sim/src/spatial-cells";

export interface OperatorBodyMotion {
  bodyId: string;
  systemId: string;
  x: number;
  y: number;
  vy: number;
  serverTick: bigint;
}

export interface ObserverShipMotion {
  systemId: string;
  x: number;
  y: number;
}

export interface VisibleBodySample {
  id: string;
  tick: bigint;
  vy: number;
}

export type OperatorSqlReader = (
  columns: string[],
  from: string,
) => Record<string, unknown>[];

export interface MovingAsteroidRestartResult {
  mode: "immediate-visible" | "delayed-outside-discovery";
  bodyId: string;
  distanceM: number;
  x: number;
  y: number;
  vy: number;
  firstTick: string;
  nextTick: string;
}

const SAFE_BODY_ID = /^[a-zA-Z0-9._:-]{1,128}$/;

export function readOperatorBodyMotion(
  sql: OperatorSqlReader,
  bodyId: string,
): OperatorBodyMotion | undefined {
  if (!SAFE_BODY_ID.test(bodyId)) {
    throw new Error(`Invalid moving asteroid body id: ${bodyId}`);
  }
  const rows = sql(
    ["body_id", "system_id", "x", "y", "vy", "server_tick"],
    `body_world_motion WHERE body_id = '${bodyId}'`,
  );
  const row = rows[0];
  if (!row) return undefined;
  return {
    bodyId: String(row.body_id),
    systemId: String(row.system_id),
    x: Number(row.x),
    y: Number(row.y),
    vy: Number(row.vy),
    serverTick: BigInt(String(row.server_tick)),
  };
}

export function isWithinActorDiscovery(
  observer: ObserverShipMotion,
  body: Pick<OperatorBodyMotion, "systemId" | "x" | "y">,
): boolean {
  return (
    observer.systemId === body.systemId &&
    withinSpaceDiscovery(observer, body, SPACE_DISCOVERY_RADIUS_METERS)
  );
}

export async function verifyMovingAsteroidRestart(options: {
  movingRockId: string;
  sql: OperatorSqlReader;
  readObserverMotion: () => ObserverShipMotion | undefined;
  readVisibleBodies: () => readonly VisibleBodySample[];
  wait: (fn: () => boolean, message: string) => Promise<void>;
}): Promise<MovingAsteroidRestartResult> {
  const { movingRockId, sql, readObserverMotion, readVisibleBodies, wait } =
    options;

  await wait(
    () => !!readObserverMotion() && readVisibleBodies().length > 0,
    "observer ship motion and shared bodies after restart",
  );

  // 1. Operator-only fixture inspection proves canonical persistence & advancing ticks
  //    independently of whether the rock is still within 400 m of Smoke Beta.
  let first: OperatorBodyMotion | undefined;
  await wait(() => {
    const sample = readOperatorBodyMotion(sql, movingRockId);
    if (sample && sample.vy > 0 && sample.serverTick > 0n) {
      first = sample;
      return true;
    }
    return false;
  }, "moving asteroid row persisted in body_world_motion");

  let next: OperatorBodyMotion | undefined;
  await wait(() => {
    const sample = readOperatorBodyMotion(sql, movingRockId);
    if (sample && sample.vy > 0 && sample.serverTick > first!.serverTick) {
      next = sample;
      return true;
    }
    return false;
  }, "moving asteroid ticks advancing after restart");

  const rock = next!;
  const observer = readObserverMotion()!;
  const distanceM = Math.hypot(rock.x - observer.x, rock.y - observer.y);

  // 2. If still within ordinary 400 m discovery, retain immediate-restart client visibility check
  //    (gracefully falling through if the rock crosses 400 m during the wait).
  if (isWithinActorDiscovery(observer, rock)) {
    let sawVisible = false;
    let latestRock = rock;
    let latestObserver = observer;
    await wait(() => {
      if (
        readVisibleBodies().some(
          (r) => r.id === movingRockId && r.tick > 0n && r.vy > 0,
        )
      ) {
        sawVisible = true;
        return true;
      }
      const curObs = readObserverMotion();
      const curRock = readOperatorBodyMotion(sql, movingRockId);
      if (curObs && curRock && !isWithinActorDiscovery(curObs, curRock)) {
        latestObserver = curObs;
        latestRock = curRock;
        return true;
      }
      return false;
    }, "moving asteroid persisted");

    if (sawVisible) {
      return {
        mode: "immediate-visible",
        bodyId: movingRockId,
        distanceM,
        x: rock.x,
        y: rock.y,
        vy: rock.vy,
        firstTick: first!.serverTick.toString(),
        nextTick: rock.serverTick.toString(),
      };
    }

    // Crossed outside 400 m while waiting: verify ordinary discovery now excludes it.
    await wait(
      () => !readVisibleBodies().some((r) => r.id === movingRockId),
      "out-of-range asteroid hidden from ordinary actor discovery",
    );
    return {
      mode: "delayed-outside-discovery",
      bodyId: movingRockId,
      distanceM: Math.hypot(
        latestRock.x - latestObserver.x,
        latestRock.y - latestObserver.y,
      ),
      x: latestRock.x,
      y: latestRock.y,
      vy: latestRock.vy,
      firstTick: first!.serverTick.toString(),
      nextTick: latestRock.serverTick.toString(),
    };
  }

  // 3. Delayed restart: outside 400 m, ordinary actor views must NOT leak the asteroid.
  assert(
    !readVisibleBodies().some((r) => r.id === movingRockId),
    `ordinary actor discovery leaked out-of-range asteroid ${movingRockId} at ${distanceM.toFixed(1)} m (> ${SPACE_DISCOVERY_RADIUS_METERS} m)`,
  );
  return {
    mode: "delayed-outside-discovery",
    bodyId: movingRockId,
    distanceM,
    x: rock.x,
    y: rock.y,
    vy: rock.vy,
    firstTick: first!.serverTick.toString(),
    nextTick: rock.serverTick.toString(),
  };
}
