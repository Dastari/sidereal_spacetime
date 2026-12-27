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
    /** Unused since the step clock times the scans (#501). Kept: removing it is a migration. */
    nextScanMicros: t.u64(),
  },
);
/** Where a platform holds station. The ship row remains the live pose. */
export const defensePlatformBerth = table(
  { name: "defense_platform_berth" },
  {
    shipId: t.string().primaryKey(),
    x: t.f64(),
    y: t.f64(),
    heading: t.f64(),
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

// Requested only while the tactical map is open. Arc offsets are ship-local.
export const scannerPlotProjection = t.row("ScannerPlot", {
  sourceId: t.string().primaryKey(),
  systemId: t.string(),
  arcs: t.array(
    t.object("ScannerSector", {
      x: t.f64(),
      y: t.f64(),
      boresightRad: t.f64(),
      arcDeg: t.f64(),
      rangeM: t.f64(),
    }),
  ),
  gravity: t.array(
    t.object("GravityEcho", {
      bodyId: t.string(),
      x: t.f64(),
      y: t.f64(),
      kind: t.string(),
    }),
  ),
  echoes: t.array(
    t.object("ScannerEcho", {
      channel: t.string(),
      station: t.bool(),
      contactId: t.string(),
      pingedUntilMs: t.option(t.f64()),
      x: t.f64(),
      y: t.f64(),
      faction: t.string(),
      hostile: t.bool(),
      atWar: t.bool(),
      platform: t.bool(),
    }),
  ),
});

// Subscribed only while a local contact is being inspected. No fitting,
// inventory, pilot identity or hidden seeker data crosses this boundary.
export const targetIntelProjection = t.row("TargetIntel", {
  key: t.string().primaryKey(),
  sourceId: t.string(),
  systemId: t.string(),
  tier: t.u8(),
  condition: t.string(),
  shieldPercent: t.i16(),
  /** Remaining integrity of the fitted components; -1 below tier 2. */
  hullPercent: t.i16(),
});
