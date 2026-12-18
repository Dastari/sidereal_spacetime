import { table, t } from "spacetimedb/server";

export const factionStance = table(
  { name: "faction_stance" },
  {
    key: t.string().primaryKey(),
    standing: t.i16(),
    atWar: t.bool(),
  },
);
export const defensePlatform = table(
  { name: "defense_platform" },
  {
    id: t.string().primaryKey(),
    shipId: t.string().unique(),
    factionId: t.string(),
    revision: t.u64(),
    nextScanMicros: t.u64(),
  },
);
export const factionProjection = t.row("FactionRelationship", {
  id: t.string().primaryKey(),
  name: t.string(),
  yours: t.i16(),
  theirs: t.i16(),
  yourWar: t.bool(),
  theirWar: t.bool(),
  hostile: t.bool(),
  beaconSystem: t.string(),
  beaconX: t.f64(),
  beaconY: t.f64(),
});

export const scannerContactProjection = t.row("ScannerContact", {
  shipId: t.string().primaryKey(),
  sourceId: t.string(),
  faction: t.string(),
  hostile: t.bool(),
  atWar: t.bool(),
  platform: t.bool(),
});
