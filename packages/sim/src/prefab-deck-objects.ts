import { holdRails } from "./gantry";
import {
  isWayfarerHullAccessProfile,
  HULL_ACCESS_PHYSICAL,
  HULL_ACCESS_MODULES,
} from "@sidereal/content/hull-access-profile";
import { fleetAccessPhysicalGeometry } from "@sidereal/content/prefabs";
import {
  effectiveWayfarerObjects,
  type FurnishingOverrides,
} from "@sidereal/content/wayfarer-furnishings";
import {
  isWayfarerAccessProfile,
  wayfarerAccessObjects,
  WAYFARER_ACCESS_PHYSICAL,
  WAYFARER_ACCESS_MODULES,
} from "@sidereal/content/wayfarer-access-profile";
import {
  isWayfarerGameplay,
  WAYFARER_GAMEPLAY_OBJECTS,
  WAYFARER_STORAGE_OBJECTS,
  WAYFARER_BED_OBJECTS,
  wayfarerStorageDesign,
  wayfarerConsoleFootprints,
} from "@sidereal/content/wayfarer-authored-gameplay";
/**
 * Placed objects of a prefab ship, derived from its grammar data and the component catalog:
 * interior modules (reactor, bunk, consoles...), room furniture sockets (lockers, crates...),
 * exterior hardpoint components (drives, turrets, radiators...) and doors.
 *
 * One derivation feeds three consumers so they cannot drift apart:
 * - walking authority: `prefabDeckObstacles` (convex ship-local footprints for `compileDeckCollision`);
 * - beam authority: `prefab-beam.ts` (objects tall enough to stop a chest-height beam);
 * - inspection: object ids, catalog ids and boxes for picking and the details panel.
 *
 * Frames: plan metres (+X fore, +Y port, +Z up; z from the ship's texel datum) and ship-local game
 * metres (x starboard, y fore) via `prefabToShipMetres`. Interior components use their catalog
 * envelope (`mount.envelopeM`), not the whole-cell hardpoint rectangle; room sockets use their
 * derived footprint. Pure and deterministic.
 */
import { interiorArtQuarterTurns } from "@sidereal/content/ship-furniture";
import { G, type Pt } from "@sidereal/content/construction-grammar";
import {
  COMMAND_POST,
  PILOT_APPROACH_OFFSET_M,
  deckApproachZones,
  deriveInterior,
  mountOccupiedRects,
  placeMount,
  planRectsOverlap,
  prefabOrigin,
  prefabWakePoint,
  sharedShipPrefab,
  volumeGeometry,
  type DerivedDoor,
  type DerivedInterior,
  type MountPlacement,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  shipComponentIndex,
  shipMountRotation,
  type ShipComponentDefinition,
  type ShipMountSocket,
  type ShipVec3,
} from "@sidereal/content/ship-components";
import {
  SHIP_COMPONENT_CATALOG_ID,
  SHIP_COMPONENT_CATALOG_REVISION,
  SHIP_COMPONENT_CATALOG_REVISIONS,
  buildShipComponentCatalog,
} from "@sidereal/content/ship-components-source";
import type { DeckObstacle } from "./construction-collision";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { composedShipComponentCatalog } from "./component-catalogs";
import {
  readShipDraftFurnishing,
  shipDraftFurnishingPolygonShip,
  type ShipDraftFurnishing,
} from "./ship-draft-ops";

const TEXEL = 1 / 16;
type Rect = [number, number, number, number];
type Facing = "fore" | "aft" | "port" | "starboard";
const SOFA_DESIGN = "shipyard.equipment.lounge-sofa";
const SOFA_LONG_DEPTH_M = 1.0;
const SOFA_CHAISE_WIDTH_M = 1.0;

/** Splits an L-shaped lounge sofa's reserved box into its 1.0 m long back and chaise (#746).
 * Straight sofas (depth <= 1.0 m) keep their single box; building reservation stays unchanged. */
function loungeSofaRects(r: Rect, facing: Facing): Rect[] {
  const n: readonly [number, number] =
    facing === "fore"
      ? [1, 0]
      : facing === "aft"
        ? [-1, 0]
        : facing === "port"
          ? [0, 1]
          : [0, -1];
  const depth = n[0] ? r[2] - r[0] : r[3] - r[1];
  const width = n[0] ? r[3] - r[1] : r[2] - r[0];
  if (depth <= SOFA_LONG_DEPTH_M + 1e-6 || width <= SOFA_CHAISE_WIDTH_M + 1e-6)
    return [r];
  const cx = (r[0] + r[2]) / 2;
  const cy = (r[1] + r[3]) / 2;
  const rectOf = (x0: number, y0: number, x1: number, y1: number): Rect => {
    const pts = [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ].map(([x, y]) => [cx + n[1] * x + n[0] * y, cy - n[0] * x + n[1] * y]);
    return [
      Math.min(...pts.map((p) => p[0])),
      Math.min(...pts.map((p) => p[1])),
      Math.max(...pts.map((p) => p[0])),
      Math.max(...pts.map((p) => p[1])),
    ];
  };
  const hw = width / 2;
  const hd = depth / 2;
  return [
    rectOf(-hw, -hd, hw, -hd + SOFA_LONG_DEPTH_M),
    rectOf(hw - SOFA_CHAISE_WIDTH_M, -hd + SOFA_LONG_DEPTH_M, hw, hd),
  ];
}

export type PrefabObjectKind = "component" | "furniture" | "door";
export type PrefabObjectView = "deck" | "flight" | "both";

// A centimetre of clearance between adjacent 0.5 m cargo grid cells.
export const DECK_CRATE_WIDTH = 0.49;
export interface PrefabShipObject {
  /** Stable placed-object id within the ship: `mount:<id>`, `socket:<room>:<n>` or `door:<id>`. */
  id: string;
  kind: PrefabObjectKind;
  /** Catalog component id (mounts only); the reusable asset id, separate from `id`. */
  componentId: string | null;
  /** Art-library design id (room furniture only). */
  designId: string | null;
  /** Prefab mount / edge id. */
  sourceId: string;
  attach: "interior" | "top" | "face" | "edge" | "socket" | "door";
  room: string | null;
  /** Which dressed view shows the object (mirrors `dressShip`). */
  view: PrefabObjectView;
  /** Axis-aligned box in plan metres. */
  min: [number, number, number];
  max: [number, number, number];
  /** Blocks walking on the deck. */
  blocks: boolean;
  /** Control station the object provides (seat you sit at), if any. */
  station: string | null;
  /** Name its triangles carry in the drawn ship, where that is not `id`. */
  drawnAs?: string;
  /** The side people look at: where a locker opens, where an engine blows. */
  front?: Facing;
}
const FACINGS: readonly Facing[] = ["fore", "port", "aft", "starboard"];
const turned = (quarterTurns: number) => FACINGS[(quarterTurns + 4) % 4];
/** The quarter nearest to a direction in the plan. */
const facingOf = (x: number, y: number) =>
  turned(Math.round((Math.atan2(y, x) * 2) / Math.PI));

/** How a piece of furniture is drawn: its name in the ship, and the side people use. */
const drawnFurniture = (
  s: DerivedInterior["sockets"][number],
  index: number,
) => ({
  drawnAs: `furnishing:${s.fixture ?? `${s.room}:${index}`}`,
  front: turned(
    FACINGS.indexOf(s.facing) + interiorArtQuarterTurns(s.designId),
  ),
});

const componentIndexes = new Map<
  string,
  ReadonlyMap<string, ShipComponentDefinition>
>();
const composedIndexes = new WeakMap<
  object,
  ReadonlyMap<string, ShipComponentDefinition>
>();
const revisionPinIndexes = new Map<
  string,
  ReadonlyMap<string, ShipComponentDefinition>
>();
/**
 * Full catalog definition of a component at the prefab's catalog revision (default: current).
 * The prefab catalog adapter drops envelopes and most stats; instances spawned against an older
 * revision keep reading that revision.
 */
export function prefabComponentDefinition(
  id: string,
  catalogRevision?: string,
): ShipComponentDefinition | undefined {
  if (catalogRevision && catalogRevision.includes("+")) {
    const composed = composedShipComponentCatalog(catalogRevision);
    if (composed) {
      let index = composedIndexes.get(composed);
      if (!index) {
        index = shipComponentIndex(composed);
        composedIndexes.set(composed, index);
      }
      return index.get(id);
    }
  }
  const cacheKey = catalogRevision ?? "";
  const cached = revisionPinIndexes.get(cacheKey);
  if (cached !== undefined) return cached.get(id);
  const at = catalogRevision?.match(/@(\d+)$/);
  const revision = (
    at ? Number(at[1]) : SHIP_COMPONENT_CATALOG_REVISION
  ) as (typeof SHIP_COMPONENT_CATALOG_REVISIONS)[number];
  const key = String(revision);
  let index = componentIndexes.get(key);
  if (!index) {
    if (!SHIP_COMPONENT_CATALOG_REVISIONS.includes(revision)) return undefined;
    index = shipComponentIndex(buildShipComponentCatalog(revision));
    componentIndexes.set(key, index);
  }
  if (
    cacheKey === "" ||
    cacheKey === `${SHIP_COMPONENT_CATALOG_ID}@${revision}`
  ) {
    revisionPinIndexes.set(cacheKey, index);
  }
  return index.get(id);
}

const mul = (m: readonly (readonly number[])[], v: ShipVec3): ShipVec3 => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];

function socketOf(p: MountPlacement): ShipMountSocket {
  const a = p.mount.attach;
  return a === "face" ? (p.rear ? "rear" : "face") : a;
}

/** A point of the component's own frame in plan metres (authored frame -> socket -> placement). */
export function mountPoint(
  p: MountPlacement,
  def: ShipComponentDefinition,
  point: ShipVec3,
): [number, number, number] {
  const qt = p.quarterTurns;
  const c = [1, 0, -1, 0][qt];
  const s = [0, 1, 0, -1][qt];
  const v = mul(shipMountRotation(def.mount.frame, socketOf(p)), point);
  // Component frame at quarter turn 0: +Y forward -> plan +X (fore), +X -> plan -Y (starboard).
  const px = v[1];
  const py = -v[0];
  return [
    p.anchor[0] + c * px - s * py,
    p.anchor[1] + s * px + c * py,
    p.anchorZ * TEXEL + v[2],
  ];
}

/** Envelope box of a placed component in plan metres. */
export function mountBox(
  p: MountPlacement,
  def: ShipComponentDefinition | undefined,
): { min: [number, number, number]; max: [number, number, number] } {
  if (!def)
    return {
      min: [p.rect[0], p.rect[1], p.z[0] * TEXEL],
      max: [p.rect[2], p.rect[3], p.z[1] * TEXEL],
    };
  const [lo, hi] = def.mount.envelopeM;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const x of [lo[0], hi[0]])
    for (const y of [lo[1], hi[1]])
      for (const z of [lo[2], hi[2]]) {
        const w = mountPoint(p, def, [x, y, z]);
        for (let i = 0; i < 3; i++) {
          min[i] = Math.min(min[i], w[i]);
          max[i] = Math.max(max[i], w[i]);
        }
      }
  const round = (n: number) => Math.round(n * 1e6) / 1e6 + 0;
  return {
    min: min.map(round) as typeof min,
    max: max.map(round) as typeof max,
  };
}

function doorBox(d: DerivedDoor): {
  min: [number, number, number];
  max: [number, number, number];
} {
  const t = 0.125;
  const x0 = Math.min(d.a[0], d.b[0]);
  const x1 = Math.max(d.a[0], d.b[0]);
  const y0 = Math.min(d.a[1], d.b[1]);
  const y1 = Math.max(d.a[1], d.b[1]);
  const floor = G.deck.floorTopTexels * TEXEL;
  return {
    min: [x0 - (x0 === x1 ? t : 0), y0 - (y0 === y1 ? t : 0), floor],
    max: [x1 + (x0 === x1 ? t : 0), y1 + (y0 === y1 ? t : 0), floor + 2.2],
  };
}

const cache = new WeakMap<ShipPrefabDocumentV1, PrefabShipObject[]>();
/** What a door opening left of a wall or post, as places on the deck; none if nothing stands
 * there any more. */
export const leftByDoor = (doc: ShipPrefabDocumentV1, object: string) => {
  const physical = isWayfarerHullAccessProfile(doc)
    ? HULL_ACCESS_PHYSICAL
    : isWayfarerAccessProfile(doc)
      ? WAYFARER_ACCESS_PHYSICAL
      : undefined;
  return (
    physical?.collisionReplacements as Record<string, number[][]> | undefined
  )?.[object];
};
/** The box of an object, only as long as a door opening left it. */
function boxLeft(
  doc: ShipPrefabDocumentV1,
  o: { object: string } & Pick<PrefabShipObject, "min" | "max">,
): Pick<PrefabShipObject, "min" | "max"> {
  const left = leftByDoor(doc, o.object);
  if (!left?.length) return { min: o.min, max: o.max };
  const at = (i: number) => left.map((r) => r[i]!);
  return {
    min: [Math.min(...at(0)), Math.min(...at(1)), o.min[2]],
    max: [Math.max(...at(2)), Math.max(...at(3)), o.max[2]],
  };
}
const nativeObjects = (
  doc: ShipPrefabDocumentV1,
  furnishings: FurnishingOverrides,
) => {
  const objects = effectiveWayfarerObjects(furnishings);
  return isWayfarerAccessProfile(doc) || isWayfarerHullAccessProfile(doc)
    ? wayfarerAccessObjects(objects)
    : objects;
};

/**
 * Every placed object of the ship (deck 0). Interior components block walking unless they are the
 * pilot station itself (the seat pose stands inside the console); room furniture blocks unless it
 * is a control seat. Exterior components and doors never block deck walking.
 */
export function prefabShipObjects(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  furnishings: FurnishingOverrides = {},
): PrefabShipObject[] {
  if (isWayfarerGameplay(doc))
    return nativeObjects(doc, furnishings)
      .filter((o) => leftByDoor(doc, o.object)?.length !== 0)
      .map((o) => ({
        id:
          o.object === "Cockpit_command_station"
            ? "mount:helm"
            : `socket:${o.object}`,
        kind:
          o.object === "Cockpit_command_station"
            ? ("component" as const)
            : ("furniture" as const),
        componentId:
          o.object === "Cockpit_command_station"
            ? "console.navigation.sm"
            : null,
        designId: WAYFARER_STORAGE_OBJECTS.some((id) => id === o.object)
          ? wayfarerStorageDesign(o.object)
          : WAYFARER_BED_OBJECTS.some((id) => id === o.object)
            ? "shipyard.equipment.crew-bunk"
            : o.piece,
        sourceId: o.object === "Cockpit_command_station" ? "helm" : o.object,
        attach:
          o.object === "Cockpit_command_station"
            ? ("interior" as const)
            : ("socket" as const),
        room: o.room,
        view: "deck" as const,
        ...boxLeft(doc, o),
        blocks:
          o.max[2] > 0.3 &&
          o.min[2] < 1.9875 &&
          o.object !== "Cockpit_command_station" &&
          o.object !== "Cockpit_pilot_chair",
        station: o.object === "Cockpit_command_station" ? "pilot" : null,
        drawnAs: o.object,
        front: facingOf(
          o.footprint[3][0] - o.footprint[0][0],
          o.footprint[3][1] - o.footprint[0][1],
        ),
      }));
  if (Object.keys(furnishings).length)
    return prefabShipObjects(doc, catalog).flatMap((o) => {
      const p = furnishings[o.sourceId];
      if (!p || o.designId !== "cargo.standard.medium") return [o];
      if (p.deleted) return [];
      const offset = (v: readonly number[]): [number, number, number] => [
        v[0] + p.dx,
        v[1] + p.dy,
        v[2] + (p.lift ?? 0),
      ];
      return [
        { ...o, min: offset(o.min), max: offset(o.max), blocks: !p.lift },
      ];
    });
  const hit = cache.get(doc);
  if (hit) return hit;
  const interior = deriveInterior(doc, 0, catalog);
  const geoms = doc.volumes.map(volumeGeometry);
  const deckId = interior.volume;
  const bow = doc.volumes.some((v) => v.tiles.some((t) => t.bow));
  const station = interior.station?.at ?? null;
  const cellRoom = new Map(
    interior.floors.map((f) => [`${f.cell[0]},${f.cell[1]}`, f.room]),
  );
  const roomAt = (x: number, y: number) =>
    cellRoom.get(`${Math.floor(x)},${Math.floor(y)}`) ?? null;
  const out: PrefabShipObject[] = [];
  // Without a chair in front of it the helm console is drawn as one, and shows its other side.
  const helmChair = !interior.sockets.some(
      (s) => s.fixture && s.designId === "shipyard.equipment.pilot-seat",
    ),
    // In a command post the curved desk is the helm console.
    post = interior.sockets.findIndex((s) => s.designId === COMMAND_POST),
    desk = post >= 0 && drawnFurniture(interior.sockets[post], post);
  for (const m of doc.mounts) {
    const spec = catalog.get(m.component);
    const p = placeMount(m, spec, geoms, doc);
    const def = prefabComponentDefinition(m.component, catalog.revision);
    const box = mountBox(p, def);
    const isStation =
      m.attach === "interior" &&
      !!station &&
      station[0] >= box.min[0] - 1e-9 &&
      station[0] <= box.max[0] + 1e-9 &&
      station[1] >= box.min[1] - 1e-9 &&
      station[1] <= box.max[1] + 1e-9;
    out.push({
      id: `mount:${m.id}`,
      kind: "component",
      componentId: m.component,
      designId: null,
      sourceId: m.id,
      attach: m.attach,
      room: m.attach === "interior" ? roomAt(p.anchor[0], p.anchor[1]) : null,
      // Mirrors dressShip's view tags.
      view:
        m.attach === "interior"
          ? bow && m.component.startsWith("console.")
            ? "both"
            : "deck"
          : (m.attach === "top" && p.host === deckId) || m.attach === "edge"
            ? "flight"
            : "both",
      min: box.min,
      max: box.max,
      blocks: m.attach === "interior" && !isStation,
      station: spec?.station ?? null,
      front:
        m.attach === "interior"
          ? turned(
              p.quarterTurns +
                (helmChair && m.component === "console.navigation.sm"
                  ? 0
                  : interiorArtQuarterTurns(m.component)),
            )
          : m.attach === "face"
            ? turned(p.quarterTurns + 2)
            : undefined,
      ...(m.component === "console.navigation.sm" && desk),
    });
  }
  const floor = G.deck.floorTopTexels * TEXEL;
  const perRoom = new Map<string, number>();
  for (const [index, s] of interior.sockets.entries()) {
    const r: Rect = [
      s.at[0],
      s.at[1],
      s.at[0] + s.size[0],
      s.at[1] + s.size[1],
    ];
    // Match the fitted crate at every quarter turn. Keep the socket centre.
    if (s.designId === "cargo.standard.medium") {
      for (const axis of [0, 1]) {
        const c = (r[axis] + r[axis + 2]) / 2;
        const half = Math.min(DECK_CRATE_WIDTH, s.size[axis]) / 2;
        r[axis] = c - half;
        r[axis + 2] = c + half;
      }
    }
    const n = perRoom.get(s.room) ?? 0;
    perRoom.set(s.room, n + 1);
    out.push({
      id: `socket:${s.room}:${n}`,
      kind: "furniture",
      componentId: null,
      designId: s.designId,
      sourceId: `${s.room}:${n}`,
      attach: "socket",
      room: s.room,
      view: "deck",
      min: [r[0], r[1], floor],
      max: [
        r[2],
        r[3],
        floor +
          (s.designId === "cargo.standard.medium"
            ? 0.522
            : s.heightTexels * TEXEL),
      ],
      blocks: !s.control,
      station: s.control ? "pilot" : null,
      ...drawnFurniture(s, index),
      ...(s.designId === "cargo.standard.medium" && {
        drawnAs: `${s.room}:${n}`,
      }),
    });
  }
  for (const d of interior.doors) {
    const box = doorBox(d);
    out.push({
      id: `door:${d.id}`,
      kind: "door",
      componentId: null,
      designId: null,
      sourceId: d.id,
      attach: "door",
      room: d.rooms[0],
      view: "deck",
      min: box.min,
      max: box.max,
      blocks: false,
      station: null,
      front: d.a[0] === d.b[0] ? "fore" : "port",
    });
  }
  cache.set(doc, out);
  return out;
}

/** Clip `r` out of zone `z` along the cheapest of four half-planes; null if too little remains. */
function trimOutOf(r: Rect, z: Rect): Rect | null {
  if (!planRectsOverlap(r, z)) return r;
  const options: Rect[] = [
    [r[0], r[1], Math.min(r[2], z[0]), r[3]],
    [Math.max(r[0], z[2]), r[1], r[2], r[3]],
    [r[0], r[1], r[2], Math.min(r[3], z[1])],
    [r[0], Math.max(r[1], z[3]), r[2], r[3]],
  ].filter((o) => o[2] - o[0] >= 0.1 && o[3] - o[1] >= 0.1) as Rect[];
  if (!options.length) return null;
  const area = (o: Rect) => (o[2] - o[0]) * (o[3] - o[1]);
  return options.sort((a, b) => area(b) - area(a))[0];
}

const aboveDeck = (z: number) =>
  Math.round((z - G.deck.floorTopTexels * TEXEL) * 1e4) / 1e4;

export interface PrefabDeckBlocker {
  objectId: string;
  definitionId: string;
  /** Walking footprint in plan metres after approach-zone trimming. */
  rect: Rect;
  /** True when a door or pilot approach forced the footprint smaller than the envelope. */
  trimmed: boolean;
  /** Its top above the deck it stands on, metres. */
  topM?: number;
}

/**
 * Walking footprints of blocking objects. Authored modules that intrude on a door or pilot
 * approach zone are trimmed out of it (never sealing a door or the helm), and the trim is
 * reported so authoring can fix the layout.
 */
export function prefabDeckBlockers(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  deck = 0,
  furnishings: FurnishingOverrides = {},
): PrefabDeckBlocker[] {
  if (deck > 0) {
    const interior = deriveInterior(doc, deck, catalog);
    const cellRoom = new Set(
      interior.floors.map((f) => `${f.cell[0]},${f.cell[1]}`),
    );
    const zones = deckApproachZones(
      interior.doors,
      interior.station?.at ?? null,
      (x, y) => cellRoom.has(`${Math.floor(x)},${Math.floor(y)}`),
    );
    const out: PrefabDeckBlocker[] = [];
    const seen = new Map<string, number>();
    for (const s of interior.sockets) {
      if (s.heightTexels < 6) continue;
      const n = seen.get(s.room) ?? 0;
      seen.set(s.room, n + 1);
      const full: Rect = [
        s.at[0],
        s.at[1],
        s.at[0] + s.size[0],
        s.at[1] + s.size[1],
      ];
      const rawRects: Rect[] =
        s.designId === SOFA_DESIGN ? loungeSofaRects(full, s.facing) : [full];
      for (let i = 0; i < rawRects.length; i++) {
        const base = rawRects[i];
        let rect: Rect | null = [base[0], base[1], base[2], base[3]];
        for (const z of zones) {
          if (!rect) break;
          rect = trimOutOf(rect, z.rect);
        }
        if (!rect) continue;
        out.push({
          objectId:
            rawRects.length > 1
              ? `socket:d${deck}:${s.room}:${n}:${i}`
              : `socket:d${deck}:${s.room}:${n}`,
          definitionId: s.designId,
          rect,
          trimmed:
            rect[0] !== base[0] ||
            rect[1] !== base[1] ||
            rect[2] !== base[2] ||
            rect[3] !== base[3],
          topM: s.heightTexels * TEXEL,
        });
      }
    }
    return out;
  }
  if (isWayfarerGameplay(doc))
    return prefabShipObjects(doc, catalog)
      .filter((o) => o.blocks)
      .map((o) => ({
        objectId: o.id,
        definitionId: o.componentId ?? o.designId ?? o.kind,
        rect: [o.min[0], o.min[1], o.max[0], o.max[1]] as Rect,
        trimmed: false,
        topM: aboveDeck(o.max[2]),
      }));
  const interior = deriveInterior(doc, 0, catalog);
  const cellRoom = new Set(
    interior.floors.map((f) => `${f.cell[0]},${f.cell[1]}`),
  );
  const zones = deckApproachZones(
    interior.doors,
    interior.station?.at ?? null,
    (x, y) => cellRoom.has(`${Math.floor(x)},${Math.floor(y)}`),
  );
  const geoms = doc.volumes.map(volumeGeometry);
  const mountsById = new Map(doc.mounts.map((m) => [m.id, m]));
  const socketsById = new Map<string, (typeof interior.sockets)[number]>();
  const socketSeen = new Map<string, number>();
  for (const s of interior.sockets) {
    const n = socketSeen.get(s.room) ?? 0;
    socketSeen.set(s.room, n + 1);
    socketsById.set(`socket:${s.room}:${n}`, s);
  }
  const out: PrefabDeckBlocker[] = [];
  if (doc.rooms.some((r) => r.tallHold))
    holdRails().forEach((rect, i) =>
      out.push({
        objectId: "hold-rail-" + i,
        definitionId: "gantry.edge",
        rect,
        trimmed: false,
        topM: 4,
      }),
    );
  for (const o of prefabShipObjects(doc, catalog, furnishings)) {
    if (!o.blocks) continue;
    const mount =
      o.kind === "component" && o.attach === "interior"
        ? mountsById.get(o.sourceId)
        : undefined;
    const spec = mount ? catalog.get(mount.component) : undefined;
    const socket = o.attach === "socket" ? socketsById.get(o.id) : undefined;
    const full: Rect = [o.min[0], o.min[1], o.max[0], o.max[1]];
    const rawRects: Rect[] =
      mount && spec?.scuFootprint
        ? mountOccupiedRects(placeMount(mount, spec, geoms, doc))
        : o.designId === SOFA_DESIGN && socket
          ? loungeSofaRects(full, socket.facing)
          : [full];
    for (let i = 0; i < rawRects.length; i++) {
      const base = rawRects[i];
      let rect: Rect | null = [base[0], base[1], base[2], base[3]];
      for (const z of zones) {
        if (!rect) break;
        rect = trimOutOf(rect, z.rect);
      }
      if (!rect) continue;
      out.push({
        objectId: rawRects.length > 1 ? `${o.id}:${i}` : o.id,
        definitionId: o.componentId ?? o.designId ?? o.kind,
        rect,
        trimmed:
          rect[0] !== base[0] ||
          rect[1] !== base[1] ||
          rect[2] !== base[2] ||
          rect[3] !== base[3],
        topM: aboveDeck(o.max[2]),
      });
    }
  }
  return out;
}

/** Plan rectangle -> counter-clockwise ship-local polygon (x starboard, y fore). */
export function planRectToShip(
  doc: ShipPrefabDocumentV1,
  r: readonly [number, number, number, number],
): [number, number][] {
  const [ox, oy] = prefabOrigin(doc);
  const x0 = -(r[3] - oy) + 0;
  const x1 = -(r[1] - oy) + 0;
  const y0 = r[0] - ox + 0;
  const y1 = r[2] - ox + 0;
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}

/**
 * Exact ship-local walking obstacles for persisted `prefab.furnishings` (`ShipDraftFurnishing[]`)
 * on a given deck. Separate from Wayfarer live `ship_furnishing_state` overrides (`FurnishingOverrides`).
 */
export function shipDraftFurnishingObstacles(
  doc: ShipPrefabDocumentV1,
  draftFurnishings: readonly ShipDraftFurnishing[] = [],
  deck = 0,
): DeckObstacle[] {
  if (!draftFurnishings.length || isWayfarerGameplay(doc)) return [];
  return draftFurnishings
    .filter((f) => f.deckIndex === deck)
    .sort((a, b) =>
      a.placementId < b.placementId
        ? -1
        : a.placementId > b.placementId
          ? 1
          : 0,
    )
    .map((f) => ({
      id: `prefab-furnishing:${f.placementId}`,
      definitionId: f.objectId.slice(0, 128),
      vertices: shipDraftFurnishingPolygonShip(doc, f),
    }));
}

/** Ship-local walking obstacles for `compileDeckCollision` (definition = catalog/design id). */
export function prefabDeckObstacles(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  furnishings: FurnishingOverrides = {},
  deck = 0,
  draftFurnishings: readonly ShipDraftFurnishing[] = [],
): DeckObstacle[] {
  if (deck > 0) {
    return [
      ...prefabDeckBlockers(doc, catalog, deck).map((b) => ({
        id: `prefab-${b.objectId}`,
        definitionId: b.definitionId.slice(0, 128),
        vertices: planRectToShip(doc, b.rect),
        topM: b.topM,
      })),
      ...shipDraftFurnishingObstacles(doc, draftFurnishings, deck),
    ];
  }
  if (isWayfarerGameplay(doc)) {
    const hullAccess = isWayfarerHullAccessProfile(doc);
    const accessProfile = isWayfarerAccessProfile(doc) || hullAccess;
    const physical = hullAccess
      ? HULL_ACCESS_PHYSICAL
      : WAYFARER_ACCESS_PHYSICAL;
    const toShip = ([x, y]: readonly number[]): [number, number] => [
      -y + 0,
      x + 0,
    ];
    const obstacles: DeckObstacle[] = nativeObjects(doc, furnishings)
      .filter(
        (o) =>
          o.max[2] > 0.3 &&
          o.min[2] < 1.9875 &&
          o.object !== "Cockpit_command_station" &&
          o.object !== "Cockpit_pilot_chair",
      )
      .flatMap((o) => {
        const replacements = accessProfile
          ? (physical.collisionReplacements as Record<string, number[][]>)[
              o.object
            ]
          : undefined;
        if (replacements)
          return replacements.map((r, i) => ({
            id: `prefab-socket:${o.object}:${i}`,
            definitionId: o.piece,
            vertices: planRectToShip(doc, r as Rect),
          }));
        return [
          {
            id: `prefab-socket:${o.object}`,
            definitionId: o.piece,
            vertices: o.footprint.map(toShip),
            topM: aboveDeck(o.max[2]),
          },
        ];
      });
    if (accessProfile) {
      for (const source of physical.newBlockers)
        obstacles.push({
          id: `prefab-access:${source.id}`,
          definitionId: "wayfarer.access.bulkhead",
          vertices: planRectToShip(doc, source.rect as Rect),
        });
      for (const [object, rects] of Object.entries(
        physical.collisionReplacements,
      ))
        if (object.startsWith("WALL_near_") || object.startsWith("LINER_near_"))
          rects.forEach((r, i) =>
            obstacles.push({
              id: `prefab-access:${object}:${i}`,
              definitionId: "wayfarer.access.native-cut",
              vertices: planRectToShip(doc, r as Rect),
            }),
          );
      for (const module of hullAccess
        ? HULL_ACCESS_MODULES
        : WAYFARER_ACCESS_MODULES)
        for (const [side, y] of [
          ["outer", hullAccess ? 6.5 : 7],
          ...(!hullAccess ? [["inner", 3] as const] : []),
        ] as const) {
          const variant =
            module.id === "cargo"
              ? "cargo.4m"
              : side === "inner"
                ? "personnel.reverse"
                : "personnel";
          const sign = side === "outer" ? 1 : -1;
          for (const [i, source] of (
            physical.frameBlockers as Record<
              string,
              { id: string; min: number[]; max: number[] }[]
            >
          )[variant].entries()) {
            const corners = [source.min[0], source.max[0]].flatMap((x) =>
              [source.min[1], source.max[1]].map((dy) => [
                module.center + sign * x,
                y + sign * dy,
              ]),
            );
            obstacles.push({
              id: `prefab-access-frame:${module.id}:${side}:${i}`,
              definitionId: "wayfarer.access.frame",
              vertices: planRectToShip(doc, [
                Math.min(...corners.map((p) => p[0])),
                Math.min(...corners.map((p) => p[1])),
                Math.max(...corners.map((p) => p[0])),
                Math.max(...corners.map((p) => p[1])),
              ]),
            });
          }
        }
    }
    wayfarerConsoleFootprints().forEach((polygon, i) =>
      obstacles.push({
        id: `prefab-mount:helm:${i}`,
        definitionId: "console.navigation.sm",
        vertices: polygon.map(toShip),
      }),
    );
    // Unique baked cockpit bulkhead is not a reusable source piece. Its physical segments
    // retain the .63m door half-clearance rather than substituting a full solid envelope.
    for (const [i, r] of [
      [0, [4.42, -5.5, 5.08, -0.63]],
      [1, [4.42, 0.63, 5.08, 5.5]],
    ] as [number, Rect][])
      obstacles.push({
        id: `prefab-bulkhead:${i}`,
        definitionId: "wayfarer.bulkhead",
        vertices: planRectToShip(doc, r),
      });
    return obstacles;
  }
  const obstacles = prefabDeckBlockers(doc, catalog, 0, furnishings).map(
    (b): DeckObstacle => ({
      id: `prefab-${b.objectId}`,
      definitionId: b.definitionId.slice(0, 128),
      vertices: planRectToShip(doc, b.rect),
      topM: b.topM,
    }),
  );
  const [ox, oy] = prefabOrigin(doc);
  for (const access of fleetAccessPhysicalGeometry(doc))
    for (const solid of [...access.frame, ...access.pockets]) {
      // Headers above standing crew are presentation; jambs and leaf pockets are solid.
      if (solid.minZ >= 1.8 + 0.1875 || solid.maxZ <= 0.1875) continue;
      obstacles.push({
        id: `prefab-access:${solid.id}`,
        definitionId: "fleet.access.frame",
        vertices: solid.polygon.map(([x, y]): [number, number] => [
          -(y - oy) + 0,
          x - ox + 0,
        ]),
      });
    }
  obstacles.push(...shipDraftFurnishingObstacles(doc, draftFurnishings, 0));
  return obstacles;
}

/**
 * Walking obstacles of a trusted prefab construction document (a source blueprint or a spawned,
 * UUID-remapped instance: object ids come from the embedded grammar, which remapping keeps).
 * Undefined for any non-prefab document. Includes persisted `prefab.furnishings` exact footprints
 * on the requested deck while keeping Wayfarer live `FurnishingOverrides` strictly separate.
 */
export function prefabConstructionObstacles(
  document: {
    prefab?: unknown;
    layout?: { decks?: readonly { id: string; order: number }[] };
  },
  furnishings: FurnishingOverrides = {},
  deckId?: string,
): DeckObstacle[] | undefined {
  const binding = document.prefab as
    | { document?: unknown; catalog?: unknown; furnishings?: unknown }
    | undefined;
  if (!binding || typeof binding !== "object") return undefined;
  const deckOrder =
    deckId && document.layout?.decks
      ? (document.layout.decks.find((d) => d.id === deckId)?.order ?? 0)
      : 0;
  let draftFurnishings: ShipDraftFurnishing[] = [];
  if (binding.furnishings !== undefined) {
    if (!Array.isArray(binding.furnishings))
      throw Error("Invalid prefab.furnishings array");
    draftFurnishings = binding.furnishings.map((item, i) =>
      readShipDraftFurnishing(item, `prefab.furnishings[${i}]`),
    );
  }
  return prefabDeckObstacles(
    sharedShipPrefab(binding.document, String(binding.catalog)),
    prefabComponentCatalogFor(String(binding.catalog)),
    furnishings,
    deckOrder,
    draftFurnishings,
  );
}

/**
 * Preferred spawns of a prefab construction document, best first: beside the bunk the ship names
 * (`wakeBeside`), then the pilot approach (ship-local metres, deck 0).
 */
export function prefabConstructionSpawnPreference(
  document: {
    prefab?: unknown;
    layout?: { decks?: readonly { id: string; order: number }[] };
  },
  sourceDeckId?: string,
): [number, number][] {
  const binding = document.prefab as
    { document?: unknown; catalog?: unknown } | undefined;
  if (!binding || typeof binding !== "object") return [];
  const deckOrder =
    sourceDeckId && document.layout?.decks
      ? (document.layout.decks.find((d) => d.id === sourceDeckId)?.order ?? 0)
      : 0;
  if (deckOrder !== 0) return [];
  const doc = sharedShipPrefab(binding.document, String(binding.catalog));
  const catalog = prefabComponentCatalogFor(String(binding.catalog));
  const wake = prefabWakePoint(doc, catalog);
  const station = deriveInterior(doc, 0, catalog).station;
  const [ox, oy] = prefabOrigin(doc);
  const places: Pt[] = [
    ...(wake ? [wake] : []),
    ...(station
      ? [[station.at[0] - PILOT_APPROACH_OFFSET_M, station.at[1]] as Pt]
      : []),
  ];
  return places.map(([x, y]) => [-(y - oy) + 0, x - ox + 0]);
}

/** Ship-local game metres -> plan metres (inverse of `prefabToShipMetres`). */
export function shipToPlanMetres(
  doc: ShipPrefabDocumentV1,
): (p: readonly [number, number]) => Pt {
  const [ox, oy] = prefabOrigin(doc);
  return ([x, y]) => [y + ox + 0, -x + oy + 0];
}
/** The other way round: a place in the plan, in the ship's own frame. */
export function planToShipMetres(
  doc: ShipPrefabDocumentV1,
): (p: readonly [number, number]) => Pt {
  const [ox, oy] = prefabOrigin(doc);
  return ([x, y]) => [oy - y + 0, x - ox + 0];
}
