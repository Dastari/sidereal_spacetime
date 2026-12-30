/** A station reports its own attack, never the identity or position of an attacker. */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { activeCharacterIdFor } from "./active-character";
import { connectedActor } from "./cargo-containers";
import { ownStationsOf, ownsStation } from "./own-station";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** Called before adding a new mark. An unexpired mark means the same fight. */
export function reportStationAttack(ctx: Context, shipId: string) {
  const { db } = ctx,
    station = db.ownStation?.shipId.find(shipId);
  if (!station) return;
  const startedMicros = ctx.timestamp.microsSinceUnixEpoch;
  for (const mark of db.stationAttacker.by_station.filter(shipId))
    if (mark.untilMicros > startedMicros) return;
  db.stationAttackReport.insert({
    id: `${shipId}/${startedMicros}`,
    shipId,
    characterId: station.characterId,
    startedMicros,
  });
}

export function ownStationAttacks({ db, sender }: Reader) {
  const characterId = activeCharacterIdFor(db, sender);
  if (!characterId) return [];
  const rows: { id: string; shipId: string; startedMicros: bigint }[] = [];
  for (const own of ownStationsOf(db, characterId)) {
    for (const row of db.stationAttackReport.by_ship.filter(own.shipId))
      if (row.characterId === characterId)
        rows.push({
          id: row.id,
          shipId: row.shipId,
          startedMicros: row.startedMicros,
        });
  }
  return rows;
}

/** Dismiss only that report. A retry cannot clear an attack that started later. */
export function readStationAttack(ctx: Context, { id }: { id: string }) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    report = db.stationAttackReport.id.find(id);
  if (
    report &&
    report.characterId === actor.id &&
    ownsStation(db, actor.id, report.shipId)
  )
    db.stationAttackReport.id.delete(id);
}
