/**
 * Which ships each scanner of a ship has in range and in its arc (#512).
 *
 * `own_scanner_contacts` says who is detected, not where. It ran at every step only because it
 * measured that from the exact positions. The world step now measures it for the ships that players
 * are aboard and writes `scanner_sight` when an answer changes. The row holds geometry only. Whether
 * a scanner is installed, powered, damaged or disrupted, and who may read it, is still decided in
 * the view for every reader, so a change of those shows at once.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type {
  PrefabMountArc,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { mountOrigin, scanBearing } from "@sidereal/sim/ship-defense";
import type world from "./index";
import { remembers } from "./ship-place";
import type { ShipMotionRow } from "./shared-world";

type SightDb = Partial<
  Pick<ReducerCtx<InferSchema<typeof world>>["db"], "scannerSight">
>;
/** Everything `scanBearing` uses of an arc. A refitted scanner never matches an old answer. */
const arcKey = (doc: ShipPrefabDocumentV1, arc: PrefabMountArc) =>
  JSON.stringify([
    arc.mount,
    ...mountOrigin(doc, arc),
    arc.boresightRad,
    arc.arcDeg,
    arc.rangeM,
  ]);
export function saveSight(
  db: SightDb,
  source: ShipMotionRow,
  others: readonly ShipMotionRow[],
  doc: ShipPrefabDocumentV1,
  arcs: readonly PrefabMountArc[],
) {
  const table = db.scannerSight;
  if (!table) return;
  const seen: Record<string, string[]> = {};
  for (const arc of arcs)
    seen[arcKey(doc, arc)] = others
      .filter((row) => scanBearing(source, doc, arc, row) !== undefined)
      .map((row) => row.shipId);
  const next = { observerId: source.shipId, sightJson: JSON.stringify(seen) },
    old = table.observerId.find(source.shipId);
  if (!old) table.insert(next);
  else if (old.sightJson !== next.sightJson) table.observerId.update(next);
}
/** Ids seen by these scanners, or undefined: measure it. */
export function rememberedSight(
  db: object,
  observerId: string,
  doc: ShipPrefabDocumentV1,
  arcs: readonly PrefabMountArc[],
) {
  const row =
    remembers(db) && (db as SightDb).scannerSight?.observerId.find(observerId);
  if (!row) return undefined;
  const seen = JSON.parse(row.sightJson) as Record<string, string[]>,
    ids = new Set<string>();
  for (const arc of arcs) {
    const found = seen[arcKey(doc, arc)];
    if (!found) return undefined;
    for (const id of found) ids.add(id);
  }
  return ids;
}
