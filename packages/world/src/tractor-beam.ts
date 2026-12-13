/**
 * Server-authoritative personal tractor beam (issue #186).
 *
 * Enforces alive/connected actor state, single-target ownership lock per actor and
 * per target, range (<= 12 m) & mass limits, finite coordinates, CAS revisions,
 * idempotent operation receipts, 0.5 m cargo grid snapping with synchronized
 * `inventory_container_scope` & `construction_flight_dirty`, and tick auto-release.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type { Identity } from "spacetimedb";
import type world from "./index";
import {
  TRACTOR_BEAM_LIMITS,
  evaluateTractorEngage,
  isTractorTargetKind,
  snapPositionToHalfMeterGrid,
  type TractorTargetKind,
  type TractorVec3Exact,
} from "@sidereal/sim/tractor-beam";
import {
  CARGO_STANDING_OFFSET_M,
  cargoContainerSpec,
  cargoFootprintForRotation,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
  validateCargoGridPlacement,
} from "@sidereal/sim/cargo-containers";
import { conditionOf } from "@sidereal/sim/combat-damage";
import { readGroundPlacement } from "@sidereal/sim/ground-placement";
import { withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import { canConsume, canReadGame } from "./auth";
import { canAccessShipCargo, deckCargoGridBounds } from "./cargo-containers";
import {
  constructionCollision,
  constructionProtectedOpenings,
} from "./construction-doors";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { itemDefinitions } from "./item-definitions";
import { spaceObserver } from "./shared-world-views";
import { shipPrefabBinding } from "./ship-logic";
export {
  ownTractorBeamLinkProjection,
  visibleTractorBeamLinkProjection,
} from "./tractor-beam-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
type Db = Context["db"];
type CharacterRow = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;
type TractorLinkRow = NonNullable<
  ReturnType<Db["tractorBeamLink"]["characterId"]["find"]>
>;

const MAX_RECEIPTS_PER_CHARACTER = 128;
const MAX_TICK_LINKS = 512;
const MAX_VISIBLE_SCAN = 512;
const MAX_MASS_SCAN = 16_384;
const CORPSE_TARE_MASS_KG = 80;
const WRECK_TARE_MASS_KG = 450;

function fail(message: string): never {
  throw new SenderError(message);
}

function isCharacterDead(ctx: Pick<ReadContext, "db">, characterId: string) {
  const state = ctx.db.characterVitals?.characterId.find(characterId)?.state;
  return !!state && conditionOf(state) === "dead";
}

function connectedActor(ctx: Pick<Context, "db" | "sender">): CharacterRow {
  const actor = [...ctx.db.character.by_owner.filter(ctx.sender)][0];
  if (!actor?.connected) fail("Connected character required");
  return actor;
}

function requireAliveActor(ctx: Pick<Context, "db" | "sender">): CharacterRow {
  const actor = connectedActor(ctx);
  if (isCharacterDead(ctx, actor.id)) fail("You are dead");
  return actor;
}

function validOperationId(operationId: string) {
  if (!/^[A-Za-z0-9:_-]{1,96}$/.test(operationId))
    fail("Invalid tractor beam operation ID");
}

function checkReceipt(
  ctx: Context,
  characterId: string,
  operationId: string,
  requestJson: string,
): { key: string; replay: boolean } {
  validOperationId(operationId);
  const key = `${characterId}:${operationId}`;
  const prior = ctx.db.tractorBeamReceipt.key.find(key);
  if (prior) {
    if (prior.requestJson !== requestJson)
      fail("Operation ID reused with a different request");
    return { key, replay: true };
  }
  return { key, replay: false };
}

function writeReceipt(
  ctx: Context,
  key: string,
  characterId: string,
  requestJson: string,
  revision: bigint,
) {
  const existing = [
    ...ctx.db.tractorBeamReceipt.by_character.filter(characterId),
  ];
  while (existing.length >= MAX_RECEIPTS_PER_CHARACTER) {
    const oldest = existing.shift()!;
    ctx.db.tractorBeamReceipt.key.delete(oldest.key);
  }
  ctx.db.tractorBeamReceipt.insert({
    key,
    characterId,
    requestJson,
    revision,
  });
}

interface ActorPose {
  readonly mode: "eva" | "aboard";
  readonly systemId: string;
  readonly shipId: string;
  readonly deckId: string;
  readonly pos: TractorVec3Exact;
}

function resolveActorPose(
  ctx: Pick<ReadContext, "db">,
  actor: CharacterRow,
): ActorPose {
  const eva = ctx.db.evaBody?.characterId.find(actor.id);
  if (eva) {
    return {
      mode: "eva",
      systemId: eva.systemId,
      shipId: "",
      deckId: "",
      pos: { x: eva.x, y: eva.y, z: 0 },
    };
  }
  const loc = ctx.db.constructionLocation?.characterId.find(actor.id);
  const deck = loc ? ctx.db.constructionDeck?.id.find(loc.deckId) : undefined;
  const admission = ctx.db.worldAdmission?.characterId.find(actor.id);
  const motion = actor.shipId
    ? ctx.db.shipWorldMotion?.shipId.find(actor.shipId)
    : undefined;
  return {
    mode: "aboard",
    systemId: admission?.systemId ?? motion?.systemId ?? "",
    shipId: actor.shipId,
    deckId: loc?.deckId ?? "",
    pos: {
      x: actor.localX,
      y: actor.localY,
      z: deck?.elevation ?? 0,
    },
  };
}

function isActorFreeToOperate(
  ctx: Pick<ReadContext, "db">,
  actor: CharacterRow,
): boolean {
  if (
    ctx.db.constructionTraversal?.characterId.find(actor.id) ||
    ctx.db.constructionStairWalk?.characterId.find(actor.id) ||
    ctx.db.couchSeat?.characterId.find(actor.id) ||
    ctx.db.constructionPilotSeat?.characterId.find(actor.id) ||
    ctx.db.station?.shipId.find(actor.shipId)?.occupantId === actor.id
  )
    return false;
  return true;
}

function containerContentsMassKg(
  ctx: Pick<ReadContext, "db">,
  containerId: string,
): number {
  const container = ctx.db.inventoryContainer?.id.find(containerId);
  if (!container) return 0;
  if (container.kind === "liquid")
    return (
      container.amountLitres *
      (LIQUID_DENSITY_KG_PER_LITRE[container.liquidType] ?? 0)
    );
  const defs = ctx.db.contentDefinition ? itemDefinitions(ctx) : undefined;
  let total = 0;
  let scanned = 0;
  for (const item of ctx.db.inventoryItem.iter()) {
    if (++scanned > MAX_MASS_SCAN) break;
    if (item.containerId !== containerId || item.equipmentSlot) continue;
    const def = defs?.find(item);
    total += (def?.massKg ?? 1) * (item.quantity ?? 1);
  }
  return total;
}

interface ResolvedTractorTarget {
  readonly kind: TractorTargetKind;
  readonly id: string;
  readonly systemId: string;
  readonly shipId: string;
  readonly deckId: string;
  readonly pos: TractorVec3Exact;
  readonly massKg: number;
}

function resolveTractorTarget(
  ctx: ReadContext,
  actor: CharacterRow,
  pose: ActorPose,
  targetKind: TractorTargetKind,
  targetId: string,
  nowMicros: bigint,
  checkAcl: boolean,
): ResolvedTractorTarget | undefined {
  if (!targetId) return undefined;

  if (targetKind === "cargo_crate") {
    if (pose.mode !== "aboard" || !pose.shipId) return undefined;
    const crate = ctx.db.shipCargoContainer?.id.find(targetId);
    if (!crate || crate.shipId !== pose.shipId) return undefined;
    if (pose.deckId && crate.deckId && crate.deckId !== pose.deckId)
      return undefined;
    if (checkAcl && !canAccessShipCargo(ctx, crate.shipId, actor, nowMicros))
      fail("Ship cargo access denied");
    const spec = cargoContainerSpec(crate.sizeClass);
    if (!spec) return undefined;
    const backing = ctx.db.inventoryContainer?.id.find(crate.id);
    const deck = ctx.db.constructionDeck?.id.find(crate.deckId);
    let x = backing?.localX;
    let y = backing?.localY;
    if (x === undefined || y === undefined) {
      const rotated = cargoFootprintForRotation(spec, crate.quarterTurns);
      const binding = ctx.db.constructionInstance
        ? shipPrefabBinding(ctx.db, crate.shipId)
        : null;
      const projected = projectCargoFootprintToShipLocal({
        x: crate.x,
        y: crate.y,
        width: rotated?.width ?? spec.footprintCellsX,
        height: rotated?.height ?? spec.footprintCellsY,
        quarterTurns: crate.quarterTurns,
        prefabOriginM: binding ? prefabOrigin(binding.doc) : undefined,
      });
      x = projected.centreM[0];
      y = projected.centreM[1];
    }
    const massKg = spec.tareMassKg + containerContentsMassKg(ctx, crate.id);
    return {
      kind: "cargo_crate",
      id: crate.id,
      systemId: pose.systemId,
      shipId: crate.shipId,
      deckId: crate.deckId,
      pos: { x, y, z: deck?.elevation ?? pose.pos.z },
      massKg,
    };
  }

  if (targetKind === "ground_item") {
    if (pose.mode !== "aboard" || !pose.shipId) return undefined;
    const item = ctx.db.inventoryItem?.id.find(targetId);
    if (!item || item.equipmentSlot) return undefined;
    const container = ctx.db.inventoryContainer?.id.find(item.containerId);
    if (!container || container.carried || container.shipId !== pose.shipId)
      return undefined;
    const binding = ctx.db.storageBinding?.containerId.find(container.id);
    if (!binding || !binding.placementId.startsWith("ground:"))
      return undefined;
    const placement = readGroundPlacement(binding.placementId);
    if (
      placement &&
      placement.version === 2 &&
      pose.deckId &&
      placement.deckId !== pose.deckId
    )
      return undefined;
    if (
      checkAcl &&
      item.characterId !== actor.id &&
      !canAccessShipCargo(ctx, container.shipId, actor, nowMicros)
    )
      fail("Ground item access denied");
    const defs = ctx.db.contentDefinition ? itemDefinitions(ctx) : undefined;
    const def = defs?.find(item);
    const massKg = (def?.massKg ?? 1) * (item.quantity ?? 1);
    return {
      kind: "ground_item",
      id: item.id,
      systemId: pose.systemId,
      shipId: container.shipId,
      deckId:
        placement && placement.version === 2 ? placement.deckId : pose.deckId,
      pos: { x: container.localX, y: container.localY, z: pose.pos.z },
      massKg,
    };
  }

  // targetKind === "salvage_container"
  const salvage = ctx.db.salvageContainer?.id.find(targetId);
  if (!salvage || salvage.expiresMicros <= nowMicros) return undefined;
  if (salvage.shipId) {
    if (pose.mode !== "aboard" || pose.shipId !== salvage.shipId)
      return undefined;
    if (pose.deckId && salvage.deckId && pose.deckId !== salvage.deckId)
      return undefined;
  } else {
    if (pose.mode !== "eva" || pose.systemId !== salvage.systemId)
      return undefined;
  }
  const tare =
    salvage.kind === "ship_wreck" ? WRECK_TARE_MASS_KG : CORPSE_TARE_MASS_KG;
  const massKg = tare + containerContentsMassKg(ctx, salvage.containerId);
  return {
    kind: "salvage_container",
    id: salvage.id,
    systemId: salvage.systemId || pose.systemId,
    shipId: salvage.shipId,
    deckId: salvage.deckId,
    pos: { x: salvage.x, y: salvage.y, z: pose.pos.z },
    massKg,
  };
}

function projectLink(link: TractorLinkRow) {
  return {
    characterId: link.characterId,
    systemId: link.systemId,
    shipId: link.shipId,
    deckId: link.deckId,
    targetKind: link.targetKind,
    targetId: link.targetId,
    holdX: link.holdX,
    holdY: link.holdY,
    holdZ: link.holdZ,
    holdRotation: link.holdRotation,
    active: link.active,
    revision: link.revision,
    updatedMicros: link.updatedMicros,
  };
}

export interface EngageTractorBeamArgs {
  targetKind: string;
  targetId: string;
  expectedRevision: bigint;
  operationId: string;
}

/** Engage the actor's personal tractor beam on a reachable, valid target. */
export function engageTractorBeam(ctx: Context, args: EngageTractorBeamArgs) {
  const actor = requireAliveActor(ctx);
  if (!isTractorTargetKind(args.targetKind))
    fail(`Unsupported tractor beam target kind: ${args.targetKind}`);
  if (!args.targetId || args.targetId.length > 128)
    fail("Invalid tractor beam target ID");

  const requestJson = JSON.stringify([
    "engage-tractor-beam-v1",
    args.targetKind,
    args.targetId,
    args.expectedRevision.toString(),
  ]);
  const receipt = checkReceipt(ctx, actor.id, args.operationId, requestJson);
  if (receipt.replay) return;

  if (!isActorFreeToOperate(ctx, actor))
    fail("Stand free before engaging the tractor beam");

  const existing = ctx.db.tractorBeamLink.characterId.find(actor.id);
  if (existing?.active)
    fail("Tractor beam already active; release current target first");
  const priorRevision = existing?.revision ?? 0n;
  if (priorRevision !== args.expectedRevision)
    fail("Tractor beam revision conflict");

  for (const held of ctx.db.tractorBeamLink.by_target.filter([
    args.targetKind,
    args.targetId,
  ])) {
    if (held.active && held.characterId !== actor.id)
      fail("Target is already held by another tractor beam");
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const pose = resolveActorPose(ctx, actor);
  const target = resolveTractorTarget(
    ctx,
    actor,
    pose,
    args.targetKind,
    args.targetId,
    now,
    true,
  );
  if (!target) fail("Tractor beam target not found or unavailable");

  const check = evaluateTractorEngage(pose.pos, target.pos, target.massKg);
  if (!check.ok) {
    if (check.reason === "out_of_range")
      fail(
        `Target exceeds personal tractor beam range (${TRACTOR_BEAM_LIMITS.maxRangeM} m)`,
      );
    if (check.reason === "mass_exceeded")
      fail(
        `Target exceeds personal tractor beam mass cap (${TRACTOR_BEAM_LIMITS.maxTargetMassKg} kg)`,
      );
    fail("Tractor beam target state is invalid");
  }

  const nextRevision = priorRevision + 1n;
  const row = {
    characterId: actor.id,
    owner: ctx.sender,
    systemId: target.systemId,
    shipId: target.shipId,
    deckId: target.deckId,
    targetKind: target.kind,
    targetId: target.id,
    holdX: target.pos.x,
    holdY: target.pos.y,
    holdZ: target.pos.z,
    holdRotation: 0,
    active: true,
    revision: nextRevision,
    updatedMicros: now,
  };
  if (existing) ctx.db.tractorBeamLink.characterId.update(row);
  else ctx.db.tractorBeamLink.insert(row);
  writeReceipt(ctx, receipt.key, actor.id, requestJson, nextRevision);
}

export interface UpdateTractorTargetArgs {
  holdX: number;
  holdY: number;
  holdZ: number;
  holdRotation: number;
  expectedRevision: bigint;
  operationId: string;
}

/** Update the tractor beam's desired hold point and orientation within range of the actor. */
export function updateTractorTarget(
  ctx: Context,
  args: UpdateTractorTargetArgs,
) {
  const actor = requireAliveActor(ctx);
  if (
    !Number.isFinite(args.holdX) ||
    !Number.isFinite(args.holdY) ||
    !Number.isFinite(args.holdZ) ||
    !Number.isFinite(args.holdRotation)
  )
    fail("Tractor hold coordinates and rotation must be finite");

  const requestJson = JSON.stringify([
    "update-tractor-target-v1",
    args.holdX,
    args.holdY,
    args.holdZ,
    args.holdRotation,
    args.expectedRevision.toString(),
  ]);
  const receipt = checkReceipt(ctx, actor.id, args.operationId, requestJson);
  if (receipt.replay) return;

  const link = ctx.db.tractorBeamLink.characterId.find(actor.id);
  if (!link?.active) fail("No active tractor beam link");
  if (link.revision !== args.expectedRevision)
    fail("Tractor beam revision conflict");

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const pose = resolveActorPose(ctx, actor);
  if (
    !isTractorTargetKind(link.targetKind) ||
    !resolveTractorTarget(
      ctx,
      actor,
      pose,
      link.targetKind,
      link.targetId,
      now,
      false,
    )
  )
    fail("Held tractor beam target is no longer available");

  const rangeCheck = evaluateTractorEngage(
    pose.pos,
    { x: args.holdX, y: args.holdY, z: args.holdZ },
    0,
  );
  if (!rangeCheck.ok)
    fail(
      `Tractor hold point exceeds max range (${TRACTOR_BEAM_LIMITS.maxRangeM} m)`,
    );

  const nextRevision = link.revision + 1n;
  ctx.db.tractorBeamLink.characterId.update({
    ...link,
    holdX: args.holdX,
    holdY: args.holdY,
    holdZ: args.holdZ,
    holdRotation: args.holdRotation,
    revision: nextRevision,
    updatedMicros: now,
  });
  writeReceipt(ctx, receipt.key, actor.id, requestJson, nextRevision);
}

export interface ReleaseTractorBeamArgs {
  expectedRevision: bigint;
  operationId: string;
}

/** Release the actor's active personal tractor beam link (CAS + idempotent receipt). */
export function releaseTractorBeam(ctx: Context, args: ReleaseTractorBeamArgs) {
  const actor = connectedActor(ctx);
  const requestJson = JSON.stringify([
    "release-tractor-beam-v1",
    args.expectedRevision.toString(),
  ]);
  const receipt = checkReceipt(ctx, actor.id, args.operationId, requestJson);
  if (receipt.replay) return;

  const link = ctx.db.tractorBeamLink.characterId.find(actor.id);
  if (!link?.active) fail("No active tractor beam link");
  if (link.revision !== args.expectedRevision)
    fail("Tractor beam revision conflict");

  const nextRevision = link.revision + 1n;
  ctx.db.tractorBeamLink.characterId.delete(actor.id);
  writeReceipt(ctx, receipt.key, actor.id, requestJson, nextRevision);
}

export interface SnapTractorCargoToGridArgs {
  containerId: string;
  gridX: number;
  gridY: number;
  quarterTurns: number;
  expectedRevision: bigint;
  operationId: string;
}

/**
 * Snap a currently-held cargo crate onto the ship deck's 0.5 m grid within ship bounds,
 * synchronizing `ship_cargo_container`, `inventory_container`, `inventory_container_scope`,
 * and `construction_flight_dirty`, then releasing the tractor beam cleanly.
 */
export function snapTractorCargoToGrid(
  ctx: Context,
  args: SnapTractorCargoToGridArgs,
) {
  const actor = requireAliveActor(ctx);
  let snapped: ReturnType<typeof snapPositionToHalfMeterGrid>;
  try {
    snapped = snapPositionToHalfMeterGrid(
      args.gridX,
      args.gridY,
      args.quarterTurns,
    );
  } catch (err) {
    fail(err instanceof Error ? err.message : "Invalid snap grid coordinates");
  }

  const requestJson = JSON.stringify([
    "snap-tractor-cargo-v1",
    args.containerId,
    snapped.x,
    snapped.y,
    snapped.rotationQuarterTurns,
    args.expectedRevision.toString(),
  ]);
  const receipt = checkReceipt(ctx, actor.id, args.operationId, requestJson);
  if (receipt.replay) return;

  const link = ctx.db.tractorBeamLink.characterId.find(actor.id);
  if (
    !link?.active ||
    link.targetKind !== "cargo_crate" ||
    link.targetId !== args.containerId
  )
    fail("Tractor beam is not holding the specified cargo container");

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const crate = ctx.db.shipCargoContainer.id.find(args.containerId);
  if (!crate) fail("Cargo container not found");
  if (!canAccessShipCargo(ctx, crate.shipId, actor, now))
    fail("Ship cargo access denied");
  if (crate.revision !== args.expectedRevision)
    fail("Cargo container revision conflict");

  const pose = resolveActorPose(ctx, actor);
  if (pose.mode !== "aboard" || pose.shipId !== crate.shipId)
    fail("Board the target ship to snap cargo onto its deck");
  if (pose.deckId && crate.deckId && pose.deckId !== crate.deckId)
    fail("Move onto the cargo container's deck to snap it");

  const spec = cargoContainerSpec(crate.sizeClass);
  const rotated =
    spec && cargoFootprintForRotation(spec, snapped.rotationQuarterTurns);
  if (!spec || !rotated) fail("Unknown cargo container size class");

  const bounds = deckCargoGridBounds(ctx, crate.shipId, crate.deckId);
  if (
    snapped.x < bounds.minX ||
    snapped.y < bounds.minY ||
    snapped.x + rotated.width > bounds.maxX ||
    snapped.y + rotated.height > bounds.maxY
  )
    fail("Snapped cargo footprint extends outside ship deck bounds");

  const cellX = Math.floor(snapped.x);
  const cellY = Math.floor(snapped.y);
  const existingOnShip = [
    ...ctx.db.shipCargoContainer.by_ship.filter(crate.shipId),
  ];
  const gridCheck = validateCargoGridPlacement({
    containerId: crate.id,
    deckId: crate.deckId,
    sizeClass: crate.sizeClass,
    x: cellX,
    y: cellY,
    quarterTurns: snapped.rotationQuarterTurns,
    bounds,
    existing: existingOnShip,
  });
  if (!gridCheck.ok) fail(gridCheck.message);

  const binding = ctx.db.constructionInstance
    ? shipPrefabBinding(ctx.db, crate.shipId)
    : null;
  const prefabOriginM = binding ? prefabOrigin(binding.doc) : undefined;
  const deck = ctx.db.constructionDeck?.id.find(crate.deckId);
  const supportHeightM = (deck?.elevation ?? 0) + CARGO_STANDING_OFFSET_M;
  const projected = projectCargoFootprintToShipLocal({
    x: snapped.x,
    y: snapped.y,
    width: rotated.width,
    height: rotated.height,
    quarterTurns: snapped.rotationQuarterTurns,
    prefabOriginM,
  });

  const rangeCheck = evaluateTractorEngage(
    pose.pos,
    { x: projected.centreM[0], y: projected.centreM[1], z: pose.pos.z },
    0,
  );
  if (!rangeCheck.ok)
    fail(
      `Snapped cargo destination exceeds tractor beam range (${TRACTOR_BEAM_LIMITS.maxRangeM} m)`,
    );

  let accessPointM: readonly [number, number, number] = [
    (projected.approachesM[0] ?? projected.centreM)[0],
    (projected.approachesM[0] ?? projected.centreM)[1],
    supportHeightM,
  ];
  let instanceRevision = 0n;
  const instance = ctx.db.constructionInstance?.id.find(crate.shipId);
  if (instance && deck) {
    const frame = constructionCollision(ctx, instance, crate.deckId);
    const protectedSegments = constructionProtectedOpenings(
      instance,
      crate.deckId,
    );
    const crewPositionsM: [number, number][] = [];
    if (ctx.db.character?.by_ship && ctx.db.constructionLocation?.characterId) {
      for (const c of ctx.db.character.by_ship.filter(crate.shipId)) {
        const loc = ctx.db.constructionLocation.characterId.find(c.id);
        if (loc?.instanceId === crate.shipId && loc.deckId === crate.deckId) {
          crewPositionsM.push([c.localX, c.localY]);
          if (crewPositionsM.length >= 128) break;
        }
      }
    }
    const deckValidation = validateCargoDeckPlacement({
      containerId: crate.id,
      cellPolygonM: projected.cellPolygonM,
      polygonM: projected.polygonM,
      approachesM: projected.approachesM,
      frame,
      supportHeightM,
      crewPositionsM,
      protectedSegments,
    });
    if (!deckValidation.ok) fail(deckValidation.message);
    accessPointM = deckValidation.accessPointM;
    instanceRevision = instance.revision;
  } else if (instance) {
    instanceRevision = instance.revision;
  }

  const nextRevision = crate.revision + 1n;
  ctx.db.shipCargoContainer.id.update({
    ...crate,
    x: cellX,
    y: cellY,
    quarterTurns: snapped.rotationQuarterTurns,
    revision: nextRevision,
    updatedMicros: now,
  });

  const backing = ctx.db.inventoryContainer?.id.find(crate.id);
  if (backing)
    ctx.db.inventoryContainer.id.update({
      ...backing,
      localX: projected.centreM[0],
      localY: projected.centreM[1],
    });

  if (ctx.db.inventoryContainerScope) {
    const scope = ctx.db.inventoryContainerScope.containerId.find(crate.id);
    if (scope) {
      ctx.db.inventoryContainerScope.containerId.update({
        ...scope,
        deckId: crate.deckId,
        instanceRevision,
        accessX: accessPointM[0],
        accessY: accessPointM[1],
        accessZ: accessPointM[2],
        lifecycle: "active",
        revision: scope.revision + 1n,
      });
    } else {
      ctx.db.inventoryContainerScope.insert({
        containerId: crate.id,
        rootContainerId: crate.id,
        revision: nextRevision,
        rootKind: "instance",
        rootCharacterId: "",
        instanceId: crate.shipId,
        deckId: crate.deckId,
        placedObjectId: `cargo:${crate.id}`,
        instanceRevision,
        definitionRevision: `cargo-container:${spec.sizeClass}`,
        accessX: accessPointM[0],
        accessY: accessPointM[1],
        accessZ: accessPointM[2],
        lifecycle: "active",
      });
    }
  }

  if (ctx.db.constructionFlightBinding) markShipFlightDirty(ctx, crate.shipId);
  ctx.db.tractorBeamLink.characterId.delete(actor.id);
  writeReceipt(ctx, receipt.key, actor.id, requestJson, nextRevision);
}

/** Immediate release helper for death / disconnect hooks. Idempotent and safe in minimal fixtures. */
export function releaseTractorBeamForCharacter(
  ctx: Pick<Context, "db">,
  characterId: string,
) {
  if (!ctx.db.tractorBeamLink?.characterId.find(characterId)) return;
  ctx.db.tractorBeamLink.characterId.delete(characterId);
}

/** Immediate release helper for owner disconnect hooks. */
export function releaseTractorBeamForOwner(
  ctx: Pick<Context, "db">,
  owner: Identity,
) {
  if (!ctx.db.tractorBeamLink?.by_owner) return;
  const ids: string[] = [];
  for (const row of ctx.db.tractorBeamLink.by_owner.filter(owner))
    ids.push(row.characterId);
  for (const id of ids) ctx.db.tractorBeamLink.characterId.delete(id);
}

/**
 * Scheduled tick step: auto-releases tractor beam links when the actor disconnects,
 * dies, loses auth, seats/traverses, moves out of range, or the target disappears.
 */
export function stepTractorBeams(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const toRelease: string[] = [];
  let scanned = 0;

  for (const link of ctx.db.tractorBeamLink.iter()) {
    if (++scanned > MAX_TICK_LINKS) break;
    if (!link.active) {
      toRelease.push(link.characterId);
      continue;
    }
    const actor = ctx.db.character.id.find(link.characterId);
    if (
      !actor?.connected ||
      isCharacterDead(ctx, actor.id) ||
      !isActorFreeToOperate(ctx, actor)
    ) {
      toRelease.push(link.characterId);
      continue;
    }
    if (ctx.db.authSession && !canConsume(ctx, link.owner)) {
      toRelease.push(link.characterId);
      continue;
    }
    const pose = resolveActorPose(ctx, actor);
    if (
      link.shipId
        ? pose.mode !== "aboard" ||
          pose.shipId !== link.shipId ||
          (pose.deckId && link.deckId && pose.deckId !== link.deckId)
        : pose.mode !== "eva" || pose.systemId !== link.systemId
    ) {
      toRelease.push(link.characterId);
      continue;
    }
    if (!isTractorTargetKind(link.targetKind)) {
      toRelease.push(link.characterId);
      continue;
    }
    const target = resolveTractorTarget(
      { sender: link.owner, db: ctx.db },
      actor,
      pose,
      link.targetKind,
      link.targetId,
      now,
      false,
    );
    if (!target) {
      toRelease.push(link.characterId);
      continue;
    }
    const targetRange = evaluateTractorEngage(
      pose.pos,
      target.pos,
      target.massKg,
    );
    const holdRange = evaluateTractorEngage(
      pose.pos,
      { x: link.holdX, y: link.holdY, z: link.holdZ },
      0,
    );
    if (!targetRange.ok || !holdRange.ok) {
      toRelease.push(link.characterId);
    }
  }

  for (const characterId of toRelease)
    ctx.db.tractorBeamLink.characterId.delete(characterId);
}

/** Public filtered view: active personal tractor beam link owned by the requesting actor. */
export function ownTractorBeamLinks(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const actor = [...ctx.db.character.by_owner.filter(ctx.sender)][0];
  if (!actor?.connected) return [];
  const link = ctx.db.tractorBeamLink.characterId.find(actor.id);
  if (!link?.active || !link.owner.isEqual(ctx.sender)) return [];
  return [projectLink(link)];
}

/**
 * Public filtered view: active tractor beam links visible to the observer
 * (same ship/deck interior or same system within spatial discovery range).
 * Redacts `owner` identities.
 */
export function visibleTractorBeamLinks(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const actor = [...ctx.db.character.by_owner.filter(ctx.sender)][0];
  if (!actor?.connected) return [];

  const found = new Map<string, ReturnType<typeof projectLink>>();
  const own = ctx.db.tractorBeamLink.characterId.find(actor.id);
  if (own?.active && own.owner.isEqual(ctx.sender))
    found.set(own.characterId, projectLink(own));

  const eva = ctx.db.evaBody?.characterId.find(actor.id);
  if (!eva && actor.shipId) {
    const loc = ctx.db.constructionLocation?.characterId.find(actor.id);
    let scanned = 0;
    for (const link of ctx.db.tractorBeamLink.by_ship.filter(actor.shipId)) {
      if (++scanned > MAX_VISIBLE_SCAN) break;
      if (!link.active) continue;
      if (loc?.deckId && link.deckId && link.deckId !== loc.deckId) continue;
      found.set(link.characterId, projectLink(link));
    }
  }

  const origin = ctx.db.worldAdmission ? spaceObserver(ctx) : undefined;
  if (origin) {
    let scanned = 0;
    for (const link of ctx.db.tractorBeamLink.by_system.filter(
      origin.admitted.systemId,
    )) {
      if (++scanned > MAX_VISIBLE_SCAN) break;
      if (!link.active || link.shipId !== "") continue;
      try {
        if (
          withinSpaceDiscovery(origin.point, { x: link.holdX, y: link.holdY })
        )
          found.set(link.characterId, projectLink(link));
      } catch {
        continue;
      }
    }
  }

  return [...found.values()].sort((a, b) =>
    a.characterId < b.characterId ? -1 : a.characterId > b.characterId ? 1 : 0,
  );
}
