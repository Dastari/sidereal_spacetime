import { isBackdrop } from "@sidereal/content/shared-system";
import {
  SenderError,
  type ReducerCtx,
  type InferSchema,
} from "spacetimedb/server";
import {
  SHARED_SYSTEM_SEED,
  SHARED_SYSTEM_MAX_SHIPS,
} from "@sidereal/content/shared-system";
import { prefabById } from "@sidereal/content/prefabs";
import { installPrefabShip } from "./prefab-ship-authority";
import { FED_SENTINEL_PIN } from "./prefab-ship-pins";
import {
  requireShipOperator,
  archiveJson,
  priorOperation,
} from "./ship-operator";
import { stepPlatformDefense } from "./ship-mount-activation";
import { enemyShip } from "./faction-relations";
import type world from "./index";
type Context = ReducerCtx<InferSchema<typeof world>>;

// Explicit operator installation only. The platform starts at rest, subject to
// ordinary hull contacts. The beacon follows its accepted world motion.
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
  const radius = Math.hypot(x, y);
  if (
    !Number.isFinite(radius) ||
    radius < 700 ||
    radius > 10000 ||
    db.defensePlatform.id.find("sentinel")
  )
    throw new SenderError(
      "Sentinel already installed or outside the permitted range",
    );
  let ships = 0;
  for (const m of db.shipWorldMotion.by_system.filter(systemId)) {
    if (
      ++ships >= SHARED_SYSTEM_MAX_SHIPS ||
      Math.hypot(x - m.x, y - m.y) < 120
    )
      throw new SenderError("No safe platform berth");
  }
  for (const body of db.systemBody.by_system.filter(systemId)) {
    if (isBackdrop(body.kind)) continue;
    const m = db.bodyWorldMotion.bodyId.find(body.id);
    if (m && Math.hypot(x - m.x, y - m.y) < body.radius + 80)
      throw new SenderError("Platform berth obstructed");
  }
  const pin = FED_SENTINEL_PIN;
  const { shipId } = installPrefabShip(
    ctx,
    undefined,
    {
      prefabId: pin.prefabId,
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
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ shipId, systemId, x, y }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
export function stepDefensePlatforms(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const platform = ctx.db.defensePlatform.id.find("sentinel");
  if (!platform || now < platform.nextScanMicros) return;
  ctx.db.defensePlatform.id.update({
    ...platform,
    nextScanMicros: now + 200_000n,
  });
  stepPlatformDefense(ctx, platform.shipId, (id) =>
    enemyShip(ctx, platform.factionId, id),
  );
}
