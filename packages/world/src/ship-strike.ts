import { shipIdentifies } from "./space-witness";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { impactedMount, partDistanceM } from "@sidereal/sim/ship-defense";
import { GUN_PLATFORM } from "@sidereal/sim/gun-platform";
import { CAPTAIN, pirateShotShare } from "@sidereal/sim/ship-captain";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { prefabEvaModel, type P2 } from "@sidereal/sim/eva";
import {
  shipVoxelDamageId,
  voxelCellKey,
  voxelToMetresCenter,
} from "@sidereal/sim/ship-voxel-damage";
import { SHIP_FIGHT, sizeShare } from "@sidereal/sim/ship-fight";
import { settleHullHit } from "@sidereal/sim/hull-holes";
import { writeHullDamage } from "./ship-voxel-damage";
import { resolveShipStrike } from "./ship-shields";
import { calledPart, calledPartBroke } from "./ability-state";
import { damageComponent } from "./combat-damage";
import { isOwnStation } from "./own-station";
import { levelAboard } from "./crew-level";
import { isShipLost } from "./ship-lost";
import { damageShipFactoryMachinesAtImpact } from "./factory-lines";
import { shipPrefabBinding } from "./ship-logic";
import { shedHull } from "./scrap";
import { isShipLockedInTransit } from "./transit-gate";
import { shipsActivelyDocked } from "./eva-docking";
import { wakeShipPower } from "./ship-rest";
import { hitInField } from "./supercruise";
import { vitalMounts } from "./helm-damage";

type Context = ReducerCtx<InferSchema<typeof world>>;
const NEVER = 0xffffffffffffffffn;
export function readState(ctx: Context, shipId: string) {
  return (
    ctx.db.shipDefense.shipId.find(shipId) ?? {
      shipId,
      pilotId: "",
      connection: "",
      dueMicros: NEVER,
      attacker: "",
      untilMicros: 0n,
      updatedMicros: 0n,
      heading: 0,
      status: "Manual",
      lastDamage: 0,
      shotsLeft: -1,
    }
  );
}
export type State = ReturnType<typeof readState>;
export function save(ctx: Context, row: State) {
  const table = ctx.db.shipDefense;
  if (table.shipId.find(row.shipId)) table.shipId.update(row);
  else table.insert(row);
}

export function applyShipStrike(
  ctx: Context,
  shipId: string,
  victimId: string,
  local: P2,
  amount: number,
  kind: string,
  causationId: string,
  outward?: P2,
) {
  const other = shipPrefabBinding(ctx.db, victimId);
  if (
    !other ||
    victimId === shipId ||
    shipsActivelyDocked(ctx.db, shipId, victimId) ||
    isShipLockedInTransit(ctx.db, victimId)
  )
    return "Blocked";
  const platform = !!ctx.db.defensePlatform?.shipId.find(shipId);
  if (platform) amount *= GUN_PLATFORM.shotShare;
  const patrol = !!ctx.db.patrolShip?.shipId.find(shipId);
  if (patrol) amount *= CAPTAIN.shotShare;
  else if (ctx.db.pirateShip?.shipId.find(shipId))
    amount *= pirateShotShare(levelAboard(ctx, victimId));
  const destroyed = new Set(
    [...ctx.db.shipComponentDamage.by_ship.filter(victimId)]
      .filter((d) => d.hp <= 0)
      .map((d) => d.objectId),
  );
  const objects = prefabShipObjects(other.doc, other.catalog),
    called = calledPart(
      ctx.db,
      shipId,
      victimId,
      ctx.timestamp.microsSinceUnixEpoch,
    ),
    marked =
      called &&
      !destroyed.has(called.objectId) &&
      objects.find((o) => o.id === called.objectId);
  // A wreck has no second combat encounter. Only exposed hardware can still
  // come off, never a tank, cargo, crew, internal machine or another reward.
  if (isShipLost(ctx, victimId)) {
    const outside = objects.filter(
      (o) =>
        o.kind === "component" && (o.attach === "top" || o.attach === "face"),
    );
    const id = impactedMount(other.doc, outside, local, destroyed);
    const dropped = outside.filter((o) => destroyed.has(o.id)).length;
    const damage =
      id && kind !== "emp"
        ? damageComponent(
            ctx,
            victimId,
            id,
            amount,
            false,
            { causationId },
            1,
            { share: SHIP_FIGHT.partShare, vitalS: 0 },
            {
              scrap:
                dropped < GUN_PLATFORM.wreckPieces &&
                !ctx.db.pirateShip?.shipId.find(victimId),
            },
          ).damage
        : 0;
    return { damage, offsetM: 0, structural: 0, cell: undefined, wreck: true };
  }
  const objectId =
    marked && partDistanceM(other.doc, marked, local) <= ABILITY_RULES.markM
      ? marked.id
      : impactedMount(other.doc, objects, local, destroyed);
  if (!objectId) return "Disabled contact";
  const result = resolveShipStrike(
    ctx,
    victimId,
    local,
    amount,
    kind,
    objectId,
    outward,
    SHIP_FIGHT.shieldShare,
  );
  // A station has no size class, and neither has a gun platform, which belongs to one.
  const from = platform
      ? undefined
      : shipPrefabBinding(ctx.db, shipId)?.doc.sizeClass,
    size = from ? sizeShare(from, other.doc.sizeClass) : 1,
    physical = result.physical * size;
  const structure =
    // The hull of a player's station is as solid as that of the big ones.
    physical > 0 && !isOwnStation(ctx.db, victimId)
      ? strikeHull(ctx, victimId, other, local, physical, outward)
      : undefined;
  const penetration = structure?.penetration ?? physical;
  const cause = {
    causationId,
    actorId: ctx.db.station?.shipId.find(shipId)?.occupantId,
  };
  const damage =
    penetration > 0
      ? damageComponent(ctx, victimId, objectId, penetration, false, cause, 1, {
          share: SHIP_FIGHT.partShare,
          vitalS: vitalMounts(other.doc).includes(objectId)
            ? SHIP_FIGHT.vitalS / size
            : 0,
        }).damage
      : 0;
  const core =
    damage > 0 &&
    ctx.db.defensePlatform?.shipId.find(victimId) &&
    objects.find((o) => o.componentId?.startsWith("reactor."));
  if (core && core.id !== objectId)
    damageComponent(
      ctx,
      victimId,
      core.id,
      penetration * GUN_PLATFORM.coreShare,
      false,
      cause,
      0,
      // Splash to the reactor shares the same loss budget as direct hits.
      { share: 1, vitalS: SHIP_FIGHT.vitalS },
    );
  if (
    called?.objectId === objectId &&
    ctx.db.shipComponentDamage.id.find(victimId + "|" + objectId)?.hp === 0
  )
    calledPartBroke(ctx, called.characterId);
  const machineHits =
    penetration > 0 && !isOwnStation(ctx.db, victimId)
      ? damageShipFactoryMachinesAtImpact(
          ctx,
          victimId,
          structure?.deckIndex ?? 0,
          structure?.centre ?? local,
          penetration * SHIP_FIGHT.partShare,
          cause,
        )
      : [];
  const machineDamage = machineHits.reduce((sum, hit) => sum + hit.damage, 0);
  if (
    damage > 0 ||
    machineDamage > 0 ||
    result.absorbed > 0 ||
    result.disabled ||
    (structure?.absorbed ?? 0) > 0
  ) {
    const victim = readState(ctx, victimId),
      now = ctx.timestamp.microsSinceUnixEpoch;
    // A patrol helps: the fight, and what is learned from it, stays with whoever fought before it.
    if (shipIdentifies(ctx, victimId, shipId)) {
      if (!patrol || !victim.attacker || victim.untilMicros < now)
        victim.attacker = shipId;
      victim.untilMicros = now + 30000000n;
      save(ctx, victim);
    }
    // A resting ship gets its guns and shields back at once.
    wakeShipPower(ctx.db, victimId);
    hitInField(ctx.db, victimId);
  }
  return {
    damage,
    offsetM: result.offsetM,
    structural: structure?.absorbed ?? 0,
    cell: structure?.cellKey,
  };
}

/** A new hole cuts the pipes and cables that run this close behind it (m). */
const CUT_REACH_M = 0.75;

/**
 * What the shields let through meets the hull. The place that is hit takes what it can
 * (`settleHullHit`), the loss is stored in the private rows that repairs restore, and the rest goes
 * on to the machines behind it.
 */
function strikeHull(
  ctx: Context,
  victimId: string,
  binding: NonNullable<ReturnType<typeof shipPrefabBinding>>,
  local: P2,
  physical: number,
  outward?: P2,
) {
  const rows = ctx.db.shipVoxelDamage;
  if (!rows) return undefined;
  const damaged = [...rows.by_ship.filter(victimId)];
  const hit = settleHullHit(
    prefabEvaModel(binding.doc, binding.catalog),
    local,
    physical,
    damaged,
    outward,
  );
  if (!hit) return undefined;
  if (hit.losses.length) {
    const cells = hit.losses.map(({ cell, loss }) => ({
      ...cell,
      cellKey: voxelCellKey(cell),
      delta: loss,
      distanceM: 0,
    }));
    const opened = hit.broke
      ? [
          {
            deckIndex: hit.cell.deckIndex,
            x: hit.centre[0],
            y: hit.centre[1],
            radiusM: CUT_REACH_M,
          },
        ]
      : [];
    const applied = writeHullDamage(
      ctx,
      victimId,
      cells,
      damaged.length,
      opened,
    );
    // The most rows a ship may have can refuse a new cell; then nothing was absorbed.
    if (!applied.affectedCount) return { absorbed: 0, penetration: physical };
    if (applied.breachedCount)
      for (const { cell } of hit.losses) {
        const [x, y] = voxelToMetresCenter(cell);
        shedHull(ctx, victimId, binding, [x, y]);
      }
  }
  return {
    absorbed: hit.absorbed,
    penetration: hit.penetration,
    cellKey: shipVoxelDamageId(victimId, hit.cell),
    deckIndex: hit.cell.deckIndex,
    centre: [hit.centre[0], hit.centre[1]] as P2,
  };
}
