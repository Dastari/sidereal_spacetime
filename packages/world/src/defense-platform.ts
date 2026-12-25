import { isBackdrop } from "@sidereal/content/shared-system";
import { saveShipMotion } from "./ship-place";
import {
  SenderError,
  type ReducerCtx,
  type InferSchema,
} from "spacetimedb/server";
import {
  SHARED_SYSTEM_SEED,
  SHARED_SYSTEM_MAX_TOTAL_SHIPS,
} from "@sidereal/content/shared-system";
import { prefabById } from "@sidereal/content/prefabs";
import { GUN_PLATFORM_NAME } from "@sidereal/content/display-names";
import { installPrefabShip } from "./prefab-ship-authority";
import { FED_SENTINEL_PIN } from "./prefab-ship-pins";
import {
  requireShipOperator,
  archiveJson,
  priorOperation,
} from "./ship-operator";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { readShipArmament, stepPlatformDefense } from "./ship-mount-activation";
import { isShipDestroyed } from "./combat-damage";
import { GUN_PLATFORM } from "@sidereal/sim/gun-platform";
import { mountTraceRange } from "@sidereal/sim/ship-defense";
import { restoreHull } from "./ship-rearm";
import { enemyShip } from "./faction-relations";
import { periodStarts } from "./world-clock";
import type world from "./index";
import { shipMotionOf, shipMotionsIn } from "./ship-motion";
type Context = ReducerCtx<InferSchema<typeof world>>;

/** The common obstruction rules for installing and for returning a platform: what is in the way. */
function berthObstruction(
  ctx: Context,
  x: number,
  y: number,
  systemId: string,
  ownId = "",
): string | undefined {
  const { db } = ctx,
    radius = Math.hypot(x, y);
  if (!Number.isFinite(radius) || radius < 700 || radius > 10000)
    return "Sentinel berth outside the permitted range";
  let ships = 0;
  for (const m of shipMotionsIn(db, systemId)) {
    if (m.shipId === ownId) continue;
    if (
      ++ships >= SHARED_SYSTEM_MAX_TOTAL_SHIPS ||
      Math.hypot(x - m.x, y - m.y) < 120
    )
      return "No safe platform berth";
  }
  for (const body of db.systemBody.by_system.filter(systemId)) {
    if (isBackdrop(body.kind)) continue;
    const m = db.bodyWorldMotion.bodyId.find(body.id);
    if (m && Math.hypot(x - m.x, y - m.y) < body.radius + 80)
      return "Platform berth obstructed";
  }
}

// Explicit operator installation only. The platform starts at rest and holds
// this berth. The beacon follows its accepted world motion.
export function installSentinel(
  ctx: Context,
  args: { operationId: string; x: number; y: number },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "install-sentinel",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const { x, y } = args,
    systemId = SHARED_SYSTEM_SEED.systemId;
  if (db.defensePlatform.id.find("sentinel"))
    throw new SenderError("Sentinel already installed");
  const obstruction = berthObstruction(ctx, x, y, systemId);
  if (obstruction) throw new SenderError(obstruction);
  const pin = FED_SENTINEL_PIN;
  const { shipId } = installPrefabShip(
    ctx,
    undefined,
    {
      prefabId: pin.prefabId,
      name: GUN_PLATFORM_NAME,
      pose: { kind: "at", systemId, x, y, heading: 0 },
    },
    { boardActor: false },
  );
  if (
    db.constructionInstance.id.find(shipId)?.blueprintSha256 !==
      pin.blueprintSha256 ||
    db.constructionFlightBinding.shipId.find(shipId)?.definitionSha256 !==
      pin.flightDefinitionSha256
  )
    throw new SenderError("Sentinel installation pin mismatch");
  db.defensePlatform.insert({
    id: "sentinel",
    shipId,
    factionId: "federation",
    revision: BigInt(prefabById(pin.prefabId)!.revision),
    nextScanMicros: 0n,
  });
  db.defensePlatformBerth.insert({ shipId, x, y, heading: 0 });
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ shipId, systemId, x, y }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** Backfill for a platform installed before station keeping. Its receipt names
 * the intended berth. Without one, hold the current pose. */
function ensureBerth(ctx: Context, shipId: string) {
  const { db } = ctx;
  if (db.defensePlatformBerth.shipId.find(shipId)) return;
  const motion = shipMotionOf(db, shipId);
  if (!motion) return;
  let { x, y, heading } = motion;
  for (const op of db.shipOperatorOperation.iter()) {
    if (op.kind !== "install-sentinel") continue;
    const receipt = JSON.parse(op.summaryJson);
    if (
      receipt.shipId !== shipId ||
      receipt.systemId !== motion.systemId ||
      !Number.isFinite(receipt.x) ||
      !Number.isFinite(receipt.y)
    )
      continue;
    ({ x, y } = receipt);
    heading = 0;
    break;
  }
  db.defensePlatformBerth.insert({ shipId, x, y, heading });
}

/** Repair, rearm and return to the recorded berth at rest, or say why not. */
function refit(ctx: Context, shipId: string) {
  const { db } = ctx,
    rig = readShipArmament(ctx, shipId);
  if (!rig) return "Sentinel is not installed";
  ensureBerth(ctx, shipId);
  const berth = db.defensePlatformBerth.shipId.find(shipId),
    before = shipMotionOf(db, shipId);
  if (!berth || !before) return "Sentinel has no motion";
  if (
    [
      ...db.shipDockingLink.by_ship_a.filter(shipId),
      ...db.shipDockingLink.by_ship_b.filter(shipId),
    ].some((link) => link.state === "docked")
  )
    return `Undock from the ${GUN_PLATFORM_NAME} first`;
  const obstruction = berthObstruction(
    ctx,
    berth.x,
    berth.y,
    before.systemId,
    shipId,
  );
  if (obstruction) return obstruction;
  const hull = restoreHull(ctx, shipId, rig);
  // Its parts are new: they leave scrap again.
  for (const { key } of [...db.shipPieceShed.by_ship.filter(shipId)])
    db.shipPieceShed.key.delete(key);
  const { x, y, heading } = berth,
    cell = spatialCell(berth),
    now = ctx.timestamp.microsSinceUnixEpoch;
  saveShipMotion(db, {
    ...before,
    x,
    y,
    heading,
    vx: 0,
    vy: 0,
    omega: 0,
    serverTick: now / 50_000n,
    cellX: BigInt(cell.cellX),
    cellY: BigInt(cell.cellY),
  });
  return { shipId, x, y, heading, ...hull, before };
}

/** Explicit maintenance for a wrecked or distant platform. */
export function restoreSentinel(ctx: Context, args: { operationId: string }) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "restore-sentinel",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const shipId = db.defensePlatform.id.find("sentinel")?.shipId;
  const done = shipId ? refit(ctx, shipId) : "Sentinel is not installed";
  if (typeof done === "string") throw new SenderError(done);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson(done),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** Some time after its loss somebody has put it in order again, when no player is there to see it: not
 * at the wreck, and not where it will stand (#1423). */
function refitLost(ctx: Context, shipId: string) {
  const { db } = ctx,
    now = ctx.timestamp.microsSinceUnixEpoch;
  if (!isShipDestroyed(ctx, shipId)) return;
  // The last part that broke. Hits on what is broken already change nothing.
  let lost = 0n;
  for (const { hp, updatedMicros } of db.shipComponentDamage.by_ship.filter(
    shipId,
  ))
    if (hp <= 0 && updatedMicros > lost) lost = updatedMicros;
  if (now < lost + BigInt(GUN_PLATFORM.refitMs) * 1000n) return;
  const wreck = shipMotionOf(db, shipId),
    berth = db.defensePlatformBerth.shipId.find(shipId),
    rig = readShipArmament(ctx, shipId);
  if (!wreck || !berth || !rig) return;
  const clearM =
      GUN_PLATFORM.refitClearM +
      Math.max(0, ...rig.arcs.map((arc) => mountTraceRange(arc))),
    near = (at: { systemId: string; x: number; y: number } | undefined) =>
      at?.systemId === wreck.systemId &&
      [wreck, berth].some((p) => Math.hypot(at.x - p.x, at.y - p.y) < clearM);
  for (const body of db.evaBody.iter()) if (near(body)) return;
  for (const { connected, shipId: aboard } of db.character.iter())
    if (connected && near(shipMotionOf(db, aboard))) return;
  refit(ctx, shipId);
}
/** Scans five times a second, on the first step of each fifth. The world's step clock
 * decides that, so an idle platform writes nothing. */
export function stepDefensePlatforms(ctx: Context, previousStep?: bigint) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (!periodStarts(previousStep, now, 200_000n)) return;
  const platform = ctx.db.defensePlatform.id.find("sentinel");
  if (!platform) return;
  ensureBerth(ctx, platform.shipId);
  refitLost(ctx, platform.shipId);
  const hit = ctx.db.shipDefense.shipId.find(platform.shipId);
  stepPlatformDefense(
    ctx,
    platform.shipId,
    (id) =>
      // Whoever shoots at it, war or not, until some time after the last hit.
      (hit?.attacker === id && hit.untilMicros > now) ||
      enemyShip(ctx, platform.factionId, id),
  );
}
