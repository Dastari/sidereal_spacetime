import { crateBindings } from "./item-binding";
import { isBackdrop } from "@sidereal/content/shared-system";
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
import { activeCharacterFor } from "./active-character";
import {
  TRACTOR_BEAM_LIMITS,
  evaluateTractorEngage,
  isTractorTargetKind,
  snapPositionToHalfMeterGrid,
  stepTractorPull,
  type TractorTargetKind,
  type TractorVec3Exact,
} from "@sidereal/sim/tractor-beam";
import {
  CARGO_STANDING_OFFSET_M,
  cargoContainerSpec,
  cargoFootprintForRotation,
  findStackedCargoAbove,
  findStackedCargoBelow,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
  validateCargoGridPlacement,
} from "@sidereal/sim/cargo-containers";
import {
  canOccupyDeck,
  deckLineOfSight,
  sweepDeckCircle,
  withoutPenetratedObstacles,
  type DeckCollisionFrame,
} from "@sidereal/sim/construction-collision";
import { conditionOf } from "@sidereal/sim/combat-damage";
import { readGroundPlacement } from "@sidereal/sim/ground-placement";
import { spatialCell, withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import { canConsume, canReadGame } from "./auth";
import {
  CRATE_IN_BEAM,
  crateInStationBeam,
  placeKeptForBeam,
} from "./cargo-in-beam";
import {
  canAccessShipCargo,
  deckCargoGridBounds,
  deckClearHeightM,
  resolveShipLocalCargoPlacement,
} from "./cargo-containers";
import {
  constructionCollision,
  constructionProtectedOpenings,
} from "./construction-doors";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { hullBetween } from "./eva";
import { itemDefinitions } from "./item-definitions";
import { resolveInteriorVisibility } from "./interior-visibility";
import { spaceObserver } from "./shared-world-views";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { stationPlace, stationPlaceOf, stationSight } from "./station-visit";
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
const MAX_CONTAINER_MASS_ITEMS = 4096;
const MAX_CONTAINER_MASS_CONTAINERS = 256;
const MAX_CONTAINER_MASS_DEPTH = 6;
const MAX_SPACE_OBSTACLE_SCAN = 256;
const TRACTOR_CRATE_RADIUS_M = 0.35;
const TRACTOR_SALVAGE_RADIUS_M = 0.3;
const TRACTOR_GROUND_ITEM_RADIUS_M = 0.2;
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
  const actor = activeCharacterFor(ctx.db, ctx.sender);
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
  const motion = actor.shipId ? shipMotionOf(ctx.db, actor.shipId) : undefined;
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
    ctx.db.crewCarry?.characterId.find(actor.id) ||
    ctx.db.couchSeat?.characterId.find(actor.id) ||
    ctx.db.constructionPilotSeat?.characterId.find(actor.id) ||
    ctx.db.station?.shipId.find(actor.shipId)?.occupantId === actor.id
  )
    return false;
  return true;
}

type MassCalculationResult =
  | { readonly ok: true; readonly massKg: number }
  | { readonly ok: false; readonly reason: string };

export function containerContentsMassKg(
  ctx: Pick<ReadContext, "db">,
  rootContainerId: string,
  initialDepth = 0,
): MassCalculationResult {
  if (!rootContainerId) return { ok: true, massKg: 0 };
  if (!ctx.db.inventoryItem?.by_container)
    return { ok: false, reason: "Container inventory index unavailable" };

  const defs = ctx.db.contentDefinition ? itemDefinitions(ctx) : undefined;
  const visitedContainers = new Set<string>();
  const queue: { containerId: string; depth: number }[] = [
    { containerId: rootContainerId, depth: initialDepth },
  ];
  let total = 0;
  let scannedItems = 0;

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth > MAX_CONTAINER_MASS_DEPTH)
      return {
        ok: false,
        reason: "Target container nesting depth limit exceeded",
      };
    if (visitedContainers.has(current.containerId))
      return { ok: false, reason: "Target container nesting cycle detected" };
    visitedContainers.add(current.containerId);
    if (visitedContainers.size > MAX_CONTAINER_MASS_CONTAINERS)
      return {
        ok: false,
        reason: "Target nested container count limit exceeded",
      };

    const container = ctx.db.inventoryContainer?.id.find(current.containerId);
    if (!container) {
      if (current.containerId === rootContainerId)
        return { ok: true, massKg: 0 };
      continue;
    }
    if (container.kind === "liquid") {
      const liquidMass =
        container.amountLitres *
        (LIQUID_DENSITY_KG_PER_LITRE[container.liquidType] ?? 0);
      if (!Number.isFinite(liquidMass) || liquidMass < 0)
        return { ok: false, reason: "Target liquid container mass is invalid" };
      total += liquidMass;
      continue;
    }

    for (const item of ctx.db.inventoryItem.by_container.filter(
      current.containerId,
    )) {
      if (++scannedItems > MAX_CONTAINER_MASS_ITEMS)
        return {
          ok: false,
          reason: "Target container item scan limit exceeded",
        };
      if (item.equipmentSlot) continue;
      const def = defs?.find(item);
      const itemMass = (def?.massKg ?? 1) * (item.quantity ?? 1);
      if (!Number.isFinite(itemMass) || itemMass < 0)
        return { ok: false, reason: "Target item mass is invalid" };
      total += itemMass;

      if (ctx.db.inventoryContainer?.by_parent_item) {
        for (const child of ctx.db.inventoryContainer.by_parent_item.filter(
          item.id,
        )) {
          if (
            child.id === current.containerId ||
            visitedContainers.has(child.id)
          )
            return {
              ok: false,
              reason: "Target container nesting cycle detected",
            };
          queue.push({ containerId: child.id, depth: current.depth + 1 });
        }
      }
    }
  }

  if (!Number.isFinite(total) || total < 0)
    return { ok: false, reason: "Target container mass is invalid" };
  return { ok: true, massKg: total };
}

export function itemNestedContentsMassKg(
  ctx: Pick<ReadContext, "db">,
  itemId: string,
): MassCalculationResult {
  if (!ctx.db.inventoryContainer?.by_parent_item)
    return { ok: true, massKg: 0 };
  let total = 0;
  let children = 0;
  for (const child of ctx.db.inventoryContainer.by_parent_item.filter(itemId)) {
    if (++children > MAX_CONTAINER_MASS_CONTAINERS)
      return {
        ok: false,
        reason: "Target nested container count limit exceeded",
      };
    const nested = containerContentsMassKg(ctx, child.id, 1);
    if (!nested.ok) return nested;
    total += nested.massKg;
  }
  if (!Number.isFinite(total) || total < 0)
    return { ok: false, reason: "Target nested mass is invalid" };
  return { ok: true, massKg: total };
}

interface ResolvedTractorTarget {
  readonly kind: TractorTargetKind;
  readonly id: string;
  readonly containerId: string;
  readonly systemId: string;
  readonly shipId: string;
  readonly deckId: string;
  readonly pos: TractorVec3Exact;
  readonly massKg: number;
}

type ResolveTargetResult =
  | { readonly status: "ok"; readonly target: ResolvedTractorTarget }
  | { readonly status: "missing" }
  | { readonly status: "invalid"; readonly reason: string };

function resolveTractorTarget(
  ctx: ReadContext,
  actor: CharacterRow,
  pose: ActorPose,
  targetKind: TractorTargetKind,
  targetId: string,
  nowMicros: bigint,
  checkAcl: boolean,
): ResolveTargetResult {
  if (!targetId) return { status: "missing" };

  if (targetKind === "cargo_crate") {
    if (pose.mode !== "aboard" || !pose.shipId) return { status: "missing" };
    const crate = ctx.db.shipCargoContainer?.id.find(targetId);
    if (!crate || crate.shipId !== pose.shipId) return { status: "missing" };
    if (crateInStationBeam(ctx.db, crate.id)) return { status: "missing" };
    if (pose.deckId && crate.deckId && crate.deckId !== pose.deckId)
      return { status: "missing" };
    if (checkAcl && !canAccessShipCargo(ctx, crate.shipId, actor, nowMicros))
      fail("Ship cargo access denied");
    const spec = cargoContainerSpec(crate.sizeClass);
    if (!spec) return { status: "missing" };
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
    const contents = containerContentsMassKg(ctx, crate.id);
    if (!contents.ok) return { status: "invalid", reason: contents.reason };
    const massKg = spec.tareMassKg + contents.massKg;
    return {
      status: "ok",
      target: {
        kind: "cargo_crate",
        id: crate.id,
        containerId: crate.id,
        systemId: pose.systemId,
        shipId: crate.shipId,
        deckId: crate.deckId,
        pos: { x, y, z: deck?.elevation ?? pose.pos.z },
        massKg,
      },
    };
  }

  if (targetKind === "ground_item") {
    if (pose.mode !== "aboard" || !pose.shipId) return { status: "missing" };
    const item = ctx.db.inventoryItem?.id.find(targetId);
    if (!item || item.equipmentSlot) return { status: "missing" };
    const container = ctx.db.inventoryContainer?.id.find(item.containerId);
    if (!container || container.carried || container.shipId !== pose.shipId)
      return { status: "missing" };
    const binding = ctx.db.storageBinding?.containerId.find(container.id);
    if (
      !binding ||
      !binding.placementId.startsWith("ground:") ||
      crateInStationBeam(ctx.db, binding.containerId)
    )
      return { status: "missing" };
    const placement = readGroundPlacement(binding.placementId);
    if (
      placement &&
      placement.version === 2 &&
      pose.deckId &&
      placement.deckId !== pose.deckId
    )
      return { status: "missing" };
    if (
      checkAcl &&
      item.characterId !== actor.id &&
      !canAccessShipCargo(ctx, container.shipId, actor, nowMicros)
    )
      fail("Ground item access denied");
    const defs = ctx.db.contentDefinition ? itemDefinitions(ctx) : undefined;
    const def = defs?.find(item);
    const baseMass = (def?.massKg ?? 1) * (item.quantity ?? 1);
    const nested = itemNestedContentsMassKg(ctx, item.id);
    if (!nested.ok) return { status: "invalid", reason: nested.reason };
    const massKg = baseMass + nested.massKg;
    return {
      status: "ok",
      target: {
        kind: "ground_item",
        id: item.id,
        containerId: container.id,
        systemId: pose.systemId,
        shipId: container.shipId,
        deckId:
          placement && placement.version === 2 ? placement.deckId : pose.deckId,
        pos: { x: container.localX, y: container.localY, z: pose.pos.z },
        massKg,
      },
    };
  }

  // targetKind === "salvage_container"
  const salvage = ctx.db.salvageContainer?.id.find(targetId);
  if (!salvage || salvage.expiresMicros <= nowMicros)
    return { status: "missing" };
  if (salvage.shipId) {
    if (pose.mode !== "aboard" || pose.shipId !== salvage.shipId)
      return { status: "missing" };
    // Scheduled steps pass the holder's identity as sender too. Recheck
    // every step so a revoked guest cannot steer ship freight.
    if (
      salvage.id.startsWith("floor:") &&
      (!canAccessShipCargo(ctx, salvage.shipId, actor, nowMicros) ||
        ctx.db.salvageIntake?.salvageId.find(salvage.id))
    )
      return { status: "missing" };
    if (pose.deckId && salvage.deckId && pose.deckId !== salvage.deckId)
      return { status: "missing" };
  } else {
    if (pose.mode !== "eva" || pose.systemId !== salvage.systemId)
      return { status: "missing" };
  }
  const freight =
    salvage.id.startsWith("load:") &&
    ctx.db.shipCargoContainer.id.find(salvage.containerId);
  if (
    freight &&
    crateBindings(ctx, salvage.containerId).some(
      (b) => b.characterId !== actor.id,
    )
  )
    return { status: "invalid", reason: "Only the owner can catch this crate" };
  const tare = salvage.id.startsWith("load:")
    ? freight
      ? cargoContainerSpec(freight.sizeClass)!.tareMassKg
      : 0
    : salvage.kind === "ship_wreck"
      ? WRECK_TARE_MASS_KG
      : CORPSE_TARE_MASS_KG;
  const contents = containerContentsMassKg(ctx, salvage.containerId);
  if (!contents.ok) return { status: "invalid", reason: contents.reason };
  const massKg = tare + contents.massKg;
  return {
    status: "ok",
    target: {
      kind: "salvage_container",
      id: salvage.id,
      containerId: salvage.containerId,
      systemId: salvage.systemId || pose.systemId,
      shipId: salvage.shipId,
      deckId: salvage.deckId,
      pos: { x: salvage.x, y: salvage.y, z: pose.pos.z },
      massKg,
    },
  };
}

function clearTractorMotion(ctx: Pick<Context, "db">, characterId: string) {
  if (ctx.db.tractorBeamMotion?.characterId.find(characterId))
    ctx.db.tractorBeamMotion.characterId.delete(characterId);
}

function writeTractorMotion(
  ctx: Pick<Context, "db">,
  characterId: string,
  vel: TractorVec3Exact,
  lastStepMicros: bigint,
) {
  if (!ctx.db.tractorBeamMotion?.characterId) return;
  const row = {
    characterId,
    vx: vel.x,
    vy: vel.y,
    vz: vel.z,
    lastStepMicros,
  };
  if (ctx.db.tractorBeamMotion.characterId.find(characterId))
    ctx.db.tractorBeamMotion.characterId.update(row);
  else ctx.db.tractorBeamMotion.insert(row);
}

function actorSuitRow(ctx: Pick<ReadContext, "db">, characterId: string) {
  return ctx.db.evaSuit?.characterId.find(characterId);
}

function hasSuitPower(suit: ReturnType<typeof actorSuitRow>): boolean {
  if (!suit) return true;
  return Number.isFinite(suit.powerJ) && suit.powerJ > 0;
}

/** The deck as a beam sees it: without the crates that beams hold. */
export function deckCollisionWithoutCrates(
  ctx: Pick<ReadContext, "db">,
  shipId: string,
  deckId: string,
  crateIds: readonly string[],
): DeckCollisionFrame | undefined {
  if (!shipId || !deckId) return undefined;
  const instance = ctx.db.constructionInstance?.id.find(shipId);
  const deck = ctx.db.constructionDeck?.id.find(deckId);
  if (!instance || !deck) return undefined;
  const raw = constructionCollision(ctx, instance, deckId);
  if (!crateIds.length) return raw;
  const held = new Set(crateIds.map((id) => `ship-cargo:${id}`));
  return {
    ...raw,
    obstacles: raw.obstacles.filter((o) => !held.has(o.id)),
    segments: raw.segments.filter(
      (s) => ![...held].some((id) => s.id.startsWith(`${id}:`)),
    ),
  };
}

/** The deck around a target: without the crate itself and those it stands on, which are below it. */
function deckAroundTarget(
  ctx: Pick<ReadContext, "db">,
  target: ResolvedTractorTarget,
  pose: ActorPose,
): DeckCollisionFrame | undefined {
  const crates =
    target.kind === "cargo_crate"
      ? [target.id, ...findStackedCargoBelow(target.id, cratesOf(ctx, target))]
      : [];
  return deckCollisionWithoutCrates(
    ctx,
    target.shipId,
    target.deckId || pose.deckId,
    crates,
  );
}
const cratesOf = (
  ctx: Pick<ReadContext, "db">,
  { shipId }: ResolvedTractorTarget,
) => [...(ctx.db.shipCargoContainer?.by_ship.filter(shipId) ?? [])];

function targetCollisionRadiusM(target: ResolvedTractorTarget): number {
  if (target.kind === "cargo_crate") return TRACTOR_CRATE_RADIUS_M;
  if (target.kind === "salvage_container") return TRACTOR_SALVAGE_RADIUS_M;
  return TRACTOR_GROUND_ITEM_RADIUS_M;
}

function hasDeckLosToTarget(
  frame: DeckCollisionFrame | undefined,
  pose: ActorPose,
  targetPos: TractorVec3Exact,
): boolean {
  if (!frame) return true;
  return deckLineOfSight(
    frame,
    {
      shipId: frame.shipId,
      deckId: frame.deckId,
      position: [pose.pos.x, pose.pos.y],
    },
    {
      shipId: frame.shipId,
      deckId: frame.deckId,
      position: [targetPos.x, targetPos.y],
    },
  );
}

function cargoCrateCollidesOtherCrate(
  ctx: Pick<ReadContext, "db">,
  target: ResolvedTractorTarget,
  nextX: number,
  nextY: number,
): boolean {
  if (target.kind !== "cargo_crate" || !ctx.db.shipCargoContainer?.by_ship)
    return false;
  const crate = ctx.db.shipCargoContainer.id.find(target.id);
  const spec = crate ? cargoContainerSpec(crate.sizeClass) : undefined;
  const rotated =
    crate && spec
      ? cargoFootprintForRotation(spec, crate.quarterTurns)
      : undefined;
  const hw = (rotated?.width ?? 1) * 0.5;
  const hh = (rotated?.height ?? 1) * 0.5;
  const binding = ctx.db.constructionInstance
    ? shipPrefabBinding(ctx.db, target.shipId)
    : null;
  const prefabOriginM = binding ? prefabOrigin(binding.doc) : undefined;

  for (const other of ctx.db.shipCargoContainer.by_ship.filter(target.shipId)) {
    if (other.id === target.id) continue;
    if (target.deckId && other.deckId && other.deckId !== target.deckId)
      continue;
    const oSpec = cargoContainerSpec(other.sizeClass);
    const oRot = oSpec && cargoFootprintForRotation(oSpec, other.quarterTurns);
    const ohw = (oRot?.width ?? 1) * 0.5;
    const ohh = (oRot?.height ?? 1) * 0.5;
    const oBacking = ctx.db.inventoryContainer?.id.find(other.id);
    let ox = oBacking?.localX;
    let oy = oBacking?.localY;
    if (ox === undefined || oy === undefined) {
      const projected = projectCargoFootprintToShipLocal({
        x: other.x,
        y: other.y,
        width: oRot?.width ?? 1,
        height: oRot?.height ?? 1,
        quarterTurns: other.quarterTurns,
        prefabOriginM,
      });
      ox = projected.centreM[0];
      oy = projected.centreM[1];
    }
    if (
      Math.abs(nextX - ox) < hw + ohw - 1e-6 &&
      Math.abs(nextY - oy) < hh + ohh - 1e-6
    )
      return true;
  }
  return false;
}

function hitsSpaceBody(
  ctx: Pick<ReadContext, "db">,
  systemId: string,
  x: number,
  y: number,
): boolean {
  if (!systemId || !ctx.db.bodyWorldMotion?.by_system || !ctx.db.systemBody)
    return false;
  let scanned = 0;
  for (const bm of ctx.db.bodyWorldMotion.by_system.filter(systemId)) {
    if (++scanned > MAX_SPACE_OBSTACLE_SCAN) break;
    const body = ctx.db.systemBody.id.find(bm.bodyId);
    if (body && isBackdrop(body.kind)) continue;
    const radius = body?.radius ?? 0;
    if (!(radius > 0)) continue;
    if (Math.hypot(x - bm.x, y - bm.y) < radius + 1) return true;
  }
  return false;
}

function commitTargetPosition(
  ctx: Context,
  target: ResolvedTractorTarget,
  nextPos: TractorVec3Exact,
): boolean {
  const moved =
    Math.hypot(nextPos.x - target.pos.x, nextPos.y - target.pos.y) > 1e-9;
  if (!moved) return true;

  if (target.kind === "cargo_crate") {
    const backing = ctx.db.inventoryContainer?.id.find(target.containerId);
    if (!backing) return false;
    ctx.db.inventoryContainer.id.update({
      ...backing,
      localX: nextPos.x,
      localY: nextPos.y,
    });
    const scope = ctx.db.inventoryContainerScope?.containerId.find(
      target.containerId,
    );
    if (scope) {
      ctx.db.inventoryContainerScope.containerId.update({
        ...scope,
        accessX: nextPos.x,
        accessY: nextPos.y,
        revision: scope.revision + 1n,
      });
    }
    if (ctx.db.constructionFlightBinding)
      markShipFlightDirty(ctx, target.shipId);
    return true;
  }

  if (target.kind === "ground_item") {
    const container = ctx.db.inventoryContainer?.id.find(target.containerId);
    if (!container) return false;
    ctx.db.inventoryContainer.id.update({
      ...container,
      localX: nextPos.x,
      localY: nextPos.y,
    });
    return true;
  }

  // salvage_container
  const salvage = ctx.db.salvageContainer?.id.find(target.id);
  if (!salvage) return false;
  let cellX = salvage.cellX;
  let cellY = salvage.cellY;
  if (!salvage.shipId) {
    try {
      const cell = spatialCell({ x: nextPos.x, y: nextPos.y });
      cellX = BigInt(cell.cellX);
      cellY = BigInt(cell.cellY);
    } catch {
      return false;
    }
  }
  // The revision counts what is inside. Were it to follow the pull, nobody could
  // take anything out of a pile that a beam holds.
  ctx.db.salvageContainer.id.update({
    ...salvage,
    x: nextPos.x,
    y: nextPos.y,
    cellX,
    cellY,
  });
  const backing = ctx.db.inventoryContainer?.id.find(salvage.containerId);
  if (backing) {
    ctx.db.inventoryContainer.id.update({
      ...backing,
      localX: nextPos.x,
      localY: nextPos.y,
    });
  }
  return true;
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
  if (
    args.targetKind === "salvage_container" &&
    (ctx.db.shipSalvageBeam?.salvageId.find(args.targetId) ||
      ctx.db.shipSalvageDrone?.salvageId.find(args.targetId))
  )
    fail("Target is already being collected");

  if (!hasSuitPower(actorSuitRow(ctx, actor.id)))
    fail("Insufficient power to engage tractor beam");

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const pose = resolveActorPose(ctx, actor);
  const resolved = resolveTractorTarget(
    ctx,
    actor,
    pose,
    args.targetKind,
    args.targetId,
    now,
    true,
  );
  if (resolved.status === "missing")
    fail("Tractor beam target not found or unavailable");
  if (resolved.status === "invalid") fail(resolved.reason);
  const target = resolved.target;

  if (pose.mode === "aboard") {
    if (
      target.kind === "cargo_crate" &&
      findStackedCargoAbove(target.id, cratesOf(ctx, target)).length
    )
      fail("Take the cargo on top of this container first");
    const frame = deckAroundTarget(ctx, target, pose);
    if (!hasDeckLosToTarget(frame, pose, target.pos))
      fail("No clear line of sight to tractor beam target");
  } else if (hullBetween(ctx, pose.systemId, pose.pos, target.pos))
    fail("A hull is in the way");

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
  writeTractorMotion(ctx, actor.id, { x: 0, y: 0, z: 0 }, now);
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
  if (!isTractorTargetKind(link.targetKind))
    fail("Held tractor beam target is no longer available");
  const resolved = resolveTractorTarget(
    ctx,
    actor,
    pose,
    link.targetKind,
    link.targetId,
    now,
    false,
  );
  if (resolved.status === "missing")
    fail("Held tractor beam target is no longer available");
  if (resolved.status === "invalid") fail(resolved.reason);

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
  clearTractorMotion(ctx, actor.id);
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

  // The same rules as moving a crate by hand: on the floor, or level on other crates.
  const existingOnShip = [
    ...ctx.db.shipCargoContainer.by_ship.filter(crate.shipId),
  ];
  const placed = validateCargoGridPlacement({
    containerId: crate.id,
    deckId: crate.deckId,
    sizeClass: crate.sizeClass,
    x: snapped.x,
    y: snapped.y,
    quarterTurns: snapped.rotationQuarterTurns,
    bounds: deckCargoGridBounds(ctx, crate.shipId, crate.deckId),
    existing: existingOnShip,
    deckClearHeightM: deckClearHeightM(ctx, crate.deckId),
  });
  if (!placed.ok) fail(placed.message);
  const { spec, footprint, baseZM } = placed;
  if (placeKeptForBeam(ctx.db, crate.shipId, crate.deckId, footprint))
    fail(CRATE_IN_BEAM);

  const { centreM, accessPointM, instanceRevision } =
    resolveShipLocalCargoPlacement(ctx, {
      containerId: crate.id,
      shipId: crate.shipId,
      deckId: crate.deckId,
      x: footprint.x,
      y: footprint.y,
      width: footprint.width,
      height: footprint.height,
      baseZM,
      heightM: spec.heightM,
      quarterTurns: snapped.rotationQuarterTurns,
      existingOnDeck: existingOnShip.filter(
        ({ deckId }) => deckId === crate.deckId,
      ),
    });
  const rangeCheck = evaluateTractorEngage(
    pose.pos,
    { x: centreM[0], y: centreM[1], z: pose.pos.z },
    0,
  );
  if (!rangeCheck.ok)
    fail(
      `Snapped cargo destination exceeds tractor beam range (${TRACTOR_BEAM_LIMITS.maxRangeM} m)`,
    );

  const nextRevision = crate.revision + 1n;
  ctx.db.shipCargoContainer.id.update({
    ...crate,
    x: footprint.x,
    y: footprint.y,
    baseZM,
    quarterTurns: snapped.rotationQuarterTurns,
    revision: nextRevision,
    updatedMicros: now,
  });

  const backing = ctx.db.inventoryContainer?.id.find(crate.id);
  if (backing)
    ctx.db.inventoryContainer.id.update({
      ...backing,
      localX: centreM[0],
      localY: centreM[1],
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
  clearTractorMotion(ctx, actor.id);
  writeReceipt(ctx, receipt.key, actor.id, requestJson, nextRevision);
}

/** Immediate release helper for death / disconnect hooks. Idempotent and safe in minimal fixtures. */
export function releaseTractorBeamForCharacter(
  ctx: Pick<Context, "db">,
  characterId: string,
) {
  if (ctx.db.tractorBeamLink?.characterId.find(characterId))
    ctx.db.tractorBeamLink.characterId.delete(characterId);
  clearTractorMotion(ctx, characterId);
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
  for (const id of ids) {
    ctx.db.tractorBeamLink.characterId.delete(id);
    clearTractorMotion(ctx, id);
  }
}

/**
 * Scheduled tick step: validates active tractor links, drains suit power when present,
 * advances deterministic spring-damped pull motion (`stepTractorPull`) with authoritative
 * collision/obstacle/bounds/LOS resolution, and auto-releases invalid or blocked links.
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
    const suit = actorSuitRow(ctx, actor.id);
    if (!hasSuitPower(suit)) {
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
    const resolved = resolveTractorTarget(
      { sender: link.owner, db: ctx.db },
      actor,
      pose,
      link.targetKind,
      link.targetId,
      now,
      false,
    );
    if (resolved.status !== "ok") {
      toRelease.push(link.characterId);
      continue;
    }
    const target = resolved.target;
    const holdPos: TractorVec3Exact = {
      x: link.holdX,
      y: link.holdY,
      z: pose.mode === "eva" ? 0 : link.holdZ,
    };
    const targetRange = evaluateTractorEngage(
      pose.pos,
      target.pos,
      target.massKg,
    );
    const holdRange = evaluateTractorEngage(pose.pos, holdPos, 0);
    if (!targetRange.ok || !holdRange.ok) {
      toRelease.push(link.characterId);
      continue;
    }

    const deckFrame =
      pose.mode === "aboard" ? deckAroundTarget(ctx, target, pose) : undefined;
    if (deckFrame && !hasDeckLosToTarget(deckFrame, pose, target.pos)) {
      toRelease.push(link.characterId);
      continue;
    }

    const motion = ctx.db.tractorBeamMotion?.characterId.find(link.characterId);
    const lastMicros = motion ? motion.lastStepMicros : link.updatedMicros;
    const dtSec =
      now > lastMicros
        ? Math.min(Number(now - lastMicros) / 1e6, TRACTOR_BEAM_LIMITS.maxDtSec)
        : 0;
    if (dtSec <= 0) continue;

    if (suit) {
      const drainJ = TRACTOR_BEAM_LIMITS.energyDrainPerSec * dtSec;
      const nextPowerJ = Math.max(0, suit.powerJ - drainJ);
      ctx.db.evaSuit.characterId.update({
        ...suit,
        powerJ: nextPowerJ,
        revision: (suit.revision ?? 0n) + 1n,
      });
      if (nextPowerJ <= 0) {
        toRelease.push(link.characterId);
        continue;
      }
    }

    const currentVel: TractorVec3Exact = motion
      ? { x: motion.vx, y: motion.vy, z: motion.vz }
      : { x: 0, y: 0, z: 0 };
    const massFactor =
      1 /
      (1 + Math.max(0, target.massKg) / TRACTOR_BEAM_LIMITS.maxTargetMassKg);
    const effectiveDt = dtSec * massFactor;

    let pulled: ReturnType<typeof stepTractorPull>;
    try {
      pulled = stepTractorPull(target.pos, currentVel, holdPos, effectiveDt);
    } catch {
      toRelease.push(link.characterId);
      continue;
    }

    let nextPos: TractorVec3Exact = {
      x: pulled.pos.x,
      y: pulled.pos.y,
      z: pose.mode === "eva" ? 0 : pulled.pos.z,
    };
    let nextVel: TractorVec3Exact = {
      x: pulled.vel.x,
      y: pulled.vel.y,
      z: pose.mode === "eva" ? 0 : pulled.vel.z,
    };

    const desiredDx = nextPos.x - target.pos.x;
    const desiredDy = nextPos.y - target.pos.y;
    const desiredStepM = Math.hypot(desiredDx, desiredDy);

    if (pose.mode === "aboard") {
      if (deckFrame && desiredStepM > 1e-9) {
        const radiusM = targetCollisionRadiusM(target);
        const startLoc = {
          shipId: deckFrame.shipId,
          deckId: deckFrame.deckId,
          position: [target.pos.x, target.pos.y] as [number, number],
        };
        const sweepFrame = withoutPenetratedObstacles(
          deckFrame,
          startLoc.position,
          radiusM,
        );
        if (!canOccupyDeck(sweepFrame, startLoc, radiusM)) {
          writeTractorMotion(ctx, link.characterId, { x: 0, y: 0, z: 0 }, now);
          toRelease.push(link.characterId);
          continue;
        }
        const swept = sweepDeckCircle(
          sweepFrame,
          startLoc,
          [desiredDx, desiredDy],
          radiusM,
        );
        const actualDx = swept.position[0] - target.pos.x;
        const actualDy = swept.position[1] - target.pos.y;
        const actualStepM = Math.hypot(actualDx, actualDy);
        nextPos = { x: swept.position[0], y: swept.position[1], z: nextPos.z };
        if (
          swept.exhausted ||
          (swept.contacts.length > 0 && actualStepM < 1e-4)
        ) {
          commitTargetPosition(ctx, target, nextPos);
          writeTractorMotion(ctx, link.characterId, { x: 0, y: 0, z: 0 }, now);
          toRelease.push(link.characterId);
          continue;
        }
        if (swept.contacts.length > 0) {
          nextVel = {
            x: actualDx / effectiveDt,
            y: actualDy / effectiveDt,
            z: nextVel.z,
          };
        }
        if (!hasDeckLosToTarget(deckFrame, pose, nextPos)) {
          toRelease.push(link.characterId);
          continue;
        }
      } else if (
        !deckFrame &&
        target.kind === "cargo_crate" &&
        desiredStepM > 1e-9
      ) {
        const bounds = deckCargoGridBounds(ctx, target.shipId, target.deckId);
        const outOfBounds =
          nextPos.x < bounds.minX ||
          nextPos.y < bounds.minY ||
          nextPos.x > bounds.maxX ||
          nextPos.y > bounds.maxY;
        if (
          outOfBounds ||
          cargoCrateCollidesOtherCrate(ctx, target, nextPos.x, nextPos.y)
        ) {
          writeTractorMotion(ctx, link.characterId, { x: 0, y: 0, z: 0 }, now);
          toRelease.push(link.characterId);
          continue;
        }
      }
    } else if (desiredStepM > 1e-9) {
      let inSystemBounds = true;
      try {
        spatialCell({ x: nextPos.x, y: nextPos.y });
      } catch {
        inSystemBounds = false;
      }
      if (
        !inSystemBounds ||
        hitsSpaceBody(ctx, target.systemId, nextPos.x, nextPos.y)
      ) {
        writeTractorMotion(ctx, link.characterId, { x: 0, y: 0, z: 0 }, now);
        toRelease.push(link.characterId);
        continue;
      }
    }

    const postRange = evaluateTractorEngage(pose.pos, nextPos, target.massKg);
    if (!postRange.ok) {
      toRelease.push(link.characterId);
      continue;
    }

    if (!commitTargetPosition(ctx, target, nextPos)) {
      toRelease.push(link.characterId);
      continue;
    }
    writeTractorMotion(ctx, link.characterId, nextVel, now);
  }

  for (const characterId of toRelease) {
    ctx.db.tractorBeamLink.characterId.delete(characterId);
    clearTractorMotion(ctx, characterId);
  }
}

/** Public filtered view: active personal tractor beam link owned by the requesting actor. */
export function ownTractorBeamLinks(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const actor = activeCharacterFor(ctx.db, ctx.sender);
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
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return [];

  const found = new Map<string, ReturnType<typeof projectLink>>();
  const own = ctx.db.tractorBeamLink.characterId.find(actor.id);
  if (own?.active && own.owner.isEqual(ctx.sender))
    found.set(own.characterId, projectLink(own));

  const eva = ctx.db.evaBody?.characterId.find(actor.id);
  if (!eva && actor.shipId) {
    const loc = ctx.db.constructionLocation?.characterId.find(actor.id);
    const instance = ctx.db.constructionInstance?.id.find(actor.shipId);
    const deck =
      loc && ctx.db.constructionDeck?.id
        ? ctx.db.constructionDeck.id.find(loc.deckId)
        : undefined;
    // Resolved at the first link: it reads the position, which changes at every walking step.
    let visibility: ReturnType<typeof resolveInteriorVisibility> | undefined;
    const place = loc ? undefined : stationPlace(ctx, actor);
    let sight: ReturnType<typeof stationSight> | undefined;
    let scanned = 0;
    for (const link of ctx.db.tractorBeamLink.by_ship.filter(actor.shipId)) {
      if (++scanned > MAX_VISIBLE_SCAN) break;
      if (!link.active) continue;
      if (loc?.deckId && link.deckId && link.deckId !== loc.deckId) continue;
      if (instance && deck && deck.instanceId === instance.id)
        visibility ??= resolveInteriorVisibility(ctx, actor, instance, deck);
      if (visibility && link.characterId !== actor.id) {
        const holder = ctx.db.character?.id?.find(link.characterId);
        const holdVisible = visibility.isPointVisible(link.holdX, link.holdY);
        const holderVisible =
          holder != null &&
          holder.shipId === actor.shipId &&
          visibility.isPointVisible(holder.localX, holder.localY);
        if (!holdVisible && !holderVisible) continue;
      }
      if (place && link.characterId !== actor.id) {
        // On a station: who holds it or what is held is in a room in sight (#1786).
        const holder = stationPlaceOf(ctx, link.characterId);
        sight ??= stationSight(ctx, place);
        if (
          !holder ||
          (!sight.seesPerson(holder) &&
            !sight.seesThing({
              deck: holder.deck,
              x: link.holdX,
              y: link.holdY,
            }))
        )
          continue;
      }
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
        const hold = { x: link.holdX, y: link.holdY };
        if (withinSpaceDiscovery(origin.point, hold) && origin.sees(hold))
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
