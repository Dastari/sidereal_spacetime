import { isWayfarerHullAccessProfile } from "@sidereal/content/hull-access-profile";
/**
 * Prefab ships through the existing construction authority.
 *
 * A prefab (`ShipPrefabDocumentV1`) is published by wrapping it in the ordinary
 * `ConstructionDocument`: the walking `LayoutDocument` (floors, partitions, door openings,
 * rooms) and its native floor bindings are DERIVED from the prefab, and the prefab itself
 * travels under the `prefab` key. Admission re-derives the layout and rejects any document
 * whose layout or floors differ, so the walkable deck can never drift from the grammar data.
 *
 * Frames: the prefab plan is +X fore / +Y port (metres). The layout (and ship-local game
 * frame) is x = starboard, y = fore, in integer 1/32 m units, centred on `prefabOrigin`:
 *   gx = -(py - oy) * 32,  gy = (px - ox) * 32.
 */
import type { FurnishingOverrides } from "@sidereal/content/wayfarer-furnishings";
import {
  CONSTRUCTION_COMPILER,
  CONSTRUCTION_SCHEMA,
  type ConstructionDocument,
} from "@sidereal/content/construction";
import { G, type Pt } from "@sidereal/content/construction-grammar";
import {
  doorJambM,
  SHIP_PREFAB_SCHEMA,
  canonicalShipPrefabJson,
  deriveInterior,
  prefabOrigin,
  readShipPrefab,
  validateShipPrefab,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
  type ValidateShipPrefabOptions,
} from "@sidereal/content/ship-prefab";
import {
  LAYOUT_COMPILER,
  LAYOUT_SCHEMA,
  SHAPE_REVISION,
  type FloorTile,
  type LayoutDocument,
  type LayoutRoom,
  type Opening,
  type Partition,
  type Point,
} from "@sidereal/content/ship-layout";
import { bindConstructionLayout } from "./construction-layout";
import { wayfarerNativeSupportBindings } from "./construction-native-support-clips";
import { isWayfarerAccessProfile } from "@sidereal/content/wayfarer-access-profile";
import {
  canOccupyDeck,
  compileDeckCollision,
  resolveDeckCollision,
  sweepDeckCircle,
  type DeckCollisionFrame,
} from "./construction-collision";
import {
  prefabConstructionSpawnPreference,
  prefabDeckObstacles,
} from "./prefab-deck-objects";
import { stableStringify } from "./layout-geometry";
import {
  validateShipDraftFurnishings,
  validateShipServicePipes,
  type ShipDraftExtensions,
  type ShipDraftFurnishing,
  type ShipServicePipe,
} from "./ship-draft-ops";

export const PREFAB_CONSTRUCTION_REVISION = "prefab-construction-1" as const;
export const PREFAB_DECK_ID = "deck-0";
const U = 32; // layout units per metre

export interface PrefabConstructionBinding {
  schema: typeof SHIP_PREFAB_SCHEMA;
  revision: typeof PREFAB_CONSTRUCTION_REVISION;
  /** Component catalog revision the prefab was validated against. */
  catalog: string;
  document: ShipPrefabDocumentV1;
  /** Validated under-floor service pipe/conduit runs. Omitted when empty to preserve legacy hashes. */
  servicePipes?: ShipServicePipe[];
  /** Validated room furnishing placements (zero auto-decor). Omitted when empty to preserve legacy hashes. */
  furnishings?: ShipDraftFurnishing[];
}

export type PrefabConstructionDocument = ConstructionDocument & {
  prefab: PrefabConstructionBinding;
};

export function isPrefabConstruction(
  doc: unknown,
): doc is PrefabConstructionDocument {
  return (
    !!doc &&
    typeof doc === "object" &&
    "prefab" in doc &&
    !!(doc as { prefab?: unknown }).prefab
  );
}

/** Prefab plan metres -> layout units (ship-local game frame). */
export function prefabToLayout(doc: ShipPrefabDocumentV1): (p: Pt) => Point {
  const [ox, oy] = prefabOrigin(doc);
  return ([px, py]) => {
    const gx = -(py - oy) * U;
    const gy = (px - ox) * U;
    if (!Number.isInteger(gx) || !Number.isInteger(gy))
      throw Error("Prefab geometry leaves the 1/32 m lattice");
    return [gx + 0, gy + 0];
  };
}

/** Prefab plan metres -> ship-local game metres (x starboard, y fore), for stations and actuators. */
export function prefabToShipMetres(
  doc: ShipPrefabDocumentV1,
): (p: Pt) => [number, number] {
  const [ox, oy] = prefabOrigin(doc);
  return ([px, py]) => [-(py - oy) + 0, px - ox + 0];
}

const key = (a: Point, b: Point) => {
  const [p, q] =
    a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
  return `${p[0]},${p[1]}|${q[0]},${q[1]}`;
};

/** Derive the walkable layout across all declared decks. Pure and deterministic.
 * Single-deck ships keep exact legacy deck-0 IDs and ceiling so pinned hashes never drift. */
export function prefabLayout(
  doc: ShipPrefabDocumentV1,
  catalog?: PrefabComponentCatalog,
): LayoutDocument {
  const toL = prefabToLayout(doc);
  const sortedDecks = [...doc.decks].sort((a, b) => a.index - b.index);
  const maxDeckIndex = sortedDecks[sortedDecks.length - 1]?.index ?? 0;
  const decks: LayoutDocument["decks"] = [];
  const tiles: FloorTile[] = [];
  const partitions: Partition[] = [];
  const openings: Opening[] = [];
  const rooms: LayoutRoom[] = [];
  const deckPitchUnits = G.deck.pitchTexels * 2;

  for (const deckSpec of sortedDecks) {
    const deckIndex = deckSpec.index;
    const deckId = deckIndex === 0 ? PREFAB_DECK_ID : `deck-${deckIndex}`;
    const idPrefix = deckIndex === 0 ? "" : `d${deckIndex}-`;
    decks.push({
      id: deckId,
      name:
        deckSpec.name ??
        (deckIndex === 0 ? "Main deck" : `Deck ${deckIndex + 1}`),
      order: deckIndex,
      elevation: deckIndex * deckPitchUnits,
      ceiling: deckIndex === 0 ? 96 : deckPitchUnits,
      roof: deckIndex === maxDeckIndex,
      holes: [],
    });
    const interior = deriveInterior(doc, deckIndex, catalog);
    // Floors: full cells only (partial hull-edge cells stay unwalkable), merged 2x2 per room.
    const full = interior.floors.filter((f) => !f.partial);
    const roomOf = new Map(
      full.map((f) => [`${f.cell[0]},${f.cell[1]}`, f.room]),
    );
    const fragments = new Set(
      full.filter((f) => f.extentM).map((f) => `${f.cell[0]},${f.cell[1]}`),
    );
    const used = new Set<string>();
    const deckTiles: FloorTile[] = [];
    const tileRoom = new Map<string, string>();
    const merged = new Map<string, { x: number; y: number }>();
    const cells = [...full].sort(
      (a, b) => a.cell[0] - b.cell[0] || a.cell[1] - b.cell[1],
    );
    const cellPoly = (x: number, y: number, w: number, h: number): Point[] => {
      const corners: Pt[] = [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
      ];
      return corners.map(toL);
    };
    for (const f of cells) {
      const [x, y] = f.cell;
      const k = `${x},${y}`;
      if (used.has(k)) continue;
      const block = [`${x + 1},${y}`, `${x},${y + 1}`, `${x + 1},${y + 1}`];
      const big =
        !f.extentM &&
        block.every(
          (c) => roomOf.get(c) === f.room && !used.has(c) && !fragments.has(c),
        );
      const id = `${idPrefix}floor-${x}-${y}`;
      const size = big ? 2 : 1;
      for (let a = 0; a < size; a++)
        for (let b = 0; b < size; b++) used.add(`${x + a},${y + b}`);
      const tile: FloorTile = {
        id,
        deckId,
        shape: "rectangle",
        revision: SHAPE_REVISION,
        vertices: cellPoly(
          x,
          y,
          f.extentM?.[0] ?? size,
          f.extentM?.[1] ?? size,
        ),
        material: `prefab.${f.kind}`,
      };
      deckTiles.push(tile);
      tiles.push(tile);
      tileRoom.set(id, f.room);
      if (big) merged.set(id, { x, y });
    }
    // Partitions: maximal collinear runs of interior walls and door spans (between two floor tiles).
    type Seg = {
      a: Pt;
      b: Pt;
      seal: Partition["seal"];
      door?: { id: string; kind: Opening["kind"]; clearWidthM?: number };
    };
    const segs: Seg[] = [];
    const walkable = new Set(full.map((f) => `${f.cell[0]},${f.cell[1]}`));
    const bothSidesFloor = (a: Pt, b: Pt) => {
      if (isWayfarerAccessProfile(doc) || isWayfarerHullAccessProfile(doc)) {
        const dx = b[0] - a[0],
          dy = b[1] - a[1],
          length = Math.hypot(dx, dy);
        const center: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        return [-1, 1].every((side) => {
          const x = center[0] - ((side * dy) / length) * 0.02;
          const y = center[1] + ((side * dx) / length) * 0.02;
          return full.some(
            (f) =>
              x >= f.cell[0] &&
              x <= f.cell[0] + (f.extentM?.[0] ?? 1) &&
              y >= f.cell[1] &&
              y <= f.cell[1] + (f.extentM?.[1] ?? 1),
          );
        });
      }
      const horizontal = a[1] === b[1];
      const x = Math.min(a[0], b[0]);
      const y = Math.min(a[1], b[1]);
      return horizontal
        ? walkable.has(`${x},${y}`) && walkable.has(`${x},${y - 1}`)
        : walkable.has(`${x},${y}`) && walkable.has(`${x - 1},${y}`);
    };
    for (const w of interior.partitions) {
      if (isWayfarerAccessProfile(doc) || isWayfarerHullAccessProfile(doc)) {
        const length = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
        const count = Math.round(length * 2);
        for (let i = 0; i < count; i++) {
          const point = (t: number): Pt => [
            w.a[0] + ((w.b[0] - w.a[0]) * t) / count,
            w.a[1] + ((w.b[1] - w.a[1]) * t) / count,
          ];
          const a = point(i),
            b = point(i + 1);
          if (bothSidesFloor(a, b))
            segs.push({
              a,
              b,
              seal: w.type === "wall.half" ? "open-divider" : "design-sealed",
            });
        }
        continue;
      }
      if (!bothSidesFloor(w.a, w.b)) continue;
      segs.push({
        a: w.a,
        b: w.b,
        seal: w.type === "wall.half" ? "open-divider" : "design-sealed",
      });
    }
    for (const d of interior.doors) {
      if (d.exterior) continue;
      const L = Math.round(Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]));
      const dir: Pt = [(d.b[0] - d.a[0]) / L, (d.b[1] - d.a[1]) / L];
      for (let u = 0; u < L; u++) {
        const a: Pt = [d.a[0] + dir[0] * u, d.a[1] + dir[1] * u];
        const b: Pt = [a[0] + dir[0], a[1] + dir[1]];
        if (bothSidesFloor(a, b))
          segs.push({
            a,
            b,
            seal: "design-sealed",
            door: {
              id: d.id,
              kind: d.type === "door.airlock" ? "airlock" : "door",
              clearWidthM: d.clearWidthM,
            },
          });
      }
    }
    // Group unit segments into maximal straight runs on each lattice line.
    const lines = new Map<string, Seg[]>();
    for (const s of segs) {
      const horizontal = s.a[1] === s.b[1];
      const k = horizontal ? `h${s.a[1]}` : `v${s.a[0]}`;
      if (!lines.has(k)) lines.set(k, []);
      lines.get(k)!.push(s);
    }
    for (const [lineKey, list] of [...lines.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const horizontal = lineKey.startsWith("h");
      const along = (p: Pt) => (horizontal ? p[0] : p[1]);
      list.sort(
        (m, n) =>
          Math.min(along(m.a), along(m.b)) - Math.min(along(n.a), along(n.b)),
      );
      let run: Seg[] = [];
      const flush = () => {
        if (!run.length) return;
        const lo = Math.min(
          ...run.map((s) => Math.min(along(s.a), along(s.b))),
        );
        const hi = Math.max(
          ...run.map((s) => Math.max(along(s.a), along(s.b))),
        );
        const fixed = horizontal ? run[0].a[1] : run[0].a[0];
        const A: Pt = horizontal ? [lo, fixed] : [fixed, lo];
        const B: Pt = horizontal ? [hi, fixed] : [fixed, hi];
        const id = `${idPrefix}partition-${lineKey}-${lo}`;
        partitions.push({
          id,
          deckId,
          a: toL(A),
          b: toL(B),
          seal: run[0].seal,
        });
        const doors = new Map<
          string,
          {
            kind: Opening["kind"];
            lo: number;
            hi: number;
            clearWidthM?: number;
          }
        >();
        for (const s of run)
          if (s.door) {
            const d = doors.get(s.door.id) ?? {
              kind: s.door.kind,
              lo: Infinity,
              hi: -Infinity,
              clearWidthM: s.door.clearWidthM,
            };
            d.lo = Math.min(d.lo, along(s.a), along(s.b));
            d.hi = Math.max(d.hi, along(s.a), along(s.b));
            doors.set(s.door.id, d);
          }
        for (const [doorId, d] of [...doors.entries()].sort(([a], [b]) =>
          a.localeCompare(b),
        )) {
          const a: Pt = horizontal ? [d.lo, fixed] : [fixed, d.lo];
          const b: Pt = horizontal ? [d.hi, fixed] : [fixed, d.hi];
          // Keep a jamb inside each end: 1.5 m clear in a double door, 0.75 m in a single one.
          const pa = toL(a);
          const pb = toL(b);
          const inset = (p: Point, q: Point): [Point, Point] => {
            const span = Math.hypot(q[0] - p[0], q[1] - p[1]);
            const jamb =
              d.clearWidthM === undefined
                ? doorJambM(span / U) * U
                : Math.ceil((span - Math.floor(d.clearWidthM * U)) / 2);
            const dx = Math.sign(q[0] - p[0]) * jamb;
            const dy = Math.sign(q[1] - p[1]) * jamb;
            return [
              [p[0] + dx, p[1] + dy],
              [q[0] - dx, q[1] - dy],
            ];
          };
          const [oa, ob] = inset(pa, pb);
          // Passages until prefab door leaves have game-player door state; the sealed-door
          // intent stays in the prefab document for the pressure compiler.
          void d.kind;
          openings.push({
            id: `opening-${doorId}`,
            deckId,
            partitionId: id,
            a: oa,
            b: ob,
            kind: "passage",
            clearance: 16,
            sill: 0,
          });
        }
        run = [];
      };
      for (const s of list) {
        const prev = run[run.length - 1];
        const contiguous =
          prev &&
          Math.max(along(prev.a), along(prev.b)) ===
            Math.min(along(s.a), along(s.b)) &&
          prev.seal === s.seal;
        if (!contiguous) flush();
        run.push(s);
      }
      flush();
    }
    // A wall needs a tile corner at each end. Where one ends halfway along merged tiles, those
    // become single cells again. Ships without such a wall keep their exact tiles.
    const corners = new Set(
      deckTiles.flatMap((t) => t.vertices.map((v) => v.join())),
    );
    for (const end of partitions
      .filter((p) => p.deckId === deckId)
      .flatMap((p) => [p.a, p.b])) {
      if (corners.has(end.join())) continue;
      for (const [id, { x, y }] of merged) {
        const middles = [
          [x + 1, y],
          [x + 2, y + 1],
          [x + 1, y + 2],
          [x, y + 1],
        ] as Pt[];
        if (!middles.some((m) => toL(m).join() === end.join())) continue;
        merged.delete(id);
        const tile = deckTiles.find((t) => t.id === id)!;
        const parts = [
          [x, y],
          [x, y + 1],
          [x + 1, y],
          [x + 1, y + 1],
        ].map(([cx, cy]) => ({
          ...tile,
          id: `${idPrefix}floor-${cx}-${cy}`,
          vertices: cellPoly(cx, cy, 1, 1),
        }));
        deckTiles.splice(deckTiles.indexOf(tile), 1, ...parts);
        tiles.splice(tiles.indexOf(tile), 1, ...parts);
        for (const part of parts) tileRoom.set(part.id, tileRoom.get(id)!);
      }
    }
    // Rooms: explicit tile areas on this deck, seed at the first tile's centre.
    for (const r of doc.rooms) {
      if (r.deck !== deckIndex) continue;
      const own = deckTiles
        .filter((t) => tileRoom.get(t.id) === r.id)
        .sort((a, b) => a.id.localeCompare(b.id));
      if (!own.length) continue;
      const v = own[0].vertices;
      const seed: Point = [
        Math.round(v.reduce((s, p) => s + p[0], 0) / v.length),
        Math.round(v.reduce((s, p) => s + p[1], 0) / v.length),
      ];
      rooms.push({
        id: `room-${r.id}`,
        deckId,
        name: r.label,
        type: r.type,
        seed,
        boundaryIds: [],
        tileIds: own.map((t) => t.id),
        access: "crew",
        floorTheme: G.roomTypes[r.type].floor,
        wallTheme: doc.theme,
      });
    }
  }
  return {
    schema: LAYOUT_SCHEMA,
    compiler: LAYOUT_COMPILER,
    id: `prefab.${doc.id}`,
    name: doc.name,
    kind: "ship",
    dependencies: [{ id: "floor-shapes", revision: SHAPE_REVISION }],
    source: null,
    playableDeckId: PREFAB_DECK_ID,
    decks,
    tiles,
    partitions,
    openings,
    rooms,
    fittings: [],
    routes: [],
    nodes: [],
    appearance: {
      primary: "#9e9c99",
      accent: "#6b0c12",
      kit: `ship-kit/${doc.theme}`,
    },
    legacy: null,
  };
}

/** Wrap a prefab for the construction reducers (save draft -> publish blueprint -> spawn). */
export function prefabConstructionDocument(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  options?: ValidateShipPrefabOptions,
  extensions?: ShipDraftExtensions,
): PrefabConstructionDocument {
  const prefab = readShipPrefab(JSON.parse(canonicalShipPrefabJson(doc)));
  const errors = validateShipPrefab(prefab, catalog, options).filter(
    (i) => i.severity === "error",
  );
  if (errors.length)
    throw Error(
      `Prefab ${prefab.id} is invalid: ${errors.map((e) => e.code).join(", ")}`,
    );
  const servicePipes =
    extensions?.servicePipes && extensions.servicePipes.length
      ? validateShipServicePipes(prefab, extensions.servicePipes)
      : undefined;
  const furnishings =
    extensions?.furnishings && extensions.furnishings.length
      ? validateShipDraftFurnishings(prefab, extensions.furnishings, catalog)
      : undefined;
  const layout = prefabLayout(prefab, catalog);
  const bound = bindConstructionLayout(layout);
  const clips = wayfarerNativeSupportBindings(prefab, layout);
  bound.document.floors.push(...clips);
  const clippedIds = new Set(clips.map((floor) => floor.id));
  bound.unmatched = bound.unmatched.filter((id) => !clippedIds.has(id));
  if (bound.unmatched.length)
    throw Error(
      `Prefab floors without a native interface: ${bound.unmatched.join(", ")}`,
    );
  // Spawn & approach safety guard for playable-deck draft furnishings: never admit a draft
  // whose deck-0 furnishings block the preferred pilot-approach spawn or leave no safe 0.3 m stand.
  if (furnishings?.some((f) => f.deckIndex === 0)) {
    const baseFrame = resolveDeckCollision(
      compileDeckCollision(layout, PREFAB_DECK_ID, {
        shipId: `prefab.${prefab.id}`,
        perimeterHalfWidthM: 0,
        partitionHalfWidthM: 0,
        obstacles: prefabDeckObstacles(prefab, catalog, {}, 0),
      }),
      [],
    );
    const furnishedFrame = resolveDeckCollision(
      compileDeckCollision(layout, PREFAB_DECK_ID, {
        shipId: `prefab.${prefab.id}`,
        perimeterHalfWidthM: 0,
        partitionHalfWidthM: 0,
        obstacles: prefabDeckObstacles(prefab, catalog, {}, 0, furnishings),
      }),
      [],
    );
    const preferred = prefabConstructionSpawnPreference(
      {
        prefab: { document: prefab, catalog: catalog.revision },
        layout,
      },
      PREFAB_DECK_ID,
    );
    for (const point of preferred) {
      const loc = {
        shipId: furnishedFrame.shipId,
        deckId: furnishedFrame.deckId,
        position: point,
      };
      if (
        canOccupyDeck(baseFrame, loc, 0.3) &&
        !canOccupyDeck(furnishedFrame, loc, 0.3)
      )
        throw Error(
          "Draft furnishings block the playable deck preferred spawn clearance",
        );
    }
    const hasStandingSpot =
      preferred.some((point) =>
        canOccupyDeck(
          furnishedFrame,
          {
            shipId: furnishedFrame.shipId,
            deckId: furnishedFrame.deckId,
            position: point,
          },
          0.3,
        ),
      ) ||
      furnishedFrame.floors.some((polygon) => {
        const cx = polygon.reduce((sum, p) => sum + p[0], 0) / polygon.length;
        const cy = polygon.reduce((sum, p) => sum + p[1], 0) / polygon.length;
        if (
          canOccupyDeck(
            furnishedFrame,
            {
              shipId: furnishedFrame.shipId,
              deckId: furnishedFrame.deckId,
              position: [cx, cy],
            },
            0.3,
          )
        )
          return true;
        const minX = Math.min(...polygon.map((p) => p[0]));
        const maxX = Math.max(...polygon.map((p) => p[0]));
        const minY = Math.min(...polygon.map((p) => p[1]));
        const maxY = Math.max(...polygon.map((p) => p[1]));
        for (const fx of [0.25, 0.5, 0.75])
          for (const fy of [0.25, 0.5, 0.75])
            if (
              canOccupyDeck(
                furnishedFrame,
                {
                  shipId: furnishedFrame.shipId,
                  deckId: furnishedFrame.deckId,
                  position: [
                    minX + (maxX - minX) * fx,
                    minY + (maxY - minY) * fy,
                  ],
                },
                0.3,
              )
            )
              return true;
        return false;
      });
    if (!hasStandingSpot)
      throw Error(
        "Draft furnishings leave no safe standing spawn on the playable deck",
      );
  }
  return {
    ...bound.document,
    schema: CONSTRUCTION_SCHEMA,
    compiler: CONSTRUCTION_COMPILER,
    prefab: {
      schema: SHIP_PREFAB_SCHEMA,
      revision: PREFAB_CONSTRUCTION_REVISION,
      catalog: catalog.revision,
      document: prefab,
      ...(servicePipes ? { servicePipes } : {}),
      ...(furnishings ? { furnishings } : {}),
    },
  };
}

/**
 * Admission check used by `readConstructionDraft`: the prefab parses strictly, is valid
 * against the named catalog revision, and the layout/floors equal their derivation.
 */
export function verifyPrefabConstruction(
  input: ConstructionDocument & { prefab?: unknown },
  catalog: PrefabComponentCatalog,
  options?: ValidateShipPrefabOptions,
): ShipPrefabDocumentV1 {
  const binding = input.prefab as Record<string, unknown> | undefined;
  if (!binding || typeof binding !== "object" || Array.isArray(binding))
    throw Error("Invalid prefab binding");
  const allowedBindingKeys = new Set([
    "catalog",
    "document",
    "revision",
    "schema",
    "servicePipes",
    "furnishings",
  ]);
  if (
    Object.keys(binding).some((k) => !allowedBindingKeys.has(k)) ||
    binding.schema !== SHIP_PREFAB_SCHEMA ||
    binding.revision !== PREFAB_CONSTRUCTION_REVISION ||
    !("catalog" in binding) ||
    !("document" in binding)
  )
    throw Error("Unsupported prefab binding");
  if (binding.catalog !== catalog.revision)
    throw Error("Prefab component catalog revision mismatch");
  const extensions: ShipDraftExtensions = {
    ...(binding.servicePipes !== undefined
      ? { servicePipes: binding.servicePipes as ShipServicePipe[] }
      : {}),
    ...(binding.furnishings !== undefined
      ? { furnishings: binding.furnishings as ShipDraftFurnishing[] }
      : {}),
  };
  const expected = prefabConstructionDocument(
    readShipPrefab(binding.document),
    catalog,
    options,
    extensions,
  );
  const layoutOk =
    stableStringify(expected.layout) === stableStringify(input.layout);
  const floorsOk =
    stableStringify(expected.floors) === stableStringify(input.floors);
  const bindingOk =
    stableStringify(expected.prefab) === stableStringify(binding);
  const otherKeys = Object.keys(input).filter(
    (k) =>
      ![
        "schema",
        "compiler",
        "layout",
        "floorKit",
        "floors",
        "prefab",
      ].includes(k),
  );
  if (!layoutOk || !floorsOk || !bindingOk || otherKeys.length)
    throw Error("Prefab layout differs from its grammar derivation");
  return expected.prefab.document;
}

/**
 * Invert a spawned instance's identity map (source id -> instance id) so admission can
 * compare the instance against its grammar derivation. The map must be injective and
 * cover every remapped id; `layout.source` returns to null as in the source document.
 */
export function restorePrefabSourceIdentities(
  doc: PrefabConstructionDocument,
  identities: unknown,
): PrefabConstructionDocument {
  if (
    !identities ||
    typeof identities !== "object" ||
    Array.isArray(identities)
  )
    throw Error("Invalid prefab identity map");
  const entries = Object.entries(identities as Record<string, unknown>);
  if (entries.length > 16384) throw Error("Prefab identity map exceeds budget");
  const back = new Map<string, string>();
  for (const [source, instance] of entries) {
    if (typeof instance !== "string" || back.has(instance))
      throw Error("Prefab identity map must be injective");
    back.set(instance, source);
  }
  const src = (id: string) => {
    const v = back.get(id);
    if (v === undefined)
      throw Error("Prefab instance id without a source identity");
    return v;
  };
  const { identities: _drop, ...binding } =
    doc.prefab as PrefabConstructionBinding & { identities?: unknown };
  const layout = doc.layout;
  if (layout.source === null)
    throw Error("Prefab identity map only applies to spawned instances");
  const playableSource = src(layout.playableDeckId);
  const restoredDecks = layout.decks.map((d) => ({
    ...d,
    id: src(d.id),
    holes: d.holes.map((h) => ({ ...h, id: src(h.id) })),
  }));
  if (!restoredDecks.some((d) => d.id === playableSource))
    throw Error("Prefab playable deck id without a declared source deck");
  const restored: PrefabConstructionDocument = {
    ...doc,
    prefab: binding,
    layout: {
      ...layout,
      id: src(layout.id),
      source: null,
      playableDeckId: PREFAB_DECK_ID,
      decks: restoredDecks,
      tiles: layout.tiles.map((t) => ({
        ...t,
        id: src(t.id),
        deckId: src(t.deckId),
      })),
      partitions: layout.partitions.map((p) => ({
        ...p,
        id: src(p.id),
        deckId: src(p.deckId),
      })),
      openings: layout.openings.map((o) => ({
        ...o,
        id: src(o.id),
        deckId: src(o.deckId),
        partitionId: src(o.partitionId),
      })),
      rooms: layout.rooms.map((r) => ({
        ...r,
        id: src(r.id),
        deckId: src(r.deckId),
        boundaryIds: r.boundaryIds.map(src),
        ...(r.tileIds ? { tileIds: r.tileIds.map(src) } : {}),
      })),
    },
    floors: doc.floors.map((f) => ({
      ...f,
      id: src(f.id),
      deckId: src(f.deckId),
    })),
  };
  if (
    layout.fittings.length ||
    layout.nodes.length ||
    layout.routes.length ||
    layout.assembly ||
    layout.structure
  )
    throw Error("Prefab instances carry no fittings, routes or assemblies");
  return restored;
}

/**
 * The same document with the ids of a ship that exists: a changed design drawn in the place of that
 * ship. Only the ship and its main deck are renamed; every other id stays the one of the design.
 */
export function prefabDocumentAsShip(
  doc: PrefabConstructionDocument,
  shipId: string,
  deckId: string,
): PrefabConstructionDocument {
  const { layout } = doc,
    main = layout.playableDeckId,
    deck = (id: string) => (id === main ? deckId : id),
    onDeck = <T extends { deckId: string }>(item: T): T => ({
      ...item,
      deckId: deck(item.deckId),
    }),
    kept = [
      ...layout.decks.flatMap((d) => [d.id, ...d.holes.map((h) => h.id)]),
      ...[layout.tiles, layout.partitions, layout.openings, layout.rooms]
        .flat()
        .map(({ id }) => id),
    ],
    prefab: PrefabConstructionBinding & { identities: object } = {
      ...doc.prefab,
      identities: {
        ...Object.fromEntries(kept.map((id) => [id, id])),
        ...{ [main]: deckId, [layout.id]: shipId },
      },
    };
  return {
    ...doc,
    prefab,
    layout: {
      ...layout,
      id: shipId,
      source: {
        blueprintId: layout.id,
        // No published revision: a design on the bench.
        blueprintRevision: "0".repeat(64),
      },
      playableDeckId: deckId,
      decks: layout.decks.map((d) => ({ ...d, id: deck(d.id) })),
      tiles: layout.tiles.map(onDeck),
      partitions: layout.partitions.map(onDeck),
      openings: layout.openings.map(onDeck),
      rooms: layout.rooms.map(onDeck),
    },
    floors: doc.floors.map(onDeck),
  };
}

/** Walking frame of a prefab deck with its furniture/module and persisted draft furnishing obstacles (ship-local metres). */
export function prefabWalkFrame(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  furnishings: FurnishingOverrides = {},
  draftFurnishings: readonly ShipDraftFurnishing[] = [],
  deck = 0,
): DeckCollisionFrame {
  const deckId = deck === 0 ? PREFAB_DECK_ID : `deck-${deck}`;
  return resolveDeckCollision(
    compileDeckCollision(prefabLayout(doc, catalog), deckId, {
      shipId: `prefab.${doc.id}`,
      perimeterHalfWidthM: 0,
      partitionHalfWidthM: 0,
      obstacles: prefabDeckObstacles(
        doc,
        catalog,
        furnishings,
        deck,
        draftFurnishings,
      ),
    }),
    [],
  );
}

/**
 * Walking waypoints (ship-local game metres) from `from` to `to` around walls and furniture:
 * A* over a 0.025 m lattice of positions a slightly padded body can occupy, each step checked by
 * the authoritative swept-circle test, then string-pulled so every leg is a clear straight walk.
 * Used by smoke tests and future NPC/crew routing; presentation and authority unaffected.
 */
export function prefabWalkRoute(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  from: readonly [number, number],
  to: readonly [number, number],
  radiusM = 0.3,
  furnishings: FurnishingOverrides = {},
  draftFurnishings: readonly ShipDraftFurnishing[] = [],
  deck = 0,
): [number, number][] {
  const frame = prefabWalkFrame(
    doc,
    catalog,
    furnishings,
    draftFurnishings,
    deck,
  );
  return walkRouteOnDeck(frame, from, to, radiusM, 0.025);
}

/** Route against a resolved deck, including fitted machinery. A server caller
 * can use a coarser lattice and limit the search to a short local detour. */
type WalkLattice = {
  x0: number;
  y0: number;
  nx: number;
  ny: number;
  /** 0 = unknown, 1 = blocked, 2 = free */
  cells: Uint8Array;
};
const walkLattices = new WeakMap<
  DeckCollisionFrame,
  Map<string, WalkLattice>
>();

function walkLatticeFor(
  frame: DeckCollisionFrame,
  radiusM: number,
  step: number,
): WalkLattice {
  let bySpec = walkLattices.get(frame);
  if (!bySpec) {
    bySpec = new Map();
    walkLattices.set(frame, bySpec);
  }
  const key = `${radiusM}:${step}`;
  let lattice = bySpec.get(key);
  if (!lattice) {
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const poly of frame.floors)
      for (const [x, y] of poly) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    const x0 = Math.floor(minX / step) * step;
    const y0 = Math.floor(minY / step) * step;
    const nx = Math.ceil((maxX - x0) / step) + 1;
    const ny = Math.ceil((maxY - y0) / step) + 1;
    lattice = { x0, y0, nx, ny, cells: new Uint8Array(nx * ny) };
    bySpec.set(key, lattice);
  }
  return lattice;
}

export function walkRouteOnDeck(
  frame: DeckCollisionFrame,
  from: readonly [number, number],
  to: readonly [number, number],
  radiusM: number,
  step: number,
  limit = Infinity,
): [number, number][] {
  const pad = radiusM + 0.002;
  const loc = (p: readonly [number, number]) => ({
    shipId: frame.shipId,
    deckId: frame.deckId,
    position: [p[0], p[1]] as [number, number],
  });
  const clear = (
    a: readonly [number, number],
    b: readonly [number, number],
  ) => {
    if (!canOccupyDeck(frame, loc(a), radiusM)) return false;
    const r = sweepDeckCircle(
      frame,
      loc(a),
      [b[0] - a[0], b[1] - a[1]],
      radiusM,
    );
    return Math.hypot(r.position[0] - b[0], r.position[1] - b[1]) < 1e-6;
  };
  if (!canOccupyDeck(frame, loc(from), radiusM))
    throw Error("Route start is not a standing position");
  if (!canOccupyDeck(frame, loc(to), radiusM))
    throw Error("Route goal is not a standing position");
  if (clear(from, to)) return [[to[0], to[1]]];
  const { x0, y0, nx, ny, cells } = walkLatticeFor(frame, radiusM, step);
  const at = (i: number): [number, number] => [
    x0 + (i % nx) * step,
    y0 + Math.floor(i / nx) * step,
  ];
  const isFree = (i: number) => {
    const cached = cells[i];
    if (cached) return cached === 2;
    const ok = canOccupyDeck(frame, loc(at(i)), pad);
    cells[i] = ok ? 2 : 1;
    return ok;
  };
  const nearest = (p: readonly [number, number]) => {
    const cx = Math.round((p[0] - x0) / step);
    const cy = Math.round((p[1] - y0) / step);
    let best: number | undefined;
    let bestD = Infinity;
    const reach = Math.ceil(0.4 / step);
    for (let dy = -reach; dy <= reach; dy++)
      for (let dx = -reach; dx <= reach; dx++) {
        const gx = cx + dx;
        const gy = cy + dy;
        if (gx < 0 || gy < 0 || gx >= nx || gy >= ny) continue;
        const i = gy * nx + gx;
        const d = Math.hypot(at(i)[0] - p[0], at(i)[1] - p[1]);
        if (d < bestD && isFree(i) && clear(p, at(i))) {
          best = i;
          bestD = d;
        }
      }
    if (best === undefined)
      throw Error("Route endpoint has no clear lattice node");
    return best;
  };
  const start = nearest(from);
  const goal = nearest(to);
  const g = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, number>();
  // Binary min-heap on f = g + h.
  const heap: { i: number; f: number }[] = [];
  const push = (e: { i: number; f: number }) => {
    heap.push(e);
    for (let c = heap.length - 1; c > 0;) {
      const p = (c - 1) >> 1;
      if (heap[p].f <= heap[c].f) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      c = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let p = 0; ;) {
        const l = 2 * p + 1;
        const r = l + 1;
        let m = p;
        if (l < heap.length && heap[l].f < heap[m].f) m = l;
        if (r < heap.length && heap[r].f < heap[m].f) m = r;
        if (m === p) break;
        [heap[p], heap[m]] = [heap[m], heap[p]];
        p = m;
      }
    }
    return top;
  };
  push({ i: start, f: 0 });
  const done = new Set<number>();
  const h = (i: number) =>
    Math.hypot(at(i)[0] - at(goal)[0], at(i)[1] - at(goal)[1]);
  while (heap.length && done.size < limit) {
    const { i } = pop();
    if (i === goal) break;
    if (done.has(i)) continue;
    done.add(i);
    const gx = i % nx;
    const gy = Math.floor(i / nx);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      const ax = gx + dx;
      const ay = gy + dy;
      if (ax < 0 || ay < 0 || ax >= nx || ay >= ny) continue;
      const j = ay * nx + ax;
      if (done.has(j) || !isFree(j)) continue;
      if (dx && dy && (!isFree(gy * nx + ax) || !isFree(ay * nx + gx)))
        continue;
      const cost = (g.get(i) ?? 0) + Math.hypot(dx, dy) * step;
      if (cost >= (g.get(j) ?? Infinity)) continue;
      g.set(j, cost);
      prev.set(j, i);
      push({ i: j, f: cost + h(j) });
    }
  }
  if (!g.has(goal)) throw Error("No walkable route between the points");
  const path: [number, number][] = [];
  for (let i: number | undefined = goal; i !== undefined; i = prev.get(i))
    path.unshift(at(i));
  path.push([to[0], to[1]]);
  // String-pull: from each anchor, jump to the furthest point still reachable in a straight line.
  const out: [number, number][] = [];
  let cur: readonly [number, number] = from;
  let k = 0;
  while (k < path.length) {
    let far = k;
    for (let j = path.length - 1; j > k; j--)
      if (clear(cur, path[j])) {
        far = j;
        break;
      }
    if (far === k && !clear(cur, path[far]))
      throw Error("Route crosses a deck obstruction");
    out.push(path[far]);
    cur = path[far];
    k = far + 1;
  }
  return out.map(([x, y]) => [
    Math.round(x * 1e6) / 1e6 + 0,
    Math.round(y * 1e6) / 1e6 + 0,
  ]);
}
