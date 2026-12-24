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
import { arcAllows } from "@sidereal/content/ship-mount-tiles";
import type {
  PrefabMountArc,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { shipToWorld } from "@sidereal/sim/eva";
import { mountOrigin } from "@sidereal/sim/ship-defense";
import type world from "./index";
import { remembers } from "./ship-place";
import type { ShipMotionRow } from "./shared-world";

type SightDb = Partial<
  Pick<ReducerCtx<InferSchema<typeof world>>["db"], "scannerSight">
>;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const ARC_ORIGINS = new WeakMap<
  PrefabMountArc,
  { doc: ShipPrefabDocumentV1; origin: readonly [number, number]; key: string }
>();
function arcMeta(doc: ShipPrefabDocumentV1, arc: PrefabMountArc) {
  const cached = ARC_ORIGINS.get(arc);
  if (cached && cached.doc === doc) return cached;
  const origin = mountOrigin(doc, arc);
  const key = JSON.stringify([
    arc.mount,
    origin[0],
    origin[1],
    arc.boresightRad,
    arc.arcDeg,
    arc.rangeM,
  ]);
  const entry = { doc, origin, key };
  ARC_ORIGINS.set(arc, entry);
  return entry;
}
function arcKey(doc: ShipPrefabDocumentV1, arc: PrefabMountArc): string {
  return arcMeta(doc, arc).key;
}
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
  for (let a = 0; a < arcs.length; a++) {
    const arc = arcs[a]!;
    const { origin, key } = arcMeta(doc, arc);
    // Hoist shipToWorld(mountOrigin) out of the O(N) target loop: matches scanBearing exactly (#361).
    const [mx, my] = shipToWorld(source, origin);
    const rangeSq = arc.rangeM * arc.rangeM;
    const fullCircle = arc.arcDeg >= 360;
    const hits: string[] = [];
    for (let i = 0; i < others.length; i++) {
      const row = others[i]!;
      const dx = mx - row.x;
      const dy = row.y - my;
      if (dx * dx + dy * dy > rangeSq) continue;
      if (
        fullCircle ||
        arcAllows(arc, wrap(Math.atan2(dx, dy) - source.heading))
      )
        hits.push(row.shipId);
    }
    seen[key] = hits;
  }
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
