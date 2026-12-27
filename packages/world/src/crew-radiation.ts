import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import {
  RADIATION,
  radiationProtection,
} from "@sidereal/content/crew-wardrobe";
import { HAZARD, type Hazard } from "@sidereal/sim/area-hazards";
import { surfaceStrikeCell } from "@sidereal/sim/structure-strike";
import {
  shipVoxelDamageId,
  voxelCellKey,
} from "@sidereal/sim/ship-voxel-damage";
import { damageCharacter, isDead } from "./combat-damage";
import type world from "./index";
import { shipPrefabBinding } from "./ship-logic";
import { writeHullDamage } from "./ship-voxel-damage";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** A real repairable surface cell. Radiation alone never opens a hole or cuts a drive cable. */
function wearHull(ctx: Context, shipId: string, points: number, now: bigint) {
  const model = shipPrefabBinding(ctx.db, shipId)?.eva;
  if (!model?.hull.length || !RADIATION.hullPct) return;
  const turn = Number(now / BigInt(HAZARD.stepS * 1e6));
  const outline = model.hull[turn % model.hull.length]!.outline.outer;
  const at = outline[Math.floor(turn / model.hull.length) % outline.length];
  const cell = at && surfaceStrikeCell(model, at)?.cell;
  if (!cell) return;
  const rows = ctx.db.shipVoxelDamage;
  const before = rows.id.find(shipVoxelDamageId(shipId, cell))?.integrity ?? 1;
  const delta = Math.min(
    (points * RADIATION.hullPct) / 100,
    before - HAZARD.leastShare,
  );
  if (delta > 0)
    writeHullDamage(
      ctx,
      shipId,
      [{ ...cell, delta, cellKey: voxelCellKey(cell), distanceM: 0 }],
      [...rows.by_ship.filter(shipId)].length,
      [],
    );
}

/** One accumulator per hazard step so overlapping areas give one warning and one hit. */
export function radiationStep(ctx: Context, now: bigint) {
  const { db } = ctx,
    exposures = new Map<string, number>();
  function expose(id: string, points: number) {
    if (points <= 0 || isDead(ctx, id) || db.stationVisit.characterId.find(id))
      return;
    let protection = 0;
    for (const item of db.inventoryItem.by_character.filter(id))
      if (item.equipmentSlot === "uniform")
        protection = radiationProtection(item.definitionId);
    const received = points * (1 - protection / 100);
    if (received > 0) exposures.set(id, received);
  }
  return {
    outside(systemId: string, hazards: readonly Hazard[]) {
      const sources = hazards.filter((h) => h.harm?.kind === "radiation");
      if (!sources.length) return;
      for (const body of db.evaBody.iter()) {
        if (body.systemId !== systemId) continue;
        const points = sources.reduce(
          (sum, h) =>
            sum + h.harm!.perM2S * h.share(h.depth(body)) * HAZARD.stepS,
          0,
        );
        if (points > 0 && db.character.id.find(body.characterId)?.connected)
          expose(body.characterId, points);
      }
    },
    aboard(shipId: string, points: number) {
      wearHull(ctx, shipId, points, now);
      for (const actor of db.character.by_ship.filter(shipId)) {
        if (!actor.connected || db.evaBody.characterId.find(actor.id)) continue;
        expose(actor.id, points * (1 - RADIATION.shelterPct / 100));
      }
    },
    finish() {
      const rows = db.characterRadiation;
      for (const row of [...rows.iter()]) {
        const { characterId: id, dose: before, toldMicros } = row;
        const points = exposures.get(id) ?? 0;
        exposures.delete(id);
        if (!points) {
          const dose = Math.max(
            0,
            before - RADIATION.recoveryPerS * HAZARD.stepS,
          );
          if (!dose) rows.characterId.delete(id);
          else rows.characterId.update({ ...row, dose, toldMicros: 0n });
          continue;
        }
        const dose = Math.min(100, before + points * RADIATION.dosePerPoint);
        if (dose !== before || !toldMicros)
          rows.characterId.update({
            ...row,
            dose,
            toldMicros: toldMicros || now,
          });
        // A full warning interval even on stepping outside at the centre, or returning with a high dose.
        if (
          before >= 100 &&
          toldMicros &&
          now - toldMicros >= BigInt(HAZARD.tellS * 1e6) &&
          RADIATION.healthPerPoint > 0
        )
          damageCharacter(
            ctx,
            id,
            points * RADIATION.healthPerPoint,
            { causationId: "radiation:" + id + "@" + now },
            { bypassArmor: true },
          );
      }
      for (const [characterId, points] of exposures)
        rows.insert({
          characterId,
          dose: Math.min(100, points * RADIATION.dosePerPoint),
          toldMicros: now,
        });
    },
  };
}
