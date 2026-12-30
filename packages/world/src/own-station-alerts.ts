/** A station reports its own attack, never the identity or position of an attacker. */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { activeCharacterIdFor } from "./active-character";
import { connectedActor } from "./cargo-containers";
import { shipPrefabBinding } from "./ship-logic";
import { prefabPowerReady } from "./ship-power";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

function stationComputerReady(db: Context["db"], shipId: string) {
  if (prefabPowerReady({ db }, shipId)) return true;
  if (
    !db.shipSystemsDirty?.shipId.find(shipId) ||
    !db.shipPowerState?.shipId.find(shipId)?.corePowered
  )
    return false;
  const doc = shipPrefabBinding(db, shipId)?.doc;
  if (!doc) return true;
  const cores = doc.mounts.filter((m) =>
    m.component.startsWith("computer-core."),
  );
  return (
    cores.length > 0 &&
    cores.some(
      (m) =>
        (db.shipComponentDamage?.id.find(`${shipId}|mount:${m.id}`)
          ?.performance ?? 1) > 0,
    )
  );
}

/** Called before adding a new mark. An unexpired mark means the same fight. */
export function reportStationAttack(ctx: Context, shipId: string) {
  const { db } = ctx,
    station = db.ownStation?.shipId.find(shipId);
  if (!station || !stationComputerReady(db, shipId)) return;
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
  const own = characterId && db.ownStation.characterId.find(characterId);
  if (!own) return [];
  return [...db.stationAttackReport.by_ship.filter(own.shipId)]
    .filter((row) => row.characterId === characterId)
    .map(({ id, shipId, startedMicros }) => ({ id, shipId, startedMicros }));
}

/** Dismiss only that report. A retry cannot clear an attack that started later. */
export function readStationAttack(ctx: Context, { id }: { id: string }) {
  const { db } = ctx,
    actor = connectedActor(ctx),
    own = db.ownStation.characterId.find(actor.id);
  if (!own) return;
  const report = db.stationAttackReport.id.find(id);
  if (report?.characterId === actor.id && report.shipId === own.shipId)
    db.stationAttackReport.id.delete(id);
}
