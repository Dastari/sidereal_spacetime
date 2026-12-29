import {
  deriveInterior,
  prefabCargoGrids,
  prefabOrigin,
  prefabPilotChair,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  freezeCachedSockets,
  type PrefabCargoSocket,
} from "./prefab-cargo-sockets";
import { prefabShipObjects } from "./prefab-deck-objects";
import { canOccupyDeck } from "./construction-collision";
import { prefabWalkFrame } from "./prefab-construction";
import { FIRE_HOLDER } from "./ship-fire";

/** The deck camera begins behind the ship, a little to port: metres that a holder may hang
 * further away to show its face, not its back. */
const SEEN = { aft: 0, port: 1, starboard: 5, fore: 6 };
const fireHoldersCache = new WeakMap<
  ShipPrefabDocumentV1,
  WeakMap<
    PrefabComponentCatalog,
    { all?: readonly PrefabCargoSocket[]; own?: readonly PrefabCargoSocket[] }
  >
>();

/** Only whole opaque wall metres, clear of the swing/slide of a door, with
 * space for the bottle and a standing person. Keys survive a refit. */
export function fireHolders(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  /** Only those in the room of the helm or the reactor itself: a guest who knows but some rooms
   * finds the same ones. */
  own = false,
): readonly PrefabCargoSocket[] {
  let byCatalog = fireHoldersCache.get(doc);
  if (!byCatalog) {
    byCatalog = new WeakMap();
    fireHoldersCache.set(doc, byCatalog);
  }
  let entry = byCatalog.get(catalog);
  if (!entry) {
    entry = {};
    byCatalog.set(catalog, entry);
  }
  const cached = own ? entry.own : entry.all;
  if (cached) return cached;
  const out: PrefabCargoSocket[] = [];
  const interior = deriveInterior(doc, 0, catalog),
    parts = prefabShipObjects(doc, catalog);
  const [ox, oy] = prefabOrigin(doc);
  const local = (x: number, y: number): [number, number] => [oy - y, x - ox];
  const candidates: PrefabCargoSocket[] = [];
  const tight = new Set<PrefabCargoSocket>();
  const grids = prefabCargoGrids(doc);
  // The original authored deck has no grammar edges. Its long partition
  // boxes face the corridor on either side.
  for (const wall of parts.filter(
    (p) => p.sourceId.startsWith("PART_") && p.max[0] - p.min[0] > 1,
  )) {
    // The aft end of the original corridor is a service bay outside the standing deck.
    if (wall.max[0] < -8.9) continue;
    const sign = wall.min[1] > 0 ? -1 : 1;
    const y = sign < 0 ? wall.min[1] : wall.max[1];
    for (let x = wall.min[0] + 0.5; x <= wall.max[0] - 0.5; x += 0.5) {
      if (
        parts.some(
          (p) =>
            p !== wall &&
            p.min[2] < 1.9 &&
            p.max[2] > 0.25 &&
            p.min[0] < x + 0.35 &&
            p.max[0] > x - 0.35 &&
            p.min[1] < Math.max(y, y + sign) &&
            p.max[1] > Math.min(y, y + sign),
        )
      )
        continue;
      candidates.push({
        key: "",
        designId: FIRE_HOLDER,
        room: "hall",
        centreM: local(x, y),
        facing: sign > 0 ? "port" : "starboard",
        approachesM: [0.65, 0.85, 1.1, 0.5].flatMap((d) =>
          [0, 0.25, -0.25, 0.45, -0.45].map((shift) =>
            local(x + shift, y + sign * d),
          ),
        ),
      });
    }
  }
  const compact = doc.id.includes(".xs.") || doc.id.endsWith(".shuttle-plan");
  // On narrow decks the console blocks the whole path into the nose.
  const chair = compact && prefabPilotChair(doc, catalog);
  const frame = compact ? prefabWalkFrame(doc, catalog) : undefined;
  // Both authored hull profiles share the same interior partitions.
  for (const edge of candidates.length
    ? []
    : [...interior.partitions, ...interior.exteriorWalls]) {
    if (edge.type !== "wall.full") continue;
    const [x0, y0] = edge.a,
      [x1, y1] = edge.b;
    if ((x0 !== x1 && y0 !== y1) || Math.hypot(x1 - x0, y1 - y0) < 0.95)
      continue;
    const x = (x0 + x1) / 2,
      y = (y0 + y1) / 2;
    if (chair && x > chair.at[0] + 0.5) continue;
    for (const side of [-1, 1]) {
      const dx = x0 === x1 ? side : 0,
        dy = y0 === y1 ? side : 0;
      const room = doc.rooms.find(
        (r) =>
          r.deck === 0 &&
          x + dx * 0.5 > r.rect[0] &&
          x + dx * 0.5 < r.rect[2] &&
          y + dy * 0.5 > r.rect[1] &&
          y + dy * 0.5 < r.rect[3],
      );
      if (!room || !edge.rooms.includes(room.id)) continue;
      if (
        grids.some(
          ({ rect: [l, b, r, t] }) =>
            x + dx * 0.85 > l - 0.35 &&
            x + dx * 0.85 < r + 0.35 &&
            y + dy * 0.85 > b - 0.35 &&
            y + dy * 0.85 < t + 0.35,
        )
      )
        continue;
      const clear = (d: number, r: number, inside = false) =>
        parts.every(
          (p) =>
            (inside && p.room !== room.id) ||
            p.view === "flight" ||
            p.min[2] > 1.9 ||
            p.max[2] < 0.25 ||
            p.min[0] > x + dx * d + r ||
            p.max[0] < x + dx * d - r ||
            p.min[1] > y + dy * d + r ||
            p.max[1] < y + dy * d - r,
        );
      if (
        !clear(0.36, compact ? 0.18 : 0.25) ||
        (!compact && !clear(0.86, 0.33)) ||
        interior.doors.some(
          (d) =>
            Math.hypot(
              Math.max(
                0,
                Math.min(d.a[0], d.b[0]) - x,
                x - Math.max(d.a[0], d.b[0]),
              ),
              Math.max(
                0,
                Math.min(d.a[1], d.b[1]) - y,
                y - Math.max(d.a[1], d.b[1]),
              ),
            ) < 0.45,
        )
      )
        continue;
      const depth = edge.exterior ? 0.25 : 0.125;
      candidates.push({
        key: "",
        designId: FIRE_HOLDER,
        room: room.id,
        centreM: local(x + dx * depth, y + dy * depth),
        facing: dx ? (dx > 0 ? "fore" : "aft") : dy > 0 ? "port" : "starboard",
        approachesM: [0.85, 1, 0.7, 1.15, 0.55, 0.5].flatMap((d) =>
          [0, 0.2, -0.2].map((shift) =>
            local(x + dx * d + dy * shift, y + dy * d + dx * shift),
          ),
        ),
      });
      // Prefer a full metre to turn around with the cylinder. What stands behind a wall is not in the way.
      if (!compact && !clear(0.86, 0.56, true)) tight.add(candidates.at(-1)!);
    }
  }
  for (const key of ["helm", "engine"]) {
    const target = parts.find((p) =>
      key === "helm"
        ? p.station === "pilot"
        : p.componentId?.startsWith("reactor."),
    );
    const [tx, ty] = target
      ? local(
          (target.min[0] + target.max[0]) / 2,
          (target.min[1] + target.max[1]) / 2,
        )
      : [0, key === "helm" ? 100 : -100];
    const score = (s: PrefabCargoSocket) =>
      Math.hypot(s.centreM[0] - tx, s.centreM[1] - ty) +
      SEEN[s.facing] +
      (tight.has(s) ? 5 : 0) +
      (s.room === target?.room ? 0 : 9);
    const best = candidates
      .filter((s) =>
        out.every(
          (o) =>
            Math.hypot(
              s.centreM[0] - o.centreM[0],
              s.centreM[1] - o.centreM[1],
            ) > (compact ? 0.85 : 1.5),
        ),
      )
      .sort((a, b) => score(a) - score(b))
      .find(
        (s) =>
          !frame ||
          s.approachesM.some((position) =>
            canOccupyDeck(
              frame,
              { shipId: frame.shipId, deckId: frame.deckId, position },
              0.3,
            ),
          ),
      );
    if (best && (!own || best.room === target?.room))
      out.push({ ...best, key: key + "/" + FIRE_HOLDER });
  }
  const frozen = freezeCachedSockets(out);
  if (own) entry.own = frozen;
  else entry.all = frozen;
  return frozen;
}
