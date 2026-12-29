import { hullHit } from "./surface-damage";
import { ignitePart } from "./ship-fire";
import { shipIdentifies } from "./space-witness";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { ABILITY_RULES } from "@sidereal/content/progression";
import {
  exposedPart,
  impactedMount,
  partDistanceM,
} from "@sidereal/sim/ship-defense";
import { GUN_PLATFORM } from "@sidereal/sim/gun-platform";
import { CAPTAIN, pirateShotShare } from "@sidereal/sim/ship-captain";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { hullSurfaceAt, prefabEvaModel, type P2 } from "@sidereal/sim/eva";
import {
  shipVoxelDamageId,
  voxelCellKey,
  voxelToMetresCenter,
} from "@sidereal/sim/ship-voxel-damage";
import { SHIP_FIGHT, sizeShare } from "@sidereal/sim/ship-fight";
import {
  hullHoles,
  HOLES_PER_METRE,
  settleHullHit,
} from "@sidereal/sim/hull-holes";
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

/** What the last shot of this ship did, for its own helm. */
type LastShot = Pick<State, "shipId" | "lastDamage" | "shotsLeft">;
export const lastShotOf = (
  db: {
    shipLastShot: {
      shipId: { find(id: string): LastShot | null | undefined };
    };
  },
  shipId: string,
) =>
  db.shipLastShot.shipId.find(shipId) ?? {
    shipId,
    lastDamage: 0,
    shotsLeft: -1,
  };
export function keepLastShot(
  { db }: { db: Pick<Context["db"], "shipLastShot"> },
  shipId: string,
  change: Partial<Pick<State, "lastDamage" | "shotsLeft">>,
) {
  const old = db.shipLastShot.shipId.find(shipId),
    next = { ...lastShotOf(db, shipId), ...change };
  if (!old) db.shipLastShot.insert(next);
  else if (
    old.lastDamage !== next.lastDamage ||
    old.shotsLeft !== next.shotsLeft
  )
    db.shipLastShot.shipId.update(next);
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
  aim?: P2,
  operator?: string,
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
  // The shield is tested at entry, before crossing the roof. Deliberate
  // aim is a point on the accepted ray, never a part id supplied by a pilot.
  const direct =
    aim &&
    exposedPart(other.doc, objects, aim, destroyed, local, GUN_PLATFORM.aimM);
  const onHull = aim && hullSurfaceAt(other.eva, aim) !== undefined;
  const point = aim && (direct || onHull) ? aim : local;
  const mark =
    marked && partDistanceM(other.doc, marked, point) <= ABILITY_RULES.markM
      ? marked
      : undefined;
  const selected = direct || mark;
  // A wreck has no second combat encounter. Only exposed hardware can still
  // come off, never a tank, cargo, crew, internal machine or another reward.
  if (isShipLost(ctx, victimId)) {
    const outside = objects.filter(
      (o) =>
        o.kind === "component" && (o.attach === "top" || o.attach === "face"),
    );
    const id =
      outside.find((o) => o.id === selected?.id)?.id ??
      (aim ? undefined : impactedMount(other.doc, outside, local, destroyed));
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
    return {
      damage,
      offsetM: 0,
      structural: 0,
      cell: undefined,
      wreck: true,
      aimed: !!direct,
    };
  }
  // A hole can expose only what is actually behind it. In particular a
  // shot at bare plate never walks the catalogue looking for a surviving gun.
  const objectId =
    selected?.id ??
    (aim
      ? objects.find(
          (o) =>
            o.kind === "component" &&
            o.attach === "interior" &&
            !destroyed.has(o.id) &&
            partDistanceM(other.doc, o, point) === 0,
        )?.id
      : impactedMount(other.doc, objects, local, destroyed));
  const result = resolveShipStrike(
    ctx,
    victimId,
    local,
    amount,
    kind,
    objectId ?? "",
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
    !selected && physical > 0 && !isOwnStation(ctx.db, victimId)
      ? strikeHull(ctx, victimId, other, point, physical, outward, !!aim)
      : undefined;
  if (physical > 0 && !isOwnStation(ctx.db, victimId))
    hullHit(
      ctx,
      victimId,
      point,
      kind,
      outward,
      aim && onHull ? hullSurfaceAt(other.eva, point) : undefined,
    );
  const penetration = structure?.penetration ?? physical;
  const cause = {
    causationId,
    actorId: operator ?? ctx.db.station?.shipId.find(shipId)?.occupantId,
  };
  let damage =
    penetration > 0 && objectId
      ? damageComponent(
          ctx,
          victimId,
          objectId,
          penetration * (mark?.id === objectId ? GUN_PLATFORM.markScale : 1),
          false,
          cause,
          1,
          {
            share: SHIP_FIGHT.partShare,
            vitalS: vitalMounts(other.doc).includes(objectId)
              ? SHIP_FIGHT.vitalS / size
              : 0,
          },
        ).damage
      : 0;
  if (damage > 0 && objectId && structure && penetration > 0)
    ignitePart(ctx, victimId, objectId, "hit");
  const core =
    !selected &&
    penetration > 0 &&
    ctx.db.defensePlatform?.shipId.find(victimId) &&
    objects.find((o) => o.componentId?.startsWith("reactor."));
  if (core && core.id !== objectId)
    damage += damageComponent(
      ctx,
      victimId,
      core.id,
      penetration * GUN_PLATFORM.coreShare,
      false,
      cause,
      0,
      // Splash to the reactor shares the same loss budget as direct hits.
      { share: 1, vitalS: SHIP_FIGHT.vitalS },
    ).damage;
  if (
    called &&
    called.objectId === objectId &&
    ctx.db.shipComponentDamage.id.find(victimId + "|" + objectId)?.hp === 0
  )
    calledPartBroke(ctx, called.characterId);
  const machineHits =
    !selected && penetration > 0 && !isOwnStation(ctx.db, victimId)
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
      const { attacker, untilMicros } = victim;
      if (!patrol || !attacker || untilMicros < now) victim.attacker = shipId;
      victim.untilMicros = now + 30_000_000n;
      // A second hit within the same second tells nothing new, and would wake the lists of the victim.
      if (
        victim.attacker !== attacker ||
        victim.untilMicros > untilMicros + 1_000_000n
      )
        save(ctx, victim);
    }
    // A resting ship gets its guns and shields back at once.
    wakeShipPower(ctx.db, victimId);
    hitInField(ctx.db, victimId);
  }
  return {
    damage,
    aimed: !!direct || !!onHull,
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
  deliberate = false,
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
    deliberate,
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
        if (rows.id.find(shipVoxelDamageId(victimId, cell))?.integrity !== 0)
          continue;
        shedHull(ctx, victimId, binding, [x, y]);
        // A whole metre of torn plate removes the hardware fixed to it.
        const holes = [...rows.by_ship.filter(victimId)].filter(
          (r) => r.integrity === 0 && r.deckIndex === cell.deckIndex,
        );
        if (holes.length < HOLES_PER_METRE) continue;
        for (const part of prefabShipObjects(binding.doc, binding.catalog)) {
          if (
            part.kind !== "component" ||
            (part.attach !== "face" && part.attach !== "top") ||
            partDistanceM(binding.doc, part, [x, y]) > GUN_PLATFORM.supportM
          )
            continue;
          const near = holes.filter((h) => {
            const [a, b] = voxelToMetresCenter(h);
            return (
              Math.hypot(x - a, y - b) <= 1 &&
              partDistanceM(binding.doc, part, [a, b]) <= GUN_PLATFORM.supportM
            );
          });
          if (hullHoles(near).length >= HOLES_PER_METRE)
            damageComponent(
              ctx,
              victimId,
              part.id,
              Number.MAX_SAFE_INTEGER,
              false,
              { causationId: "support:" + shipVoxelDamageId(victimId, cell) },
            );
        }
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
