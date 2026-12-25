import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { impactedMount } from "@sidereal/sim/ship-defense";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { prefabEvaModel, type P2 } from "@sidereal/sim/eva";
import {
  VOXEL_SIZE_M,
  shipVoxelDamageId,
} from "@sidereal/sim/ship-voxel-damage";
import {
  structuralAbsorption,
  surfaceStrikeCell,
} from "@sidereal/sim/structure-strike";
import { applyShipVoxelDamage } from "./ship-voxel-damage";
import { resolveShipStrike } from "./ship-shields";
import { damageComponent, isShipDestroyed } from "./combat-damage";
import { damageShipFactoryMachinesAtImpact } from "./factory-lines";
import { shipPrefabBinding } from "./ship-logic";
import { shedHull } from "./scrap";
import { isShipLockedInTransit } from "./transit-gate";
import { shipsActivelyDocked } from "./eva-docking";
import { wakeShipPower } from "./ship-rest";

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
  const destroyed = new Set(
    [...ctx.db.shipComponentDamage.by_ship.filter(victimId)]
      .filter((d) => d.hp <= 0)
      .map((d) => d.objectId),
  );
  const objectId = impactedMount(
    other.doc,
    prefabShipObjects(other.doc, other.catalog),
    local,
    destroyed,
  );
  if (!objectId || isShipDestroyed(ctx, victimId)) return "Disabled contact";
  const result = resolveShipStrike(
    ctx,
    victimId,
    local,
    amount,
    kind,
    objectId,
    outward,
  );
  const structure =
    result.physical > 0
      ? strikeStructureCell(ctx, victimId, other, local, result.physical)
      : undefined;
  const penetration = structure?.penetration ?? result.physical;
  const damage =
    penetration > 0
      ? damageComponent(ctx, victimId, objectId, penetration, false, {
          causationId,
        }).damage
      : 0;
  const machineHits =
    penetration > 0
      ? damageShipFactoryMachinesAtImpact(
          ctx,
          victimId,
          structure?.deckIndex ?? 0,
          structure?.centre ?? local,
          penetration,
          { causationId },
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
    const victim = readState(ctx, victimId);
    victim.attacker = shipId;
    victim.untilMicros = ctx.timestamp.microsSinceUnixEpoch + 30000000n;
    save(ctx, victim);
    // A resting ship gets its guns and shields back at once.
    wakeShipPower(ctx.db, victimId);
  }
  return {
    damage,
    offsetM: result.offsetM,
    structural: structure?.absorbed ?? 0,
    cell: structure?.cellKey,
  };
}

/**
 * Post-shield structural contact: snap the hull contact onto the occupied
 * 1/16 m cell it struck, let that cell absorb what its remaining integrity
 * allows, persist the loss as a private `shipVoxelDamage` row (the same rows
 * the repair bay restores) and return what penetrates to the mount behind it.
 */
function strikeStructureCell(
  ctx: Context,
  victimId: string,
  binding: NonNullable<ReturnType<typeof shipPrefabBinding>>,
  local: P2,
  physical: number,
) {
  const rows = ctx.db.shipVoxelDamage;
  if (!rows) return undefined;
  const hit = surfaceStrikeCell(
    prefabEvaModel(binding.doc, binding.catalog),
    local,
  );
  if (!hit) return undefined;
  const id = shipVoxelDamageId(victimId, hit.cell);
  const { absorbed, penetration, delta } = structuralAbsorption(
    rows.id.find(id)?.integrity,
    physical,
  );
  if (delta > 0) {
    const [x, y, z] = hit.centre;
    // Half a cell keeps the blast to the struck cell; its centre is always kept.
    const applied = applyShipVoxelDamage(ctx, victimId, {
      deckIndex: hit.cell.deckIndex,
      x,
      y,
      z,
      radiusM: VOXEL_SIZE_M / 2,
      damage: Math.min(1, delta),
      maxCells: 1,
    });
    // The per-ship row cap can refuse a new cell; then nothing was absorbed.
    if (!applied.affectedCount) return { absorbed: 0, penetration: physical };
    if (applied.breachedCount) shedHull(ctx, victimId, binding, [x, y]);
  }
  return {
    absorbed,
    penetration,
    cellKey: id,
    deckIndex: hit.cell.deckIndex,
    centre: [hit.centre[0], hit.centre[1]] as P2,
  };
}
