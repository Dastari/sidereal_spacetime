import { table, t } from "spacetimedb/server";

/** An occupied ship that was warned of a hazard. No row while nobody is near one. */
export const shipRadiation = table(
  { name: "ship_radiation" },
  {
    shipId: t.string().primaryKey(),
    starId: t.string(),
    toldMicros: t.u64(),
    /** First unshielded wear step hits the fittings before the hull. */
    exposed: t.bool().default(false),
  },
);
/** Sparse personal dose. Never shared with other passengers. */
export const characterRadiation = table(
  { name: "character_radiation" },
  {
    characterId: t.string().primaryKey(),
    dose: t.f64(),
    toldMicros: t.u64(),
  },
);
export const ownShipRadiationProjection = t.row("OwnShipRadiationProjection", {
  starId: t.string(),
  shipId: t.string().primaryKey(),
  /** Nothing happens to the ship before. */
  harmMicros: t.u64(),
});
