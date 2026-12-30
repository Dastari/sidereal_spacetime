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
export interface BodySightTarget {
  readonly bodyId: string;
  readonly x: number;
  readonly y: number;
}
export function saveSight(
  db: SightDb,
  source: ShipMotionRow,
  others: readonly ShipMotionRow[],
  doc: ShipPrefabDocumentV1,
  arcs: readonly PrefabMountArc[],
  bodies?: readonly BodySightTarget[],
  previous?: ReadonlyMap<string, string>,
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
    if (bodies) {
      const bodyHits: string[] = [];
      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i]!;
        const dx = mx - body.x;
        const dy = body.y - my;
        if (dx * dx + dy * dy > rangeSq) continue;
        if (
          fullCircle ||
          arcAllows(arc, wrap(Math.atan2(dx, dy) - source.heading))
        )
          bodyHits.push(body.bodyId);
      }
      seen["b|" + key] = bodyHits;
    }
  }
  const next = { observerId: source.shipId, sightJson: JSON.stringify(seen) },
    old = previous
      ? previous.get(source.shipId)
      : table.observerId.find(source.shipId)?.sightJson;
  if (old === undefined) table.insert(next);
  else if (old !== next.sightJson) table.observerId.update(next);
}
const parsedSight = new Map<
  string,
  { json: string; seen: Record<string, string[]> }
>();
function readSightRow(db: object, observerId: string) {
  const row =
    remembers(db) && (db as SightDb).scannerSight?.observerId.find(observerId);
  if (!row) return undefined;
  let cached = parsedSight.get(observerId);
  if (cached?.json !== row.sightJson) {
    if (parsedSight.size >= 512) parsedSight.clear();
    cached = {
      json: row.sightJson,
      seen: JSON.parse(row.sightJson) as Record<string, string[]>,
    };
    parsedSight.set(observerId, cached);
  }
  return cached.seen;
}
/** Ids seen by these scanners, or undefined: measure it. */
export function rememberedSight(
  db: object,
  observerId: string,
  doc: ShipPrefabDocumentV1,
  arcs: readonly PrefabMountArc[],
) {
  const seen = readSightRow(db, observerId);
  if (!seen) return undefined;
  const ids = new Set<string>();
  for (const arc of arcs) {
    const found = seen[arcKey(doc, arc)];
    if (!found) return undefined;
    for (const id of found) ids.add(id);
  }
  return ids;
}
/** Per-arc ship and body hits remembered for `own_target_intel`, or undefined: measure it. */
export function rememberedIntelSight(
  db: object,
  observerId: string,
  doc: ShipPrefabDocumentV1,
  arcs: readonly PrefabMountArc[],
):
  | {
      ships: readonly (readonly string[])[];
      bodies: readonly (readonly string[])[];
    }
  | undefined {
  const seen = readSightRow(db, observerId);
  if (!seen) return undefined;
  const ships: (readonly string[])[] = [];
  const bodies: (readonly string[])[] = [];
  for (const arc of arcs) {
    const key = arcKey(doc, arc);
    const shipHits = seen[key];
    const bodyHits = seen["b|" + key];
    if (!shipHits || !bodyHits) return undefined;
    ships.push(shipHits);
    bodies.push(bodyHits);
  }
  return { ships, bodies };
}
