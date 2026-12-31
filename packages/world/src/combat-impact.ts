import { openGaps } from "./surface-damage-tables";
import { hullHit } from "./surface-damage";
import { inSomeonesArms } from "./cargo-in-beam";
import { furnishingState } from "./ship-furnishings-tables";
/**
 * Authoritative end point of an accepted handheld shot. The server casts the beam from the
 * shooter's committed deck position along the accepted aim; nothing here trusts a client hit.
 *
 * Prefab ships use the compiled prefab structure (walls, hull shell, bow profiles, tall furniture)
 * and other prefab ships' hulls; native construction ships use their walking-collision segments.
 * Character bodies on the same ship and deck stop the beam before the structure does (friendly
 * fire is on); `combat-damage.ts` applies the damage.
 */
import type { ReducerCtx, InferSchema } from "spacetimedb/server";
import { isShipLost } from "./ship-lost";
import type world from "./index";
import { sharedShipPrefab } from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  beamGlassGroupOf,
  castBeamWithShips,
  castPrefabBeam,
  castSegmentBeam,
  prefabBeamModel,
  withStanding,
  type BeamHit,
  type BeamObject,
  type BeamShipTarget,
  type PrefabBeamModel,
} from "@sidereal/sim/prefab-beam";
import { brokenGlassIds, glassOfScreen } from "@sidereal/sim/breakable-glass";
import { machineScreens } from "@sidereal/sim/machine-screens";
import { castStationBeam } from "@sidereal/sim/station-walk";
import {
  constructionCollision,
  instancePrefabOrigin,
} from "./construction-doors";
import { cargoBeamObjects } from "@sidereal/sim/cargo-containers";
import { factoryCover } from "./factory-floor-space";
import {
  castCharacterBeam,
  handheldShieldDamageKind,
} from "@sidereal/sim/combat-damage";
import { characterTargets, damageComponent } from "./combat-damage";
import { resolveShipStrike } from "./ship-shields";
import { rotate, worldToShip } from "@sidereal/sim/eva";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { impactedMount } from "@sidereal/sim/ship-defense";
import { shipPrefabBinding, logicDoorOpen } from "./ship-logic";
import { isShipLockedInTransit } from "./transit-gate";
import { stationShotModel } from "./station-visit";
import { droneInRay } from "./drones";
import { gearInRay } from "./placed-gear";
import { cameraInShot } from "./station-sight";
import type { LifecycleCause } from "./lifecycle";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Instance = { id: string; revision: bigint; documentJson: string };

const models = new Map<string, PrefabBeamModel | null>();
function beamModelFor(
  ctx: Pick<Context, "db">,
  instance: Instance,
): PrefabBeamModel | null {
  const furnishing = furnishingState(ctx.db, instance.id);
  const key = instance.id + ":" + instance.revision + ":" + furnishing.revision;
  if (models.has(key)) return models.get(key)!;
  if (models.size >= 64) models.clear();
  let model: PrefabBeamModel | null = null;
  try {
    const binding = (
      JSON.parse(instance.documentJson) as {
        prefab?: { document?: unknown; catalog?: unknown };
      }
    ).prefab;
    if (binding && typeof binding === "object")
      model = prefabBeamModel(
        sharedShipPrefab(binding.document, String(binding.catalog)),
        prefabComponentCatalogFor(String(binding.catalog)),
        furnishing.overrides,
      );
  } catch {
    model = null;
  }
  models.set(key, model);
  return model;
}

/** Cargo crates and production lines on the shooter's deck: they stop shots as furniture does. */
function standingAboard(
  ctx: Context,
  instance: Instance,
  characterId: string,
): BeamObject[] {
  const location = ctx.db.constructionLocation.characterId.find(characterId),
    // A blast may outlast the stay of the person who threw the charge.
    deckId = location?.instanceId === instance.id ? location.deckId : undefined;
  return [
    ...cargoBeamObjects(
      [
        ...(ctx.db.shipCargoContainer?.by_ship.filter(instance.id) ?? []),
      ].filter(
        (row) =>
          (deckId === undefined || row.deckId === deckId) &&
          !inSomeonesArms(ctx.db, row.id),
      ),
      instancePrefabOrigin(instance),
    ),
    ...factoryCover(ctx, instance.id, deckId),
  ];
}

/** Other ships further than this from the shooter's ship are never tested. */
const OTHER_SHIP_REACH_M = 200;

/** A beam hit, a body (`character`, `drone`), something a player set down (`gear`), a camera on a
 * station's wall, or a space obstacle (`asteroid`). */
export type ShotHit = Omit<BeamHit, "kind"> & {
  kind:
    BeamHit["kind"] | "character" | "drone" | "gear" | "camera" | "asteroid";
};
/** No wall: a blast reaches what stands behind it. */
export const standsInTheOpen = ({ kind }: Pick<ShotHit, "kind">) =>
  kind === "none" ||
  kind === "character" ||
  kind === "drone" ||
  kind === "gear";

/** The structure hit, unless a character body on the same ship and deck is reached first. */
export function resolveShotImpact(
  ctx: Context,
  actor: { id: string; shipId: string; localX: number; localY: number },
  angle: number,
  rangeM: number,
  slope = 0,
): ShotHit {
  const structure = resolveStructureImpact(ctx, actor, angle, rangeM, slope);
  const body = castCharacterBeam(
    [actor.localX, actor.localY],
    angle,
    structure.distanceM,
    characterTargets(ctx, actor, {
      from: [actor.localX, actor.localY],
      angle,
      reachM: structure.distanceM,
    }),
    undefined,
    slope,
  );
  const drone = droneInRay(
    ctx,
    actor,
    angle,
    (body ?? structure).distanceM,
    slope,
  );
  const gear = gearInRay(
    ctx,
    actor,
    angle,
    (drone ?? body ?? structure).distanceM,
    slope,
  );
  if (gear)
    return {
      kind: "gear",
      targetId: gear.id,
      distanceM: gear.distanceM,
      point: gear.point,
    };
  if (drone)
    return {
      kind: "drone",
      targetId: drone.droneId,
      distanceM: drone.distanceM,
      point: drone.point,
    };
  const camera =
    !body && cameraInShot(ctx, actor, angle, structure.distanceM, slope);
  if (camera)
    return {
      kind: "camera",
      targetId: camera.cameraId,
      distanceM: camera.distanceM,
      point: camera.point,
    };
  return body
    ? {
        kind: "character",
        targetId: body.id,
        distanceM: body.distanceM,
        point: body.point,
      }
    : structure;
}

export function resolveStructureImpact(
  ctx: Context,
  actor: { id: string; shipId: string; localX: number; localY: number },
  angle: number,
  rangeM: number,
  slope: number,
): BeamHit {
  const origin: [number, number] = [actor.localX, actor.localY];
  const none = (): BeamHit => ({
    kind: "none",
    targetId: "",
    distanceM: rangeM,
    point: [
      origin[0] + Math.sin(angle) * rangeM,
      origin[1] + Math.cos(angle) * rangeM,
    ],
  });
  const station = stationShotModel(ctx, actor);
  if (station)
    return castStationBeam(
      station.model,
      origin,
      angle,
      rangeM,
      station.feetZ,
      station.deckElevationM,
      slope,
    );
  const instance = ctx.db.constructionInstance.id.find(actor.shipId);
  if (!instance) return none();
  const base = beamModelFor(ctx, instance);
  if (base) {
    // Use current logic state for each shot, never cache door positions in the prefab.
    const binding = base.interiorDoors?.length
      ? shipPrefabBinding(ctx.db, actor.shipId)
      : null;
    const closed = binding
      ? base.interiorDoors?.filter(
          (d) => logicDoorOpen(ctx.db, binding, d.id) === false,
        )
      : undefined;
    const standing = standingAboard(ctx, instance, actor.id);
    let model = withStanding(
      closed?.length
        ? { ...base, segments: base.segments.concat(closed) }
        : base,
      () => standing,
    );
    const deckId = ctx.db.constructionLocation.characterId.find(
      actor.id,
    )?.deckId;
    const surface = ctx.db.surfaceDamage;
    const broken =
      deckId && surface
        ? brokenGlassIds(
            surface.by_visible_frame
              ? surface.by_visible_frame.filter(
                  JSON.stringify([actor.shipId, deckId]),
                )
              : [...(surface.by_ship?.filter(actor.shipId) ?? [])].filter(
                  (r) => r.deckId === deckId,
                ),
          )
        : undefined;
    if (deckId && ctx.db.factoryLine) {
      const mScreens = machineScreens(
        ctx.db.factoryLine.by_instance.filter(actor.shipId),
        deckId,
        0,
      ).map((s) => glassOfScreen(s));
      const mGroup = beamGlassGroupOf(mScreens, true);
      if (mGroup) {
        model = {
          ...model,
          glassGroups: model.glassGroups
            ? [...model.glassGroups, mGroup]
            : [mGroup],
        };
      }
    }
    const gaps = deckId ? openGaps(ctx.db, actor.shipId, deckId) : [];
    if (gaps.length)
      model = {
        ...model,
        segments: model.segments.map((s) => {
          const gap = gaps.find((g) => g.targetId === s.id);
          return gap ? { ...s, brokenWindow: true, sillM: gap.sillM } : s;
        }),
      };
    const castOpts = broken ? { brokenGlass: broken } : undefined;
    const own = ctx.db.ship.id.find(actor.shipId);
    if (!own)
      return castPrefabBeam(
        model,
        origin,
        angle,
        rangeM,
        undefined,
        slope,
        castOpts,
      );
    const others: BeamShipTarget[] = [];
    for (const ship of ctx.db.ship.iter()) {
      if (ship.id === own.id) continue;
      if (
        Math.hypot(ship.x - own.x, ship.y - own.y) >
        rangeM + OTHER_SHIP_REACH_M
      )
        continue;
      const other = ctx.db.constructionInstance.id.find(ship.id);
      const otherModel = other && beamModelFor(ctx, other);
      if (otherModel)
        others.push({
          id: ship.id,
          x: ship.x,
          y: ship.y,
          heading: ship.heading,
          model: otherModel,
        });
    }
    return castBeamWithShips(
      { model, x: own.x, y: own.y, heading: own.heading },
      origin,
      angle,
      rangeM,
      others,
      undefined,
      slope,
      castOpts,
    );
  }
  const location = ctx.db.constructionLocation.characterId.find(actor.id);
  if (!location || location.instanceId !== instance.id) return none();
  try {
    return castSegmentBeam(
      constructionCollision(ctx, instance, location.deckId).segments,
      origin,
      angle,
      rangeM,
    );
  } catch {
    return none();
  }
}

/** Incoming handheld fire is physical. Only a server ray stopped by the
 * external hull enters here. Keep the impacted component and HP private. */
export function applyEvaHullHit(
  ctx: Context,
  shooter: { systemId: string; x: number; y: number },
  hit: ShotHit,
  damage: number,
  cause: LifecycleCause,
  weaponDefinitionId?: string,
) {
  if (hit.kind !== "ship" || !(damage > 0)) return;
  const shipId = hit.targetId;
  const motion = shipMotionOf(ctx.db, shipId);
  if (
    !motion ||
    motion.systemId !== shooter.systemId ||
    isShipLockedInTransit(ctx.db, shipId)
  )
    return;
  const binding = shipPrefabBinding(ctx.db, shipId);
  if (!binding || isShipLost(ctx, shipId)) return;
  const local = worldToShip(motion, hit.point);
  const destroyed = new Set(
    [...ctx.db.shipComponentDamage.by_ship.filter(shipId)]
      .filter((r) => r.hp <= 0)
      .map((r) => r.objectId),
  );
  const objectId = impactedMount(
    binding.doc,
    prefabShipObjects(binding.doc, binding.catalog),
    local,
    destroyed,
  );
  if (!objectId) return;
  const dx = shooter.x - hit.point[0],
    dy = shooter.y - hit.point[1];
  const response = resolveShipStrike(
    ctx,
    shipId,
    local,
    damage,
    handheldShieldDamageKind(weaponDefinitionId),
    objectId,
    rotate([dx, dy], -motion.heading),
  );
  // Keep the presentation ray at the same shield contact as the flash.
  if (response.offsetM && hit.distanceM > 0) {
    const offset = Math.min(hit.distanceM, response.offsetM);
    const scale = offset / hit.distanceM;
    hit.point = [hit.point[0] + dx * scale, hit.point[1] + dy * scale];
    hit.distanceM -= offset;
  }
  if (response.physical > 0)
    hullHit(
      ctx,
      shipId,
      local,
      weaponDefinitionId ?? "bullet",
      rotate([dx, dy], -motion.heading),
    );
  if (response.physical > 0)
    return damageComponent(
      ctx,
      shipId,
      objectId,
      response.physical,
      false,
      cause,
    );
}
