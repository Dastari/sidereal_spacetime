import { CAMERA_LOOKS, type CameraLook } from "./camera-looks";
import {
  isWayfarerHullAccessProfile,
  hullAccessInterior,
  HULL_ACCESS_SOURCE,
} from "./hull-access-profile";
import { bowJoinErrors, bowWalkable } from "./bow-profiles";
import {
  isRotationAllowed,
  placeScuFootprint,
  type ScuFootprintMask,
} from "./scu-footprints";
import { CABIN_DESIGNS, cabinPiece } from "./cabin-furniture";
import { interiorArtQuarterTurns } from "./ship-furniture";
import { fleetAccessDoorClearance } from "./fleet-access-physical";
import {
  isWayfarerAccessProfile,
  wayfarerAccessInterior,
} from "./wayfarer-access-profile";
import {
  assertWayfarerPrefabContract,
  isWayfarerGameplay,
  WAYFARER_MOUNT_POSES,
  wayfarerInterior,
} from "./wayfarer-authored-gameplay";
/**
 * Prefab ship document v1: grammar data only (docs/shipyard_player_builder_design.md §3, §8, §12).
 *
 * A prefab is hull volumes (shape tiles + height class), a room plan (labels only), edge
 * features (doors, glazing, half walls), typed hardpoint mounts that reference the ship
 * component catalog, skylights and markings. Everything visual (cassettes, roofs, rims,
 * skins, walls, posts, object sockets) is DERIVED deterministically from this data.
 *
 * Frame: ship-local metres, +X fore, +Y port, +Z up; plan cells are 1 m; heights in texels.
 */
import {
  G,
  TEXEL,
  axisFaces,
  ccw,
  fullCells,
  hash01,
  insideOutline,
  insidePolygon,
  mountSizeRank,
  outlineArea,
  placedTileSize,
  placedTilePolygon,
  tileOverlaps,
  unionTiles,
  NORMAL_VECTOR,
  type BlueprintSizeClassId,
  type EdgeTypeId,
  type FaceNormal,
  type FloorKindId,
  type HeightClassId,
  type MountSizeId,
  type Outline,
  type Pt,
  type RoomTypeId,
  type ShapeTilePlacement,
  type WallVariantId,
  SHAPE_TILE_IDS,
  HEIGHT_CLASS_IDS,
  EDGE_TYPE_IDS,
  ROOM_TYPE_IDS,
  BLUEPRINT_SIZE_CLASS_IDS,
  FACE_NORMALS,
  MOUNT_TILE_KINDS,
  MOUNT_SIZE_IDS,
  type MountTileKind,
} from "./construction-grammar";
import {
  FACING_RADIANS,
  isSideGun,
  mountArc,
  mountTileAccepts,
  mountTileCapacity,
  mountTileHeightTexels,
  mountTileRequired,
  mountTileSlots,
  mountTileSpec,
  sideGunAxisM,
  sideGunLengthM,
  type MountArc,
} from "./ship-mount-tiles";
import { hasShipHead } from "./ship-cameras";
import {
  readPrefabLogic,
  validateLogicWiring,
  type PrefabLogic,
  type PrefabLogicDevice,
} from "./ship-logic";

export const SHIP_PREFAB_SCHEMA = "sidereal.ship-prefab.v1" as const;
export const SHIP_THEME_IDS = [
  "federation",
  "riftjack",
  "aurelian",
  "industrial",
  "crystalline",
  "security",
  "covert",
] as const;
export type ShipThemeId = (typeof SHIP_THEME_IDS)[number];
export const EMBLEM_IDS = [
  "planet",
  "skull",
  "crystal",
  "gear",
  "lamp",
  "eclipse",
  "shield",
  "helix",
  "hook",
  "leaf",
  "crescent",
  "sun",
  "none",
] as const;
export type EmblemId = (typeof EMBLEM_IDS)[number];
/** Cockpits a player may choose from; which of them fit a ship says `cockpitChoices`. */
export const COCKPIT_STYLES = ["canopy", "dome", "strip", "upright"] as const;
export type CockpitStyle = (typeof COCKPIT_STYLES)[number];
/** What can be painted on a hull. */
export const HULL_NAME = /^[A-Z0-9 ._/-]{0,16}$/;
export const HULL_NUMBER = /^[A-Z0-9 ._/-]{0,10}$/;

export const SHIP_PREFAB_LIMITS = {
  bytes: 262144,
  volumes: 32,
  tilesPerVolume: 2048,
  tiles: 4096,
  rooms: 96,
  edges: 512,
  /** Nothing in the game limits what stands on a hull but room, power and heat (owner decision of
   * 2026-12-24). These three only bound the work of the server. */
  mounts: 256,
  mountTiles: 128,
  fixtures: 96,
  skylights: 16,
  serviceLines: 256,
  lineCorners: 30,
  coordinate: 128,
} as const;

/** Maximum allowed persisted per-room cosmetic dressing seed (signed 32-bit int). */
export const ROOM_DRESSING_SEED_MAX = 2_147_483_647;

/**
 * Per-room cosmetic dressing choice:
 * - `undefined` (omitted): default / inherit renderer policy
 * - `null`: disabled (leave room bare of procedural dressing)
 * - integer `0..ROOM_DRESSING_SEED_MAX`: locked deterministic dressing seed
 */
export type PrefabRoomDressingChoice = number | null | undefined;

export interface PrefabVolume {
  id: string;
  kind: "hull" | "plate";
  height: HeightClassId;
  deck: number;
  tiles: ShapeTilePlacement[];
  /** Roof spine (charcoal corridor band with the emblem module). Hull volumes only. */
  spine?: boolean;
  /** Logo cassette on the longest faces. Default true for deck-class hull volumes. */
  logo?: boolean;
  /** "windows" packs viewport glazing in the upper tier (stations, observation decks). */
  faceStyle?: "default" | "windows";
}

export interface PrefabRoom {
  id: string;
  label: string;
  type: RoomTypeId;
  deck: number;
  /** Cell rectangle [x0, y0, x1, y1), whole cells. Clipped to the hull outline. */
  rect: [number, number, number, number];
  /** Cargo-only loading area in plan metres, on half-metre boundaries. Replaces default furniture. */
  /** Albatross port hold with a roof crane and a raised service walk. */
  tallHold?: true;
  cargoGrid?: [number, number, number, number];
  /** Part of a hold that a player built and then divided by a wall: see `isOpenHold`. */
  openHold?: true;
  /** Only what the document places stands here: the room type adds no furniture of its own. */
  placedOnly?: true;
  /**
   * Optional cosmetic dressing choice: omitted = default/inherit, null = disabled (bare),
   * integer 0..2147483647 = locked deterministic seed. Purely cosmetic; never creates
   * furnishings or affects layout, collision, or flight.
   */
  dressingSeed?: number | null;
  /** What sets this room apart in looks. What is left out follows from its type. */
  finish?: Partial<RoomFinish>;
  /** Predefined room stamp ID when placed in the player Ship Builder (#940). */
  stamp?: string;
  /** Orientation used when this room was stamped (#940). */
  stampTurn?: FaceNormal;
}

export const ROOM_FLOORS = [
  "plate",
  "carpet",
  "tile",
  "grate",
  "tread",
] as const;
export const ROOM_TONES = ["primary", "secondary", "accent"] as const;
export const ROOM_LAMPS = ["warm", "cool"] as const;
/** Rooms that have the type of a corridor but are not one. */
export const ROOM_USES = ["washroom", "suits"] as const;
export interface RoomFinish {
  floor: (typeof ROOM_FLOORS)[number];
  /** Colour of the floor, from the theme of the ship. */
  tone: (typeof ROOM_TONES)[number];
  lamp: (typeof ROOM_LAMPS)[number];
  use?: (typeof ROOM_USES)[number];
}
const finishOf = (
  floor: RoomFinish["floor"],
  tone: RoomFinish["tone"],
  lamp: RoomFinish["lamp"],
): RoomFinish => ({ floor, tone, lamp });
const TYPE_FINISH: Record<RoomTypeId, RoomFinish> = {
  bridge: finishOf("plate", "secondary", "cool"),
  cockpit: finishOf("plate", "secondary", "cool"),
  quarters: finishOf("carpet", "accent", "warm"),
  lounge: finishOf("carpet", "accent", "warm"),
  galley: finishOf("tile", "primary", "warm"),
  medbay: finishOf("tile", "primary", "cool"),
  hydro: finishOf("grate", "primary", "warm"),
  engineering: finishOf("grate", "secondary", "cool"),
  cargo: finishOf("tread", "secondary", "warm"),
  workshop: finishOf("tread", "secondary", "warm"),
  armory: finishOf("tread", "secondary", "warm"),
  corridor: finishOf("plate", "primary", "warm"),
  airlock: finishOf("tread", "accent", "cool"),
};
const USE_FINISH: Record<NonNullable<RoomFinish["use"]>, RoomFinish> = {
  washroom: finishOf("tile", "primary", "cool"),
  suits: finishOf("tread", "secondary", "cool"),
};
/** The looks of a room: its own choices, else those of its use, else of its type. */
export function roomFinish({
  type,
  finish,
}: Pick<PrefabRoom, "type" | "finish">): RoomFinish {
  return {
    ...(finish?.use ? USE_FINISH[finish.use] : TYPE_FINISH[type]),
    ...finish,
  };
}

/** A hold that was put down in the players' ship builder. Its whole floor is cargo grid, and machines
 * and doors may still go there: a crate needs a free place like everything else. */
export const isOpenHold = (
  room: Pick<PrefabRoom, "type" | "cargoGrid" | "openHold" | "stamp">,
) =>
  room.type === "cargo" &&
  !room.cargoGrid &&
  !!(room.openHold || room.stamp?.startsWith("room.cargo."));
/** Nothing stands closer to the middle of a wall. */
const HOLD_EDGE_M = 0.5;

/** Shared footprint for crate placement and deck markings, in prefab plan metres. */
export function prefabCargoGrids(
  doc: Pick<ShipPrefabDocumentV1, "rooms">,
  deck = 0,
) {
  return doc.rooms.flatMap(
    (room): { room: string; deck: number; rect: PrefabRoom["rect"] }[] => {
      if (room.deck !== deck || room.type !== "cargo") return [];
      if (room.cargoGrid)
        return [{ room: room.id, deck, rect: room.cargoGrid }];
      if (!isOpenHold(room)) return [];
      const [x0, y0, x1, y1] = room.rect,
        e = HOLD_EDGE_M;
      return [{ room: room.id, deck, rect: [x0 + e, y0 + e, x1 - e, y1 - e] }];
    },
  );
}
/** Only the grids that a plan keeps free for crates: nothing else may stand on them. */
export const reservedCargoGrids = (
  doc: Pick<ShipPrefabDocumentV1, "rooms">,
  deck = 0,
) =>
  prefabCargoGrids(
    { rooms: doc.rooms.filter((room) => !isOpenHold(room)) },
    deck,
  );

/** Read the persisted cosmetic dressing choice for a room (`undefined` = default/inherit). */
export function roomDressingChoice(
  doc: Pick<ShipPrefabDocumentV1, "rooms">,
  roomId: string,
): PrefabRoomDressingChoice {
  return doc.rooms.find((r) => r.id === roomId)?.dressingSeed;
}

/**
 * Build a deterministic `(roomId) => number | null` lookup compatible with `orbitalDressing`
 * from persisted per-room `dressingSeed` choices plus a caller-chosen fallback default seed.
 */
export function resolveRoomDressingSeed(
  doc: Pick<ShipPrefabDocumentV1, "rooms">,
  defaultSeed: number | null = 1,
): (roomId: string) => number | null {
  const byId = new Map<string, number | null>();
  for (const room of doc.rooms) {
    if (room.dressingSeed !== undefined) byId.set(room.id, room.dressingSeed);
  }
  return (roomId: string) =>
    byId.has(roomId) ? byId.get(roomId)! : defaultSeed;
}

export interface PrefabEdge {
  id: string;
  deck: number;
  /** Axis-aligned lattice segment. Doors are one or two cells wide. */
  a: [number, number];
  b: [number, number];
  type: EdgeTypeId;
}

export interface PrefabMount {
  id: string;
  /** Ship component catalog id (SHIPS-COMPONENTS). */
  component: string;
  /**
   * top: roof hardpoint; face: side/rear hull hardpoint; edge: exterior opening on a walkable
   * deck face (airlocks, cargo doors); interior: room floor module.
   */
  attach: "top" | "face" | "edge" | "interior";
  /**
   * top/interior: footprint min corner (0.5 m snap).
   * face/edge: footprint centre on the face line (0.5 m snap; edge: whole metres).
   */
  at: [number, number];
  /** face: outward normal of the hardpoint face. interior: the side the access/operator faces. */
  normal?: FaceNormal;
  /** Face mounts: bottom of the footprint in texels; default centres it on the face band. */
  z?: number;
  /**
   * Roof mount tile id (top mounts only). Weapons and sensors must sit on a tile in documents
   * that carry `mountTiles`; `at` then equals the tile's `at`, and several mounts on one tile are
   * its dual/quad configuration (slot order = document order).
   */
  tile?: string;
}

/**
 * Roof mount tile (owner 2026-09-29): a special roof tile that weapons and sensors mount on.
 * `fixed` fires along `facing` within a narrow cone; `turret` rotates (rest direction `facing`)
 * but carries one size smaller. Footprint: the size's N x N cells from `at` (min corner).
 */
export interface PrefabMountTile {
  id: string;
  kind: MountTileKind;
  size: MountSizeId;
  /** Footprint min corner (0.5 m snap). */
  at: [number, number];
  /** Fixed: boresight. Turret: rest direction. */
  facing: FaceNormal;
}

export interface PrefabSkylight {
  id: string;
  at: [number, number];
  size: [number, number];
}

/**
 * Deck furniture and storage a prefab places by hand, next to the ones its room types derive.
 * Fixtures use the same authored designs, collision and dressing as room sockets, with explicit
 * furniture envelopes large enough to preserve their native source proportions.
 * Storage designs also retain their operator-bound container; only placement is authored.
 */
export const PREFAB_FIXTURE_DESIGNS = [
  "shipyard.equipment.wall-locker",
  "cargo.standard.medium",
  "shipyard.equipment.medical-bed",
  "shipyard.equipment.lounge-sofa",
  "pale-studless.table.standard",
  "pale-studless.console.standard",
  "shipyard.equipment.bridge-bank",
  "shipyard.equipment.command-console",
  "pale-studless.kitchen.standard",
  "shipyard.equipment.pilot-seat",
  ...CABIN_DESIGNS,
] as const;
export type PrefabFixtureDesign = (typeof PREFAB_FIXTURE_DESIGNS)[number];

export interface PrefabFixture {
  id: string;
  design: PrefabFixtureDesign;
  /** Footprint min corner (m, 0.05 m snap), deck 0. */
  at: [number, number];
  /** Access side, or operator view direction for consoles, as for derived room sockets. */
  facing: FaceNormal;
}

/** The chair in front of a helm console. It never blocks the way. */
export const PILOT_CHAIR = "shipyard.equipment.pilot-seat";

/** The front of a command post. The helm console is the middle of its curved desk, so both stand on
 * the same tile. */
export const COMMAND_POST = "cabin.command.front";
/** Whether the console at `console` is the middle of the command post at `post`. */
export const isHelmOf = (post: Rect4, console: Rect4) =>
  post[0] <= console[0] &&
  post[1] < console[1] &&
  post[2] >= console[2] &&
  post[3] > console[3];

/** Explicit fixture envelope: [width along its wall, depth, height] in texels. */
export function fixtureDesignTexels(
  design: PrefabFixtureDesign,
): [number, number, number] {
  const cabin = cabinPiece(design);
  if (cabin) return [...cabin.texels];
  // Explicit fleet fixtures reserve the native study furniture's full plan envelope.
  // Auto-derived room sockets retain their original grammar dimensions/live pins.
  if (design === "shipyard.equipment.lounge-sofa") return [40, 26, 14];
  if (design === "shipyard.equipment.bridge-bank") return [32, 13, 22];
  // One cupboard of a kitchen line: stand several side by side.
  if (design === "pale-studless.kitchen.standard") return [12, 12, 16];
  // The pilot chair has a tile of its own, which one walks onto to sit down.
  if (design === PILOT_CHAIR) return [16, 16, 23];
  for (const spec of Object.values(G.roomTypes))
    for (const [id, w, d, h] of spec.sockets)
      if (id === design) return [w, d, h];
  throw Error(`Fixture design ${design} is not a room-grammar socket`);
}

/** Plan footprint (m) of a fixture: its width runs along the wall it backs onto. */
export function fixtureSize(
  f: Pick<PrefabFixture, "design" | "facing">,
): [number, number] {
  const [w, d] = fixtureDesignTexels(f.design);
  const along = f.facing === "port" || f.facing === "starboard";
  return along ? [w * TEXEL, d * TEXEL] : [d * TEXEL, w * TEXEL];
}

export interface PrefabMarkings {
  name: string;
  number: string;
  emblem: EmblemId;
  /** The name is the owner's, not that of the design. */
  own?: true;
}

export interface ShipPrefabDocumentV1 {
  /** Exact code-owned geometry profile; never caller-supplied collider data. */
  authoredGameplay?: { id: "wayfarer-authored-r001"; revision: 1 | 2 | 3 };
  schema: typeof SHIP_PREFAB_SCHEMA;
  id: string;
  name: string;
  revision: number;
  description: string;
  faction: string;
  role: string;
  theme: ShipThemeId;
  sizeClass: BlueprintSizeClassId;
  /** Launch rule: exactly one deck; the data model carries more. */
  decks: { index: number; name: string }[];
  volumes: PrefabVolume[];
  rooms: PrefabRoom[];
  edges: PrefabEdge[];
  mounts: PrefabMount[];
  /**
   * Roof mount tiles. Present (even empty) = the 2026-09-29 mount rules apply: weapons and sensors
   * only on roof tiles, only propulsion on side/aft faces. Absent = a legacy document (Wren r2-r4)
   * that keeps validating under the rules it was pinned with.
   */
  mountTiles?: PrefabMountTile[];
  skylights: PrefabSkylight[];
  markings: PrefabMarkings;
  /** Another cockpit than the design has. Only looks. */
  cockpit?: CockpitStyle;
  /** A station: it stays where it is put, and needs no engines. */
  station?: true;
  /** Of the pictures of its cameras, when it is not the one of its faction. Only looks. */
  cameraLook?: CameraLook;
  /**
   * Ship logic (wiki `Systems/Ship Logic`): signal devices (wall buttons, door actuators, airlock
   * controllers) and the wires between their ports. Absent = no logic: every actuated door stays
   * shut (Wren r2-r5 and the other developer prefabs until they are authored).
   */
  logic?: PrefabLogic;
  /**
   * Hand-placed storage deck objects (`PrefabFixture`). Absent = only the room-type sockets
   * (every prefab before Wren r8).
   */
  fixtures?: PrefabFixture[];
  /**
   * Bunk (interior mount id) beside which people wake: on arrival aboard and after death.
   * Absent = behind the pilot seat, as every ship did before.
   */
  wakeBeside?: string;
  /** Pipes and cables under the floor as a designer laid them. Absent = the standard lines. */
  serviceLines?: PrefabServiceLine[];
}
/** What runs in a line under the floor. */
export const PREFAB_LINE_KINDS = [
  "power",
  "data",
  "fluid",
  "life_support",
] as const;
/** One line of a design. Its ends are where its machines stand, so that it follows them. */
export interface PrefabServiceLine {
  id: string;
  kind: (typeof PREFAB_LINE_KINDS)[number];
  /** `mount:<mount id>`, or `feedthrough:<id>@<deck id>` for the pipe between two decks. */
  from: string;
  to: string;
  /** Plan metres. */
  corners: Pt[];
}

// ---------------------------------------------------------------- component catalog adapter
/** Heat in watts that a coolant pump brings to the radiators. It stands beside the catalogue and not
 * in it: the entries of the catalogue are the key of what ships look like from afar. */
const coolantHeat = new WeakMap<PrefabComponentSpec, number>();
export const pumpsHeat = (spec: PrefabComponentSpec, watts: number) => {
  if (watts) coolantHeat.set(spec, watts);
  return spec;
};
/**
 * The subset of the ship component catalog that prefab grammar needs. The catalog itself
 * (ids, stats, art) is owned by SHIPS-COMPONENTS (`ship-components.v1`); adapters map it here.
 */
export interface PrefabComponentSpec {
  id: string;
  label: string;
  /** Catalog family, e.g. propulsion, weapon, power, sensor, utility, interior. */
  category: string;
  sizeClass: MountSizeId;
  /** Hardpoint sockets this component accepts. "rear" is a face whose outward normal is aft. */
  attach: ("top" | "face" | "rear" | "edge" | "interior")[];
  /**
   * Hardpoint cells in the component frame [x (across / along the face), y (fore / outward)].
   * Top and interior: plan footprint. Face: width along the face is cells[0].
   */
  cells: [number, number];
  /**
   * Optional modular SCU footprint mask (1 SCU = 1 m x 1 m or ¼ SCU = 0.5 m x 0.5 m)
   * supporting non-rectangular L/H/custom shapes on interior/top mounts. Omitted on legacy specs.
   */
  scuFootprint?: ScuFootprintMask;
  /** Height of the mounted part in texels (face mounts use it for vertical fit). */
  heightTexels: number;
  massKg: number;
  /** Main thrust (N) along the component's forward axis; rear-mounted engines push the ship fore. */
  thrustN?: number;
  /** Manoeuvring (RCS) thrust per direction (N); RCS clusters push in four plan directions. */
  maneuverThrustN?: number;
  powerGenerationW?: number;
  powerDrawW?: number;
  heatW?: number;
  heatRejectionW?: number;
  /** Crew station this component provides (pilot seats grant flight control). */
  station?: string | null;
  berths?: number;
  /** Visual asset reference resolved by the renderer. */
  visual?: { url: string; node?: string };
  /** Main drives: thrust reverser (N) opposite the forward axis (catalog revision 3+). */
  reverseThrustN?: number;
  /** The catalogue component has a `data` service port (logic actuators need one). */
  dataPort?: boolean;
  /** Weapons and sensors: the item's own arc (deg), tracking (deg/s) and range (m). */
  arcDeg?: number;
  trackingDegPerS?: number;
  rangeM?: number;
}

export interface PrefabComponentCatalog {
  revision: string;
  get(id: string): PrefabComponentSpec | undefined;
  list(): readonly PrefabComponentSpec[];
}

export function componentCatalogFrom(
  revision: string,
  specs: readonly PrefabComponentSpec[],
): PrefabComponentCatalog {
  const map = new Map(specs.map((s) => [s.id, s]));
  return { revision, get: (id) => map.get(id), list: () => specs };
}

// ---------------------------------------------------------------- strict admission
const ID = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const LINE_END =
  /^(mount:[a-z0-9][a-z0-9._-]{0,79}|feedthrough:[a-z0-9._-]{1,60}@[a-z0-9-]{1,20})$/;
const LABEL = /^[A-Za-z0-9 ._/'&-]{1,32}$/;

function fail(path: string, why: string): never {
  throw Error(`Invalid ship prefab ${path}: ${why}`);
}
function obj(
  v: unknown,
  path: string,
  keys: string[],
  optional: string[] = [],
): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v))
    fail(path, "expected an object");
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o))
    if (!keys.includes(k) && !optional.includes(k))
      fail(path, `unknown field ${k}`);
  for (const k of keys) if (!(k in o)) fail(path, `missing field ${k}`);
  return o;
}
function int(
  v: unknown,
  path: string,
  lo: number = -SHIP_PREFAB_LIMITS.coordinate,
  hi: number = SHIP_PREFAB_LIMITS.coordinate,
): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi)
    fail(path, `expected an integer in [${lo}, ${hi}]`);
  return v;
}
function half(v: unknown, path: string): number {
  if (
    typeof v !== "number" ||
    !Number.isFinite(v) ||
    Math.abs(v) > SHIP_PREFAB_LIMITS.coordinate ||
    !Number.isInteger(v * 2)
  )
    fail(path, "expected a coordinate on the 0.5 m grid");
  return v;
}
function fine(v: unknown, path: string): number {
  if (
    typeof v !== "number" ||
    !Number.isFinite(v) ||
    Math.abs(v) > SHIP_PREFAB_LIMITS.coordinate ||
    Math.round(v * 20) / 20 !== v
  )
    fail(path, "expected a coordinate on the 0.05 m grid");
  return v;
}
function str(v: unknown, path: string, re: RegExp): string {
  if (typeof v !== "string" || !re.test(v)) fail(path, "invalid text");
  return v;
}
function oneOf<T extends string>(
  v: unknown,
  path: string,
  values: readonly T[],
): T {
  if (typeof v !== "string" || !values.includes(v as T))
    fail(path, `expected one of ${values.join(", ")}`);
  return v as T;
}
function arr(v: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(v) || v.length > max)
    fail(path, `expected an array of at most ${max}`);
  return v;
}
function uniq(ids: string[], path: string) {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) fail(path, `duplicate id ${id}`);
    seen.add(id);
  }
}

/** Parse untrusted JSON into a document. Never normalises; rejects unknown fields. */
export function readShipPrefab(value: unknown): ShipPrefabDocumentV1 {
  const o = obj(
    value,
    "document",
    [
      "schema",
      "id",
      "name",
      "revision",
      "description",
      "faction",
      "role",
      "theme",
      "sizeClass",
      "decks",
      "volumes",
      "rooms",
      "edges",
      "mounts",
      "skylights",
      "markings",
    ],
    [
      ...["mountTiles", "logic", "fixtures", "wakeBeside", "authoredGameplay"],
      "cockpit",
      "cameraLook",
      "serviceLines",
      "station",
    ],
  );
  if (o.schema !== SHIP_PREFAB_SCHEMA)
    fail("schema", `expected ${SHIP_PREFAB_SCHEMA}`);
  const text = (v: unknown, p: string, max: number) => {
    if (typeof v !== "string" || v.length > max || /[\u0000-\u001f]/.test(v))
      fail(p, "invalid text");
    return v;
  };
  let tileCount = 0;
  const doc: ShipPrefabDocumentV1 = {
    ...(o.authoredGameplay === undefined
      ? {}
      : {
          authoredGameplay: (() => {
            const p = obj(o.authoredGameplay, "authoredGameplay", [
              "id",
              "revision",
            ]);
            if (
              p.id !== "wayfarer-authored-r001" ||
              (p.revision !== 1 && p.revision !== 2 && p.revision !== 3) ||
              o.id !== "fed.m.wayfarer"
            )
              fail("authoredGameplay", "unknown profile or prefab");
            return {
              id: "wayfarer-authored-r001" as const,
              revision: p.revision as 1 | 2 | 3,
            };
          })(),
        }),
    schema: SHIP_PREFAB_SCHEMA,
    id: str(o.id, "id", ID),
    name: str(o.name, "name", LABEL),
    revision: int(o.revision, "revision", 1, 1_000_000),
    description: text(o.description, "description", 400),
    faction: text(o.faction, "faction", 40),
    role: text(o.role, "role", 40),
    theme: oneOf(o.theme, "theme", SHIP_THEME_IDS),
    sizeClass: oneOf(o.sizeClass, "sizeClass", BLUEPRINT_SIZE_CLASS_IDS),
    decks: arr(o.decks, "decks", 8).map((d, i) => {
      const r = obj(d, `decks[${i}]`, ["index", "name"]);
      return {
        index: int(r.index, `decks[${i}].index`, 0, 7),
        name: str(r.name, `decks[${i}].name`, LABEL),
      };
    }),
    volumes: arr(o.volumes, "volumes", SHIP_PREFAB_LIMITS.volumes).map(
      (v, i) => {
        const p = `volumes[${i}]`;
        const r = obj(
          v,
          p,
          ["id", "kind", "height", "deck", "tiles"],
          ["spine", "logo", "faceStyle"],
        );
        const tiles = arr(
          r.tiles,
          `${p}.tiles`,
          SHIP_PREFAB_LIMITS.tilesPerVolume,
        ).map((t, j) => {
          const q = obj(
            t,
            `${p}.tiles[${j}]`,
            ["x", "y", "shape", "rot", "reflected"],
            ["bow"],
          );
          let bow: ShapeTilePlacement["bow"];
          if (q.bow !== undefined) {
            const v = obj(q.bow, `${p}.tiles[${j}].bow`, ["step", "axis"]);
            bow = {
              step: int(v.step, "bow.step", 0, 3) as 0 | 1 | 2 | 3,
              axis: int(v.axis, "bow.axis", 0, 3) as 0 | 1 | 2 | 3,
            };
          }
          if (typeof q.reflected !== "boolean")
            fail(`${p}.tiles[${j}].reflected`, "expected boolean");
          return {
            x: int(q.x, `${p}.tiles[${j}].x`),
            y: int(q.y, `${p}.tiles[${j}].y`),
            shape: oneOf(q.shape, `${p}.tiles[${j}].shape`, SHAPE_TILE_IDS),
            rot: int(q.rot, `${p}.tiles[${j}].rot`, 0, 3) as 0 | 1 | 2 | 3,
            reflected: q.reflected,
            ...(bow ? { bow } : {}),
          };
        });
        tileCount += tiles.length;
        const out: PrefabVolume = {
          id: str(r.id, `${p}.id`, ID),
          kind: oneOf(r.kind, `${p}.kind`, ["hull", "plate"] as const),
          height: oneOf(r.height, `${p}.height`, HEIGHT_CLASS_IDS),
          deck: int(r.deck, `${p}.deck`, 0, 7),
          tiles,
        };
        if (r.spine !== undefined) {
          if (typeof r.spine !== "boolean")
            fail(`${p}.spine`, "expected boolean");
          out.spine = r.spine;
        }
        if (r.logo !== undefined) {
          if (typeof r.logo !== "boolean")
            fail(`${p}.logo`, "expected boolean");
          out.logo = r.logo;
        }
        if (r.faceStyle !== undefined)
          out.faceStyle = oneOf(r.faceStyle, `${p}.faceStyle`, [
            "default",
            "windows",
          ] as const);
        return out;
      },
    ),
    rooms: arr(o.rooms, "rooms", SHIP_PREFAB_LIMITS.rooms).map((v, i) => {
      const p = `rooms[${i}]`;
      const r = obj(
        v,
        p,
        ["id", "label", "type", "deck", "rect"],
        [
          "dressingSeed",
          "cargoGrid",
          "tallHold",
          "openHold",
          "placedOnly",
          "finish",
          "stamp",
          "stampTurn",
        ],
      );
      const rect = arr(r.rect, `${p}.rect`, 4).map((n, k) =>
        int(n, `${p}.rect[${k}]`),
      );
      if (rect.length !== 4 || rect[2] <= rect[0] || rect[3] <= rect[1])
        fail(`${p}.rect`, "expected [x0, y0, x1, y1] with x1 > x0, y1 > y0");
      const room: PrefabRoom = {
        id: str(r.id, `${p}.id`, ID),
        label: str(r.label, `${p}.label`, LABEL),
        type: oneOf(r.type, `${p}.type`, ROOM_TYPE_IDS),
        deck: int(r.deck, `${p}.deck`, 0, 7),
        rect: rect as [number, number, number, number],
      };
      if (r.cargoGrid !== undefined) {
        const grid = arr(r.cargoGrid, `${p}.cargoGrid`, 4).map((n, k) =>
          half(n, `${p}.cargoGrid[${k}]`),
        );
        if (
          room.type !== "cargo" ||
          grid.length !== 4 ||
          grid[0] >= grid[2] ||
          grid[1] >= grid[3] ||
          grid[0] < rect[0] ||
          grid[1] < rect[1] ||
          grid[2] > rect[2] ||
          grid[3] > rect[3]
        )
          fail(`${p}.cargoGrid`, "expected a rectangle inside a cargo room");
        room.cargoGrid = grid as PrefabRoom["rect"];
      }
      if (r.tallHold !== undefined) {
        if (
          r.tallHold !== true ||
          room.deck !== 0 ||
          room.id !== "hp" ||
          rect.join() !== "7,1,27,10" ||
          room.cargoGrid?.join() !== "8,3,26,9"
        )
          fail(`${p}.tallHold`, "expected the Albatross port hold");
        room.tallHold = true;
      }
      if (r.openHold !== undefined) {
        if (r.openHold !== true) fail(`${p}.openHold`, "expected true");
        room.openHold = true;
      }
      if (r.placedOnly !== undefined) {
        if (r.placedOnly !== true) fail(`${p}.placedOnly`, "expected true");
        room.placedOnly = true;
      }
      if (r.finish !== undefined) {
        const q = `${p}.finish`;
        const f = obj(r.finish, q, [], ["floor", "tone", "lamp", "use"]);
        room.finish = {
          ...(f.floor !== undefined && {
            floor: oneOf(f.floor, `${q}.floor`, ROOM_FLOORS),
          }),
          ...(f.tone !== undefined && {
            tone: oneOf(f.tone, `${q}.tone`, ROOM_TONES),
          }),
          ...(f.lamp !== undefined && {
            lamp: oneOf(f.lamp, `${q}.lamp`, ROOM_LAMPS),
          }),
          ...(f.use !== undefined && {
            use: oneOf(f.use, `${q}.use`, ROOM_USES),
          }),
        };
      }
      if (r.stamp !== undefined) {
        room.stamp = str(r.stamp, `${p}.stamp`, ID);
      }
      if (r.stampTurn !== undefined) {
        room.stampTurn = oneOf(r.stampTurn, `${p}.stampTurn`, FACE_NORMALS);
      }
      if (r.dressingSeed !== undefined) {
        room.dressingSeed =
          r.dressingSeed === null
            ? null
            : int(
                r.dressingSeed,
                `${p}.dressingSeed`,
                0,
                ROOM_DRESSING_SEED_MAX,
              );
      }
      return room;
    }),
    edges: arr(o.edges, "edges", SHIP_PREFAB_LIMITS.edges).map((v, i) => {
      const p = `edges[${i}]`;
      const r = obj(v, p, ["id", "deck", "a", "b", "type"]);
      const pt = (x: unknown, q: string) => {
        const a = arr(x, q, 2);
        if (a.length !== 2) fail(q, "expected [x, y]");
        return [int(a[0], `${q}[0]`), int(a[1], `${q}[1]`)] as [number, number];
      };
      const a = pt(r.a, `${p}.a`);
      const b = pt(r.b, `${p}.b`);
      const type = oneOf(r.type, `${p}.type`, EDGE_TYPE_IDS);
      // Exterior runs (canopy) join two hull outline vertices in any direction; lattice edges are axis-aligned.
      if (
        G.edgeTypes[type].exterior
          ? a[0] === b[0] && a[1] === b[1]
          : (a[0] !== b[0]) === (a[1] !== b[1])
      )
        fail(
          p,
          G.edgeTypes[type].exterior
            ? "canopy run needs two distinct outline vertices"
            : "edge must be axis-aligned with non-zero length",
        );
      return {
        id: str(r.id, `${p}.id`, ID),
        deck: int(r.deck, `${p}.deck`, 0, 7),
        a,
        b,
        type,
      };
    }),
    mounts: arr(o.mounts, "mounts", SHIP_PREFAB_LIMITS.mounts).map((v, i) => {
      const p = `mounts[${i}]`;
      const r = obj(
        v,
        p,
        ["id", "component", "attach", "at"],
        ["normal", "z", "tile"],
      );
      const at = arr(r.at, `${p}.at`, 2);
      if (at.length !== 2) fail(`${p}.at`, "expected [x, y]");
      const m: PrefabMount = {
        id: str(r.id, `${p}.id`, ID),
        component: str(
          r.component,
          `${p}.component`,
          /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/,
        ),
        attach: oneOf(r.attach, `${p}.attach`, [
          "top",
          "face",
          "edge",
          "interior",
        ] as const),
        at: [half(at[0], `${p}.at[0]`), half(at[1], `${p}.at[1]`)],
      };
      if (r.normal !== undefined)
        m.normal = oneOf(r.normal, `${p}.normal`, FACE_NORMALS);
      if (r.z !== undefined) m.z = int(r.z, `${p}.z`, -64, 128);
      if ((m.attach === "face" || m.attach === "edge") && !m.normal)
        fail(p, `${m.attach} mounts need a normal`);
      if (m.attach === "edge" && m.z !== undefined)
        fail(p, "edge mounts take no z");
      if (m.attach === "top" && (m.normal !== undefined || m.z !== undefined))
        fail(p, "top mounts take no normal or z");
      if (m.attach === "interior" && m.z !== undefined)
        fail(p, "interior mounts take no z");
      if (r.tile !== undefined) {
        m.tile = str(r.tile, `${p}.tile`, ID);
        if (m.attach !== "top") fail(p, "only top mounts sit on a mount tile");
        if (!Array.isArray(o.mountTiles))
          fail(p, "tile mounts need the document's mountTiles");
      }
      return m;
    }),
    ...(o.mountTiles === undefined
      ? {}
      : {
          mountTiles: arr(
            o.mountTiles,
            "mountTiles",
            SHIP_PREFAB_LIMITS.mountTiles,
          ).map((v, i) => {
            const p = `mountTiles[${i}]`;
            const r = obj(v, p, ["id", "kind", "size", "at", "facing"]);
            const at = arr(r.at, `${p}.at`, 2);
            if (at.length !== 2) fail(`${p}.at`, "expected [x, y]");
            const t: PrefabMountTile = {
              id: str(r.id, `${p}.id`, ID),
              kind: oneOf(r.kind, `${p}.kind`, MOUNT_TILE_KINDS),
              size: oneOf(r.size, `${p}.size`, MOUNT_SIZE_IDS),
              at: [half(at[0], `${p}.at[0]`), half(at[1], `${p}.at[1]`)],
              facing: oneOf(r.facing, `${p}.facing`, FACE_NORMALS),
            };
            if (!mountTileSpec(t.kind, t.size))
              fail(p, `there is no ${t.size} ${t.kind} mount tile`);
            return t;
          }),
        }),
    skylights: arr(o.skylights, "skylights", SHIP_PREFAB_LIMITS.skylights).map(
      (v, i) => {
        const p = `skylights[${i}]`;
        const r = obj(v, p, ["id", "at", "size"]);
        const at = arr(r.at, `${p}.at`, 2);
        const size = arr(r.size, `${p}.size`, 2);
        const s: [number, number] = [
          int(size[0], `${p}.size[0]`, 2, 3),
          int(size[1], `${p}.size[1]`, 2, 3),
        ];
        return {
          id: str(r.id, `${p}.id`, ID),
          at: [int(at[0], `${p}.at[0]`), int(at[1], `${p}.at[1]`)],
          size: s,
        };
      },
    ),
    markings: (() => {
      const r = obj(
        o.markings,
        "markings",
        ["name", "number", "emblem"],
        ["own"],
      );
      if (r.own !== undefined && r.own !== true)
        fail("markings.own", "expected true");
      return {
        name: str(r.name, "markings.name", HULL_NAME),
        number: str(r.number, "markings.number", HULL_NUMBER),
        emblem: oneOf(r.emblem, "markings.emblem", EMBLEM_IDS),
        ...(r.own ? { own: true as const } : {}),
      };
    })(),
  };
  if (o.cockpit !== undefined)
    doc.cockpit = oneOf(o.cockpit, "cockpit", COCKPIT_STYLES);
  if (o.station !== undefined) {
    if (o.station !== true) fail("station", "expected true");
    doc.station = true;
  }
  if (o.cameraLook !== undefined)
    doc.cameraLook = oneOf(o.cameraLook, "cameraLook", CAMERA_LOOKS);
  if (o.logic !== undefined) doc.logic = readPrefabLogic(o.logic);
  if (o.fixtures !== undefined)
    doc.fixtures = arr(o.fixtures, "fixtures", SHIP_PREFAB_LIMITS.fixtures).map(
      (v, i) => {
        const p = `fixtures[${i}]`;
        const r = obj(v, p, ["id", "design", "at", "facing"]);
        const at = arr(r.at, `${p}.at`, 2);
        if (at.length !== 2) fail(`${p}.at`, "expected [x, y]");
        return {
          id: str(r.id, `${p}.id`, ID),
          design: oneOf(r.design, `${p}.design`, PREFAB_FIXTURE_DESIGNS),
          at: [fine(at[0], `${p}.at[0]`), fine(at[1], `${p}.at[1]`)],
          facing: oneOf(r.facing, `${p}.facing`, FACE_NORMALS),
        };
      },
    );
  if (o.wakeBeside !== undefined) {
    doc.wakeBeside = str(o.wakeBeside, "wakeBeside", ID);
    const bunk = doc.mounts.find((m) => m.id === doc.wakeBeside);
    if (bunk?.attach !== "interior")
      fail("wakeBeside", `no interior module ${doc.wakeBeside}`);
  }
  if (o.serviceLines !== undefined) {
    doc.serviceLines = arr(
      o.serviceLines,
      "serviceLines",
      SHIP_PREFAB_LIMITS.serviceLines,
    ).map((v, i) => {
      const p = `serviceLines[${i}]`,
        r = obj(v, p, ["id", "kind", "from", "to", "corners"]);
      return {
        id: str(r.id, `${p}.id`, ID),
        kind: oneOf(r.kind, `${p}.kind`, PREFAB_LINE_KINDS),
        from: str(r.from, `${p}.from`, LINE_END),
        to: str(r.to, `${p}.to`, LINE_END),
        corners: arr(
          r.corners,
          `${p}.corners`,
          SHIP_PREFAB_LIMITS.lineCorners,
        ).map((c, j) => {
          const at = arr(c, `${p}.corners[${j}]`, 2);
          if (at.length !== 2) fail(`${p}.corners[${j}]`, "expected [x, y]");
          return [
            fine(at[0], `${p}.corners[${j}][0]`),
            fine(at[1], `${p}.corners[${j}][1]`),
          ];
        }),
      };
    });
    uniq(
      doc.serviceLines.map((v) => v.id),
      "serviceLines",
    );
  }
  if (tileCount > SHIP_PREFAB_LIMITS.tiles) fail("volumes", "too many tiles");
  uniq(
    doc.volumes.map((v) => v.id),
    "volumes",
  );
  uniq(
    doc.rooms.map((v) => v.id),
    "rooms",
  );
  uniq(
    doc.edges.map((v) => v.id),
    "edges",
  );
  uniq(
    doc.mounts.map((v) => v.id),
    "mounts",
  );
  uniq(
    doc.skylights.map((v) => v.id),
    "skylights",
  );
  if (doc.fixtures)
    uniq(
      doc.fixtures.map((v) => v.id),
      "fixtures",
    );
  if (doc.mountTiles) {
    uniq(
      doc.mountTiles.map((v) => v.id),
      "mountTiles",
    );
    const tiles = new Set(doc.mountTiles.map((t) => t.id));
    for (const m of doc.mounts)
      if (m.tile !== undefined && !tiles.has(m.tile))
        fail(`mounts.${m.id}`, `unknown mount tile ${m.tile}`);
  }
  if (isWayfarerGameplay(doc)) assertWayfarerPrefabContract(doc);
  return doc;
}

/** Parsed plans of ships in the world, by catalogue and text. Oldest use leaves first. */
const SHARED_PREFABS = new Map<string, ShipPrefabDocumentV1>();
const SHARED_PREFABS_KEPT = 64;
/** Nobody changes a shared plan, so what is derived from it is kept as long as the plan. */
const SHARED_DERIVED = new WeakMap<
  ShipPrefabDocumentV1,
  ReturnType<typeof keepDerived>
>();

/**
 * The plan stored with a placed ship, parsed once for all ships that carry the same one. What is
 * worked out from a plan is remembered by the plan object, so twenty ships of one kind then cost
 * as much as one. The result is shared: read it, never change it.
 */
export function sharedShipPrefab(
  value: unknown,
  catalog: string,
): ShipPrefabDocumentV1 {
  const key = `${catalog}\n${JSON.stringify(value)}`;
  let doc = SHARED_PREFABS.get(key);
  if (!doc) {
    doc = readShipPrefab(value);
    SHARED_DERIVED.set(doc, keepDerived(doc));
  }
  SHARED_PREFABS.delete(key);
  SHARED_PREFABS.set(key, doc);
  if (SHARED_PREFABS.size > SHARED_PREFABS_KEPT)
    SHARED_PREFABS.delete(SHARED_PREFABS.keys().next().value!);
  return doc;
}

export function parseShipPrefabJson(json: string): ShipPrefabDocumentV1 {
  if (json.length > SHIP_PREFAB_LIMITS.bytes)
    throw Error("Ship prefab exceeds the size limit");
  return readShipPrefab(JSON.parse(json));
}

/** Canonical JSON (stable key order) for hashing and publication. */
export function canonicalShipPrefabJson(doc: ShipPrefabDocumentV1): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.keys(v as object)
              .sort()
              .map((k) => [k, sort((v as Record<string, unknown>)[k])]),
          )
        : v;
  return JSON.stringify(sort(readShipPrefab(doc)));
}

// ---------------------------------------------------------------- derived geometry
export interface VolumeGeometry {
  volume: PrefabVolume;
  outline: Outline | null;
  /** Number of disconnected outer loops (valid volumes have exactly 1). */
  islands: number;
  z: [number, number];
  area: number;
  bounds: [number, number, number, number];
}

// A mount or sensor only needs tile extents. Polygon union is reserved for
// callers that also need the hull boundary, islands or surface area.
function tileBounds(volume: PrefabVolume): VolumeGeometry["bounds"] {
  if (!volume.tiles.length) return [0, 0, 0, 0];
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const tile of volume.tiles) {
    const [w, h] = placedTileSize(tile);
    minX = Math.min(minX, tile.x);
    minY = Math.min(minY, tile.y);
    maxX = Math.max(maxX, tile.x + w);
    maxY = Math.max(maxY, tile.y + h);
  }
  return [minX, minY, maxX, maxY];
}

/**
 * What one run over an unchanging document has already derived. Mount, button and fixture rules
 * each ask for the same outlines, cells and interior; on a ship with a long outline that was most
 * of the check. The memory lives only while `whileUnchanged` runs, because editors change their
 * documents between calls. Everything it hands out is shared: read it, never write to it.
 */
interface DerivedOnce {
  doc: ShipPrefabDocumentV1;
  volumes: Map<PrefabVolume, VolumeGeometry>;
  decks: Map<number, VolumeGeometry | null>;
  interiors: Map<
    PrefabComponentCatalog | undefined,
    Map<number, DerivedInterior>
  >;
  cells: Map<Outline, [number, number][]>;
  roomCells: Map<Outline, Map<PrefabRoom, [number, number][]>>;
}
let derivedOnce: DerivedOnce | null = null;

/** Run synchronous `work` that only reads `doc`, deriving each part of it at most once. */
export function whileUnchanged<T>(doc: ShipPrefabDocumentV1, work: () => T): T {
  return derivedOnce?.doc === doc
    ? work()
    : (SHARED_DERIVED.get(doc) ?? keepDerived(doc))(work);
}

/**
 * The same memory for several runs over one document that nobody changes any more: an editor
 * tries a piece at many places of the same design.
 */
export function keepDerived(
  doc: ShipPrefabDocumentV1,
): <T>(work: () => T) => T {
  const kept: DerivedOnce = {
    doc,
    volumes: new Map(),
    decks: new Map(),
    interiors: new Map(),
    cells: new Map(),
    roomCells: new Map(),
  };
  return (work) => {
    const outer = derivedOnce;
    derivedOnce = kept;
    try {
      return work();
    } finally {
      derivedOnce = outer;
    }
  };
}

function once<K, V>(known: Map<K, V> | undefined, key: K, derive: () => V): V {
  if (!known) return derive();
  if (!known.has(key)) known.set(key, derive());
  return known.get(key)!;
}

const outlineFullCells = (outline: Outline) =>
  once(derivedOnce?.cells, outline, () => fullCells(outline));

export function volumeGeometry(volume: PrefabVolume): VolumeGeometry {
  return once(derivedOnce?.volumes, volume, () => deriveVolume(volume));
}

function deriveVolume(volume: PrefabVolume): VolumeGeometry {
  const u = unionTiles(volume.tiles);
  const outline = u.outers.length
    ? { outer: u.outers[0], holes: u.holes }
    : null;
  const zOff = volume.deck * G.deck.pitchTexels;
  const baseZ = G.heightClasses[volume.height].z;
  return {
    volume,
    outline,
    islands: u.outers.length,
    z: [baseZ[0] + zOff, baseZ[1] + zOff],
    area:
      u.outers.reduce((s, o) => s + outlineArea({ outer: o, holes: [] }), 0) -
      (outline
        ? outline.holes.reduce(
            (s, h) => s + outlineArea({ outer: h, holes: [] }),
            0,
          )
        : 0),
    bounds: tileBounds(volume),
  };
}

export function prefabBounds(
  geoms: readonly Pick<VolumeGeometry, "volume" | "bounds">[],
): [number, number, number, number] {
  const b = geoms.filter((g) => g.volume.tiles.length).map((g) => g.bounds);
  if (!b.length) return [0, 0, 0, 0];
  return [
    Math.min(...b.map((v) => v[0])),
    Math.min(...b.map((v) => v[1])),
    Math.max(...b.map((v) => v[2])),
    Math.max(...b.map((v) => v[3])),
  ];
}

/** Ship origin used by rendering and authority: centre of deck 0's structure bounding box
 * (keeps deck-0 ship-local coordinates invariant when upper decks are stacked). */
export function prefabOrigin(doc: ShipPrefabDocumentV1): [number, number] {
  // Extending an anchored station must never move its collar or anything aboard.
  if (doc.id === "ind.s.station-core") return [7, 0];
  if (isWayfarerGameplay(doc)) return [0, 0];
  const deck0 = doc.volumes.filter((v) => v.deck === 0);
  const [x0, y0, x1, y1] = prefabBounds(
    (deck0.length ? deck0 : doc.volumes).map((volume) => ({
      volume,
      bounds: tileBounds(volume),
    })),
  );
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}

export interface MountPlacement {
  mount: PrefabMount;
  spec: PrefabComponentSpec | undefined;
  /** Plan footprint rectangle [x0, y0, x1, y1] (m). Face mounts: the strip just outside the face. */
  rect: [number, number, number, number];
  /**
   * Exact occupied rectangles for non-rectangular SCU-masked components (omitted when rectangular,
   * preserving exact legacy `MountPlacement` shape).
   */
  occupiedRects?: [number, number, number, number][];
  /** Optional keep-clear approach rectangles from `spec.scuFootprint.clearanceCells`. */
  clearanceRects?: [number, number, number, number][];
  /** Bottom and top in texels. */
  z: [number, number];
  /**
   * Component-frame quarter turns (counter-clockwise, as in ship-components.v1): the component's
   * +Y (forward / access side) points fore at 0, port at 1, aft at 2, starboard at 3.
   * Face mounts extend outward along the component's -Y, so an aft (rear) face is 0.
   */
  quarterTurns: 0 | 1 | 2 | 3;
  /** Component origin in the prefab plan (m): face = hardpoint centre on the face line, top = footprint
   * centre on the roof, interior = footprint centre on the floor. */
  anchor: [number, number];
  /** Component origin height (texels): face = hardpoint centre, top = roof plane, interior = floor top. */
  anchorZ: number;
  /** Host volume (top, face) or room (interior). */
  host: string | null;
  /** Face mounts are "rear" when the normal is aft. */
  rear: boolean;
}

const FORWARD_QT: Record<FaceNormal, 0 | 1 | 2 | 3> = {
  fore: 0,
  port: 1,
  aft: 2,
  starboard: 3,
};
const OPPOSITE_FACING: Record<FaceNormal, FaceNormal> = {
  fore: "aft",
  aft: "fore",
  port: "starboard",
  starboard: "port",
};
const OUTWARD_QT: Record<FaceNormal, 0 | 1 | 2 | 3> = {
  aft: 0,
  starboard: 1,
  fore: 2,
  port: 3,
};

/** Exact occupied plan rectangles of a placed mount (single `rect` for legacy components). */
export function mountOccupiedRects(
  place: Pick<MountPlacement, "rect" | "occupiedRects">,
): [number, number, number, number][] {
  return place.occupiedRects && place.occupiedRects.length > 0
    ? place.occupiedRects
    : [place.rect];
}

/** Optional keep-clear plan rectangles of a placed mount (empty for legacy components). */
export function mountClearanceRects(
  place: Pick<MountPlacement, "clearanceRects">,
): [number, number, number, number][] {
  return place.clearanceRects ?? [];
}

/** Plan extents (X, Y) of a footprint whose component frame is turned by qt. */
function planExtent(cells: [number, number], qt: number): [number, number] {
  return qt % 2 ? [cells[0], cells[1]] : [cells[1], cells[0]];
}

export interface MountTilePlacement {
  tile: PrefabMountTile;
  /** Plan footprint [x0, y0, x1, y1] (m). */
  rect: [number, number, number, number];
  /** Tile centre (m); the Blender kit piece origin. */
  centre: [number, number];
  /** Roof plane and top interface plane (texels). Items stand on z[1]. */
  z: [number, number];
  /** Kit piece rotation (degrees, counter-clockwise): the piece's +Y is its boresight. */
  rotDeg: number;
  /** Roof volume the tile stands on (highest volume under its centre). */
  host: string | null;
}

/** Kit piece rotation per facing: piece +Y (boresight) -> plan direction. */
const TILE_ROT_DEG: Record<FaceNormal, number> = {
  port: 0,
  aft: 90,
  starboard: 180,
  fore: 270,
};

export function placeMountTile(
  tile: PrefabMountTile,
  geoms: readonly VolumeGeometry[],
): MountTilePlacement {
  const n = G.mountSizes[tile.size].cells;
  const [x, y] = tile.at;
  const centre: [number, number] = [x + n / 2, y + n / 2];
  let host: VolumeGeometry | null = null;
  for (const g of geoms)
    if (
      g.outline &&
      insideOutline(g.outline, centre[0], centre[1]) &&
      (!host || g.z[1] > host.z[1])
    )
      host = g;
  const z0 = host ? host.z[1] : G.deck.roofTexels;
  return {
    tile,
    rect: [x, y, x + n, y + n],
    centre,
    z: [z0, z0 + mountTileHeightTexels(tile.kind)],
    rotDeg: TILE_ROT_DEG[tile.facing],
    host: host?.volume.id ?? null,
  };
}

/** Mounts carried by a tile, in slot order (document order). */
export function tileMounts(
  doc: Pick<ShipPrefabDocumentV1, "mounts">,
  tileId: string,
): PrefabMount[] {
  return doc.mounts.filter((m) => m.tile === tileId);
}

/** Tile context for placing tile mounts: the document's tiles and mounts. */
export type MountTileContext = Pick<
  ShipPrefabDocumentV1,
  "mounts" | "mountTiles"
> &
  Partial<Pick<ShipPrefabDocumentV1, "id" | "authoredGameplay">>;

export function placeMount(
  mount: PrefabMount,
  spec: PrefabComponentSpec | undefined,
  geoms: readonly VolumeGeometry[],
  ctx?: MountTileContext,
): MountPlacement {
  if (ctx?.id && isWayfarerGameplay(ctx as ShipPrefabDocumentV1)) {
    const accessOuter =
      (isWayfarerAccessProfile(ctx as ShipPrefabDocumentV1) ||
        isWayfarerHullAccessProfile(ctx as ShipPrefabDocumentV1)) &&
      (mount.id === "personnel-outer" || mount.id === "cargo-outer");
    const nativePose = WAYFARER_MOUNT_POSES[mount.id];
    const accessRcs =
      (isWayfarerAccessProfile(ctx as ShipPrefabDocumentV1) ||
        isWayfarerHullAccessProfile(ctx as ShipPrefabDocumentV1)) &&
      mount.id === "rcs-stern-p" &&
      mount.attach === "face" &&
      mount.normal === "port";
    const pose =
      (accessRcs && nativePose
        ? { ...nativePose, at: mount.at }
        : nativePose) ??
      (accessOuter && mount.attach === "edge"
        ? { at: mount.at, z: 0.1875, quarterTurns: 3 as const }
        : undefined);
    if (!pose) throw Error(`Unknown authored Wayfarer mount ${mount.id}`);
    const width = spec?.cells[0] ?? 1,
      depth = spec?.cells[1] ?? 1;
    return {
      mount,
      spec,
      rect: [
        pose.at[0] - (accessOuter ? width : depth) / 2,
        pose.at[1] - (accessOuter ? depth : width) / 2,
        pose.at[0] + (accessOuter ? width : depth) / 2,
        pose.at[1] + (accessOuter ? depth : width) / 2,
      ],
      z: [pose.z * 16, pose.z * 16 + (spec?.heightTexels ?? 16)],
      quarterTurns: pose.quarterTurns,
      anchor: [...pose.at],
      anchorZ: pose.z * 16,
      host: "hull",
      rear: mount.normal === "aft",
    };
  }
  const tile =
    mount.tile !== undefined
      ? ctx?.mountTiles?.find((t) => t.id === mount.tile)
      : undefined;
  if (tile && mount.attach === "top")
    return placeTileMount(mount, spec, tile, geoms, ctx!);
  const fallback = spec ? G.mountSizes[spec.sizeClass].cells : 1;
  const cells: [number, number] = spec
    ? [Math.max(spec.cells[0], 1), Math.max(spec.cells[1], 1)]
    : [fallback, fallback];
  const heightT = spec?.heightTexels ?? cells[0] * 16;
  if (mount.attach === "top" || mount.attach === "interior") {
    const qt = mount.attach === "top" ? 0 : FORWARD_QT[mount.normal ?? "fore"];
    const scuPlaced = spec?.scuFootprint
      ? placeScuFootprint(spec.scuFootprint, mount.at, qt)
      : null;
    const [ex, ey] = scuPlaced
      ? [
          scuPlaced.aabbM[2] - scuPlaced.aabbM[0],
          scuPlaced.aabbM[3] - scuPlaced.aabbM[1],
        ]
      : planExtent(cells, qt);
    const [x, y] = mount.at;
    const rect: [number, number, number, number] = [x, y, x + ex, y + ey];
    const occupiedRects = scuPlaced
      ? scuPlaced.occupiedRectsM.map((r): [number, number, number, number] => [
          r[0],
          r[1],
          r[2],
          r[3],
        ])
      : undefined;
    const clearanceRects =
      scuPlaced && scuPlaced.clearanceRectsM.length > 0
        ? scuPlaced.clearanceRectsM.map(
            (r): [number, number, number, number] => [r[0], r[1], r[2], r[3]],
          )
        : undefined;
    const anchor: [number, number] = [x + ex / 2, y + ey / 2];
    if (mount.attach === "interior")
      return {
        mount,
        spec,
        rect,
        ...(occupiedRects ? { occupiedRects } : {}),
        ...(clearanceRects ? { clearanceRects } : {}),
        z: [G.deck.floorTopTexels, G.deck.floorTopTexels + heightT],
        quarterTurns: qt,
        anchor,
        anchorZ: G.deck.floorTopTexels,
        host: null,
        rear: false,
      };
    let host: VolumeGeometry | null = null;
    const probePoint: [number, number] = occupiedRects
      ? [
          (occupiedRects[0][0] + occupiedRects[0][2]) / 2,
          (occupiedRects[0][1] + occupiedRects[0][3]) / 2,
        ]
      : anchor;
    for (const g of geoms)
      if (
        g.outline &&
        insideOutline(g.outline, probePoint[0], probePoint[1]) &&
        (!host || g.z[1] > host.z[1])
      )
        host = g;
    const z0 = host ? host.z[1] : G.deck.roofTexels;
    return {
      mount,
      spec,
      rect,
      ...(occupiedRects ? { occupiedRects } : {}),
      ...(clearanceRects ? { clearanceRects } : {}),
      z: [z0, z0 + heightT],
      quarterTurns: 0,
      anchor,
      anchorZ: z0,
      host: host?.volume.id ?? null,
      rear: false,
    };
  }
  const normal = mount.normal ?? "aft";
  const [nx, ny] = NORMAL_VECTOR[normal];
  const width = cells[0];
  const depth = cells[1];
  const along = normal === "fore" || normal === "aft" ? 1 : 0;
  const across = 1 - along;
  const lo: [number, number] = [0, 0];
  const hi: [number, number] = [0, 0];
  lo[along] = mount.at[along] - width / 2;
  hi[along] = mount.at[along] + width / 2;
  const out = along === 1 ? nx : ny;
  lo[across] = Math.min(mount.at[across], mount.at[across] + out * depth);
  hi[across] = Math.max(mount.at[across], mount.at[across] + out * depth);
  const rect: [number, number, number, number] = [lo[0], lo[1], hi[0], hi[1]];
  let host: VolumeGeometry | null = null;
  for (const g of geoms) {
    if (!g.outline) continue;
    for (const f of axisFaces(g.outline.outer)) {
      if (f.normal !== normal) continue;
      if (Math.abs(f.a[across] - mount.at[across]) > 1e-6) continue;
      const flo = Math.min(f.a[along], f.b[along]);
      const fhi = Math.max(f.a[along], f.b[along]);
      if (
        mount.at[along] - width / 2 >= flo - 1e-6 &&
        mount.at[along] + width / 2 <= fhi + 1e-6
      )
        host = g;
    }
    if (host) break;
  }
  const band = host?.z ?? G.heightClasses.deck.z;
  const z0 =
    mount.attach === "edge"
      ? G.deck.floorTopTexels
      : (mount.z ?? band[0] + Math.floor((band[1] - band[0] - heightT) / 2));
  return {
    mount,
    spec,
    rect,
    z: [z0, z0 + heightT],
    quarterTurns: OUTWARD_QT[normal],
    anchor: [mount.at[0], mount.at[1]],
    anchorZ: z0 + heightT / 2,
    host: host?.volume.id ?? null,
    rear: normal === "aft",
  };
}

/**
 * An item on a roof mount tile: it stands on the tile's top plane at its slot, turned so its
 * forward (+Y) points along the tile facing (the boresight or turret rest direction).
 */
function placeTileMount(
  mount: PrefabMount,
  spec: PrefabComponentSpec | undefined,
  tile: PrefabMountTile,
  geoms: readonly VolumeGeometry[],
  ctx: MountTileContext,
): MountPlacement {
  const tp = placeMountTile(tile, geoms);
  const on = tileMounts(ctx, tile.id);
  const slots = mountTileSlots(tile.size, on.length);
  const slot = slots[Math.max(0, on.indexOf(mount))] ?? [0, 0];
  const b = FACING_RADIANS[tile.facing];
  // Tile frame: along = boresight, across = its left (counter-clockwise).
  const ax = Math.cos(b),
    ay = Math.sin(b);
  const anchor: [number, number] = [
    tp.centre[0] + slot[1] * ax - slot[0] * ay,
    tp.centre[1] + slot[1] * ay + slot[0] * ax,
  ];
  const qt = FORWARD_QT[tile.facing];
  const cells: [number, number] = spec
    ? [Math.max(spec.cells[0], 1), Math.max(spec.cells[1], 1)]
    : [1, 1];
  const [ex, ey] = planExtent(cells, qt);
  const heightT = spec?.heightTexels ?? cells[0] * 16;
  const z0 = tp.z[1];
  return {
    mount,
    spec,
    rect: [
      anchor[0] - ex / 2,
      anchor[1] - ey / 2,
      anchor[0] + ex / 2,
      anchor[1] + ey / 2,
    ],
    z: [z0, z0 + heightT],
    quarterTurns: qt,
    anchor,
    anchorZ: z0,
    host: tp.host,
    rear: false,
  };
}

/** Fire (or sensor) arc of every weapon and sensor outside. Recorded for ship-weapon fire. */
export interface PrefabMountArc extends MountArc {
  mount: string;
  /** The roof tile it stands on. A side gun has none. */
  tile?: string;
  /** Barrels of a side gun over the datum of the hull, metres. */
  heightM?: number;
  component: string;
  category: string;
  /** Plan position of the item (m, prefab frame). */
  at: [number, number];
  /** The same place in the game frame, where no prefab gives it: stations. */
  origin?: [number, number];
  /** The hull it must not fire through and its barrels over the datum of that
   * hull, where no prefab gives them: stations. */
  own?: {
    hull: readonly {
      outline: {
        outer: readonly (readonly [number, number])[];
        holes: readonly (readonly (readonly [number, number])[])[];
      };
      roofM: number;
    }[];
    heightM: number;
  };
  rangeM: number;
  /** Linked items fire together; this is the number on the tile. */
  linked: number;
}

export function prefabMountArcs(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): PrefabMountArc[] {
  if (!doc.mountTiles) return [];
  const geoms = doc.volumes.map(volumeGeometry);
  const out: PrefabMountArc[] = [];
  for (const tile of doc.mountTiles) {
    const on = tileMounts(doc, tile.id);
    for (const m of on) {
      const spec = catalog.get(m.component);
      if (!spec) continue;
      const arc = mountArc(tile.kind, tile.size, tile.facing, spec);
      out.push({
        ...arc,
        mount: m.id,
        tile: tile.id,
        component: m.component,
        category: spec.category,
        at: placeMount(m, spec, geoms, doc).anchor,
        rangeM: spec.rangeM ?? 0,
        linked: on.length,
      });
    }
  }
  for (const m of doc.mounts) {
    const arc = sideGunArc(doc, m, catalog.get(m.component), geoms);
    if (arc) out.push(arc);
  }
  return out;
}

/** The arc of a side gun, by what is fitted to the mount; undefined for anything else. */
export function sideGunArc(
  doc: ShipPrefabDocumentV1,
  mount: PrefabMount,
  spec: PrefabComponentSpec | undefined,
  geoms: readonly VolumeGeometry[] = doc.volumes.map(volumeGeometry),
): PrefabMountArc | undefined {
  if (!doc.mountTiles || mount.attach !== "face" || !spec || !isSideGun(spec))
    return;
  const normal = mount.normal ?? "aft",
    place = placeMount(mount, spec, geoms, doc),
    out = sideGunAxisM(spec.sizeClass);
  return {
    kind: "fixed",
    boresightRad: FACING_RADIANS[normal],
    arcDeg: spec.arcDeg ?? 0,
    traverseDegPerS: spec.trackingDegPerS ?? 0,
    mount: mount.id,
    component: spec.id,
    category: spec.category,
    at: [
      place.anchor[0] + NORMAL_VECTOR[normal][0] * out,
      place.anchor[1] + NORMAL_VECTOR[normal][1] * out,
    ],
    heightM: place.anchorZ / 16,
    rangeM: spec.rangeM ?? 0,
    linked: 1,
  };
}

// ---------------------------------------------------------------- approach zones
/** Door jamb kept inside each end of a door: 1.5 m clear in a double (2 m) door. */
export const DOOR_JAMB_M = 0.25;
/** The same in a single (1 m) door: 0.75 m clear, room for one 0.6 m body. */
export const SINGLE_DOOR_JAMB_M = 0.125;
export const doorJambM = (spanM: number) =>
  spanM > 1 + 1e-6 ? DOOR_JAMB_M : SINGLE_DOOR_JAMB_M;
/** Keep-clear depth in front of a door's clear opening on each walkable side: one 0.6 m body plus margin. */
export const DOOR_APPROACH_DEPTH_M = 0.7;
/** Pilot approach: 0.875 m aft of the station (sim `prefabPilotPose`), kept clear as a square. */
/** Furniture may clip an approach zone corner by this much before it is moved. */
export const SOCKET_APPROACH_TOLERANCE_M = 0.1;
export const PILOT_APPROACH_OFFSET_M = 0.875;
export const PILOT_APPROACH_HALF_M = 0.4;
type Rect4 = [number, number, number, number];
export interface ApproachZone {
  /** Door id, or "pilot-approach". */
  id: string;
  /** Plan rectangle [x0, y0, x1, y1] (m). */
  rect: [number, number, number, number];
}
/** True when two plan rectangles share positive area (touching edges do not overlap). */
export function planRectsOverlap(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
  eps = 1e-6,
): boolean {
  return (
    a[0] < b[2] - eps &&
    b[0] < a[2] - eps &&
    a[1] < b[3] - eps &&
    b[1] < a[3] - eps
  );
}
/**
 * Plan rectangles that must stay walkable so furniture can never seal a door or the pilot seat:
 * the clear opening of every axis-aligned door extended DOOR_APPROACH_DEPTH_M into each side that
 * has floor (exterior hatches: the inside only), plus the pilot approach square.
 */
export function deckApproachZones(
  doors: readonly DerivedDoor[],
  station: readonly [number, number] | null,
  walkable: (x: number, y: number) => boolean,
): ApproachZone[] {
  const zones: ApproachZone[] = [];
  for (const d of doors) {
    const horizontal = Math.abs(d.a[1] - d.b[1]) < 1e-9;
    const vertical = Math.abs(d.a[0] - d.b[0]) < 1e-9;
    if (horizontal === vertical) continue;
    const along = horizontal ? 0 : 1;
    const jamb = doorJambM(Math.abs(d.a[along] - d.b[along]));
    const lo = Math.min(d.a[along], d.b[along]) + jamb;
    const hi = Math.max(d.a[along], d.b[along]) - jamb;
    if (hi <= lo) continue;
    const line = horizontal ? d.a[1] : d.a[0];
    const mid = (lo + hi) / 2;
    for (const side of [-1, 1]) {
      const probe = line + side * 0.5;
      if (!(horizontal ? walkable(mid, probe) : walkable(probe, mid))) continue;
      const n0 = Math.min(line, line + side * DOOR_APPROACH_DEPTH_M);
      const n1 = Math.max(line, line + side * DOOR_APPROACH_DEPTH_M);
      zones.push({
        id: d.id,
        rect: horizontal ? [lo, n0, hi, n1] : [n0, lo, n1, hi],
      });
    }
  }
  if (station) {
    const x = station[0] - PILOT_APPROACH_OFFSET_M;
    const y = station[1];
    zones.push({
      id: "pilot-approach",
      rect: [
        x - PILOT_APPROACH_HALF_M,
        y - PILOT_APPROACH_HALF_M,
        x + PILOT_APPROACH_HALF_M,
        y + PILOT_APPROACH_HALF_M,
      ],
    });
  }
  return zones;
}

// ---------------------------------------------------------------- interior derivation
export interface DerivedFloor {
  cell: [number, number];
  /** Exact supported rectangle for native boundary fragments; otherwise a 1m cell. */
  extentM?: readonly [number, number];
  kind: FloorKindId;
  room: string;
  /** Partial cells (sloped or curved hull) get a generated slab clipped to the outline. */
  partial: boolean;
}
export interface DerivedEdge {
  a: Pt;
  b: Pt;
  /** Edge type used for pressure/traversal. Exterior walls are always wall.full. */
  type: EdgeTypeId;
  /** Kit wall variant for opaque walls. */
  variant: WallVariantId;
  rooms: [string | null, string | null];
  exterior: boolean;
}
export interface DerivedDoor {
  id: string;
  a: Pt;
  b: Pt;
  type: EdgeTypeId;
  rooms: [string | null, string | null];
  exterior: boolean;
  /** Code-owned native profile clear width; absent retains the generic jamb rule. */
  clearWidthM?: number;
  /** Code-owned native profile, whose walls are not in the plan: end of the door behind which its
   * single leaf has room. */
  pocket?: -1 | 1;
}
export interface DerivedSocket {
  designId: string;
  room: string;
  /** Min corner (m) of the footprint in the ship plan. */
  at: [number, number];
  /** Plan footprint (m) after rotation. */
  size: [number, number];
  heightTexels: number;
  /** Direction the object's front faces. */
  facing: FaceNormal;
  control: boolean;
  /** Id of the hand-placed `doc.fixtures` entry; absent for room-type furniture. */
  fixture?: string;
}
export interface DerivedCompartment {
  id: string;
  rooms: string[];
}
export interface DerivedInterior {
  deck: number;
  volume: string | null;
  floors: DerivedFloor[];
  /** Exterior boundary walls, 250 mm inward. Non-axis runs are generated stepped walls. */
  exteriorWalls: DerivedEdge[];
  exteriorSlopes: { a: Pt; b: Pt; room: string | null; glass?: boolean }[];
  partitions: DerivedEdge[];
  doors: DerivedDoor[];
  posts: Pt[];
  sockets: DerivedSocket[];
  lights: {
    room: string;
    at: [number, number];
    colour: [number, number, number];
    area: number;
  }[];
  labels: { room: string; text: string; at: [number, number] }[];
  compartments: DerivedCompartment[];
  /** Pilot station (control seat centre, metres) when a control room exists. */
  station: { at: [number, number]; room: string } | null;
}

/**
 * Outline segments covered by canopy edges (type "canopy"): each runs counter-clockwise along the
 * loop from vertex a to vertex b. Axis segments are split into whole metres like exterior walls.
 */
export function canopySegments(
  doc: ShipPrefabDocumentV1,
  loop: readonly Pt[],
  deck = 0,
): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  const at = (p: readonly number[]) =>
    loop.findIndex(
      (q) => Math.abs(q[0] - p[0]) < 1e-6 && Math.abs(q[1] - p[1]) < 1e-6,
    );
  for (const e of doc.edges) {
    if (e.deck !== deck || !G.edgeTypes[e.type]?.exterior) continue;
    const ia = at(e.a);
    const ib = at(e.b);
    if (ia < 0 || ib < 0 || ia === ib) continue;
    for (let i = ia; i !== ib; i = (i + 1) % loop.length) {
      const p = loop[i];
      const q = loop[(i + 1) % loop.length];
      const axis = Math.abs(p[0] - q[0]) < 1e-9 || Math.abs(p[1] - q[1]) < 1e-9;
      const whole = [p, q].every(
        (v) =>
          Math.abs(v[0] - Math.round(v[0])) < 1e-9 &&
          Math.abs(v[1] - Math.round(v[1])) < 1e-9,
      );
      if (axis && whole) out.push(...unitSegments(p, q));
      else out.push([p, q]);
    }
  }
  return out;
}

const ekey = (a: Pt, b: Pt) => {
  const [p, q] =
    a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
  return `${p[0]},${p[1]}|${q[0]},${q[1]}`;
};

function unitSegments(a: Pt, b: Pt): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  const L = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]));
  const d: Pt = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  for (let u = 0; u < L; u++)
    out.push([
      [a[0] + d[0] * u, a[1] + d[1] * u],
      [a[0] + d[0] * (u + 1), a[1] + d[1] * (u + 1)],
    ]);
  return out;
}

/** Rooms and the cells they own on the deck volume (rect clipped to the outline). */
export function roomCells(
  room: PrefabRoom,
  outline: Outline,
): [number, number][] {
  const known =
    derivedOnce && once(derivedOnce.roomCells, outline, () => new Map());
  return once(known ?? undefined, room, () => findRoomCells(room, outline));
}

function findRoomCells(room: PrefabRoom, outline: Outline): [number, number][] {
  const out: [number, number][] = [];
  const [x0, y0, x1, y1] = room.rect;
  for (let x = x0; x < x1; x++)
    for (let y = y0; y < y1; y++) {
      const pts: Pt[] = [
        [x + 0.5, y + 0.5],
        [x + 0.1, y + 0.1],
        [x + 0.9, y + 0.1],
        [x + 0.1, y + 0.9],
        [x + 0.9, y + 0.9],
      ];
      if (pts.some(([px, py]) => insideOutline(outline, px, py)))
        out.push([x, y]);
    }
  return out;
}

export function deckVolume(
  doc: ShipPrefabDocumentV1,
  deck = 0,
): VolumeGeometry | null {
  const kept = derivedOnce?.doc === doc ? undefined : SHARED_DERIVED.get(doc);
  if (kept) return kept(() => deckVolume(doc, deck));
  return once(
    derivedOnce?.doc === doc ? derivedOnce.decks : undefined,
    deck,
    () => findDeckVolume(doc, deck),
  );
}

function findDeckVolume(
  doc: ShipPrefabDocumentV1,
  deck: number,
): VolumeGeometry | null {
  const g = doc.volumes
    .filter(
      (v) =>
        v.kind === "hull" &&
        v.deck === deck &&
        G.heightClasses[v.height].walkable,
    )
    .map(volumeGeometry);
  return g.find((x) => x.outline) ?? null;
}

export function deriveInterior(
  doc: ShipPrefabDocumentV1,
  deck = 0,
  catalog?: PrefabComponentCatalog,
): DerivedInterior {
  const kept = derivedOnce?.doc === doc ? undefined : SHARED_DERIVED.get(doc);
  if (kept) return kept(() => deriveInterior(doc, deck, catalog));
  const known =
    derivedOnce?.doc === doc
      ? once(derivedOnce.interiors, catalog, () => new Map())
      : undefined;
  return once(known, deck, () => workOutInterior(doc, deck, catalog));
}

function workOutInterior(
  doc: ShipPrefabDocumentV1,
  deck: number,
  catalog?: PrefabComponentCatalog,
): DerivedInterior {
  if (isWayfarerGameplay(doc)) {
    const native = wayfarerInterior(deck);
    return isWayfarerHullAccessProfile(doc)
      ? hullAccessInterior(native)
      : isWayfarerAccessProfile(doc)
        ? wayfarerAccessInterior(native)
        : native;
  }
  const empty: DerivedInterior = {
    deck,
    volume: null,
    floors: [],
    exteriorWalls: [],
    exteriorSlopes: [],
    partitions: [],
    doors: [],
    posts: [],
    sockets: [],
    lights: [],
    labels: [],
    compartments: [],
    station: null,
  };
  const vg = deckVolume(doc, deck);
  if (!vg || !vg.outline) return empty;
  const outline = vg.outline;
  const rooms = doc.rooms.filter((r) => r.deck === deck);
  const cellRoom = new Map<string, PrefabRoom>();
  const full = new Set(outlineFullCells(outline).map(([x, y]) => `${x},${y}`));
  const floors: DerivedFloor[] = [];
  const lowBowPolys = vg.volume.tiles
    .filter((t) => t.bow && !bowWalkable(t, vg.volume.height))
    .map((t) => placedTilePolygon(t));
  for (const room of rooms)
    for (const [x, y] of roomCells(room, outline)) {
      const k = `${x},${y}`;
      if (cellRoom.has(k)) continue;
      cellRoom.set(k, room);
      // Low roof bands remain part of the pressure room, but are not standing floors.
      if (
        lowBowPolys.length &&
        lowBowPolys.some((poly) => insidePolygon(poly, x + 0.5, y + 0.5))
      )
        continue;
      floors.push({
        cell: [x, y],
        kind: G.roomTypes[room.type].floor,
        room: room.id,
        partial: !full.has(k),
      });
    }
  const roomAt = (x: number, y: number) =>
    cellRoom.get(`${Math.floor(x)},${Math.floor(y)}`) ?? null;

  // Exterior walls along the outline (outer + holes), inward. Canopy runs are glazed and seal.
  const glassRuns = [outline.outer, ...outline.holes].flatMap((loop) =>
    canopySegments(doc, loop, deck),
  );
  const glass = {
    has: (a: Pt, b: Pt) =>
      glassRuns.some(([p, q]) => {
        const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
        const L2 = dx * dx + dy * dy;
        const on = (v: Pt) =>
          Math.abs(dx * (v[1] - p[1]) - dy * (v[0] - p[0])) <
            1e-6 * Math.sqrt(L2) &&
          (dx * (v[0] - p[0]) + dy * (v[1] - p[1])) / L2 > -1e-6 &&
          (dx * (v[0] - p[0]) + dy * (v[1] - p[1])) / L2 < 1 + 1e-6;
        return L2 > 1e-9 && on(a) && on(b);
      }),
  };
  const exteriorWalls: DerivedEdge[] = [];
  const exteriorSlopes: DerivedInterior["exteriorSlopes"] = [];
  const exteriorKeys = new Set<string>();
  for (const loop of [outline.outer, ...outline.holes]) {
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i];
      const q = loop[(i + 1) % loop.length];
      const axis = Math.abs(p[0] - q[0]) < 1e-9 || Math.abs(p[1] - q[1]) < 1e-9;
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const left: Pt = [-(q[1] - p[1]) / L, (q[0] - p[0]) / L];
      if (
        !axis ||
        Math.abs(p[0] - Math.round(p[0])) > 1e-9 ||
        Math.abs(p[1] - Math.round(p[1])) > 1e-9
      ) {
        const mid: Pt = [
          (p[0] + q[0]) / 2 + left[0] * 0.3,
          (p[1] + q[1]) / 2 + left[1] * 0.3,
        ];
        exteriorSlopes.push({
          a: p,
          b: q,
          room: roomAt(mid[0], mid[1])?.id ?? null,
          glass: glass.has(p, q),
        });
        continue;
      }
      for (const [a, b] of unitSegments(p, q)) {
        const mid: Pt = [
          (a[0] + b[0]) / 2 + left[0] * 0.5,
          (a[1] + b[1]) / 2 + left[1] * 0.5,
        ];
        const room = roomAt(mid[0], mid[1]);
        const styles = room
          ? G.roomTypes[room.type].walls
          : (["wall"] as WallVariantId[]);
        const variant =
          hash01("ext2", a[0], a[1]) < 0.7
            ? styles[Math.floor(hash01("ext", a[0], a[1]) * styles.length)]
            : "wall";
        exteriorKeys.add(ekey(a, b));
        const glazed = glass.has(a, b);
        exteriorWalls.push({
          a,
          b,
          type: glazed ? "canopy" : "wall.full",
          variant: glazed ? "glazed" : variant,
          rooms: [room?.id ?? null, null],
          exterior: true,
        });
      }
    }
  }

  // Edge features on this deck, split into unit segments.
  const features = doc.edges.filter((e) => e.deck === deck);
  const doorFeatures = features.filter((e) => G.edgeTypes[e.type].door);
  const overrideFeatures = features.filter((e) => !G.edgeTypes[e.type].door);
  const doorKeys = new Map<string, PrefabEdge>();
  for (const e of doorFeatures)
    for (const [a, b] of unitSegments(e.a, e.b)) doorKeys.set(ekey(a, b), e);
  const overrideKeys = new Map<string, PrefabEdge>();
  for (const e of overrideFeatures)
    for (const [a, b] of unitSegments(e.a, e.b))
      overrideKeys.set(ekey(a, b), e);

  // Partitions: unit edges between two different room cells (or a room and a void cell) inside the hull.
  const partitions: DerivedEdge[] = [];
  const vertexDirs = new Map<string, string[]>();
  const addDir = (v: Pt, d: string) => {
    const k = `${v[0]},${v[1]}`;
    if (!vertexDirs.has(k)) vertexDirs.set(k, []);
    vertexDirs.get(k)!.push(d);
  };
  const seen = new Set<string>();
  const cells = [...cellRoom.keys()]
    .map((k) => k.split(",").map(Number) as [number, number])
    .sort((m, n) => m[0] - n[0] || m[1] - n[1]);
  for (const [cx, cy] of cells) {
    const here = cellRoom.get(`${cx},${cy}`)!;
    const sides: [Pt, Pt, number, number][] = [
      [[cx, cy], [cx + 1, cy], cx, cy - 1],
      [[cx, cy + 1], [cx + 1, cy + 1], cx, cy + 1],
      [[cx, cy], [cx, cy + 1], cx - 1, cy],
      [[cx + 1, cy], [cx + 1, cy + 1], cx + 1, cy],
    ];
    for (const [a, b, ox, oy] of sides) {
      const k = ekey(a, b);
      if (seen.has(k) || exteriorKeys.has(k)) continue;
      seen.add(k);
      const other = cellRoom.get(`${ox},${oy}`) ?? null;
      if (other === here) continue;
      const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const normal: Pt = a[1] === b[1] ? [0, 0.01] : [0.01, 0];
      if (
        !insideOutline(outline, mid[0] + normal[0], mid[1] + normal[1]) ||
        !insideOutline(outline, mid[0] - normal[0], mid[1] - normal[1])
      )
        continue;
      if (doorKeys.has(k)) {
        addDir(a, "door");
        addDir(b, "door");
        continue;
      }
      const ov = overrideKeys.get(k);
      const types = [here.type, other?.type].filter(Boolean) as RoomTypeId[];
      const host = types.filter((t) => t !== "corridor")[0] ?? types[0];
      const styles = G.roomTypes[host].walls;
      let variant =
        styles[Math.floor(hash01("part", a[0], a[1]) * styles.length)];
      if (types.includes("corridor") && hash01("cl", a[0], a[1]) < 0.35)
        variant = "light";
      const type: EdgeTypeId = ov ? ov.type : "wall.full";
      if (type === "open") continue;
      partitions.push({
        a,
        b,
        type,
        variant,
        rooms: [here.id, other?.id ?? null],
        exterior: false,
      });
      addDir(a, a[1] === b[1] ? "h" : "v");
      addDir(b, a[1] === b[1] ? "h" : "v");
    }
  }

  const doors: DerivedDoor[] = doorFeatures.map((e) => {
    const [a, b] = [e.a as Pt, e.b as Pt];
    const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const n: Pt = a[1] === b[1] ? [0, 0.5] : [0.5, 0];
    const r1 = roomAt(
      mid[0] + n[0] - (a[1] === b[1] ? 0.5 : 0),
      mid[1] + n[1] - (a[1] === b[1] ? 0 : 0.5),
    );
    const r2 = roomAt(
      mid[0] - n[0] - (a[1] === b[1] ? 0.5 : 0),
      mid[1] - n[1] - (a[1] === b[1] ? 0 : 0.5),
    );
    const exterior = unitSegments(a, b).every(([p, q]) =>
      exteriorKeys.has(ekey(p, q)),
    );
    return {
      id: e.id,
      a,
      b,
      type: e.type,
      rooms: [r1?.id ?? null, r2?.id ?? null],
      exterior,
    };
  });
  // Edge mounts (exterior airlocks, cargo doors) open the exterior wall they sit on (deck 0).
  if (deck === 0)
    for (const m of doc.mounts) {
      if (m.attach !== "edge" || !m.normal) continue;
      const spec = catalog?.get(m.component);
      const width = spec ? Math.max(1, spec.cells[0]) : 2;
      const along = m.normal === "fore" || m.normal === "aft" ? 1 : 0;
      const a: Pt =
        along === 1
          ? [m.at[0], m.at[1] - width / 2]
          : [m.at[0] - width / 2, m.at[1]];
      const b: Pt =
        along === 1
          ? [m.at[0], m.at[1] + width / 2]
          : [m.at[0] + width / 2, m.at[1]];
      const [nx, ny] = NORMAL_VECTOR[m.normal];
      const inside = roomAt(
        (a[0] + b[0]) / 2 - nx * 0.5,
        (a[1] + b[1]) / 2 - ny * 0.5,
      );
      const cargo =
        (spec?.category ?? "").includes("cargo") ||
        m.component.startsWith("cargo-door");
      doors.push({
        id: m.id,
        a,
        b,
        type: cargo ? "door.blast" : "door.airlock",
        rooms: [inside?.id ?? null, null],
        exterior: true,
        ...(fleetAccessDoorClearance(doc, m.id)
          ? { clearWidthM: fleetAccessDoorClearance(doc, m.id)!.clearWidthM }
          : {}),
      });
    }
  // Doors on the exterior replace the wall segments they occupy.
  const exteriorDoorKeys = new Set(
    doors
      .filter((d) => d.exterior)
      .flatMap((d) => unitSegments(d.a, d.b).map(([p, q]) => ekey(p, q))),
  );
  const exteriorFinal = exteriorWalls.filter(
    (w) => !exteriorDoorKeys.has(ekey(w.a, w.b)),
  );

  const posts: Pt[] = [];
  for (const [k, dirs] of [...vertexDirs.entries()].sort()) {
    const walls = dirs.filter((d) => d !== "door");
    // Posts only where three or four walls meet (T and X junctions): straight runs, L corners,
    // wall ends and door jambs stay clean so the deck reads as rooms, not a colonnade.
    if (walls.length < 3) continue;
    posts.push(k.split(",").map(Number) as unknown as Pt);
  }

  // Sockets, lights and labels per room.
  const sockets: DerivedSocket[] = [];
  const lights: DerivedInterior["lights"] = [];
  const labels: DerivedInterior["labels"] = [];
  let station: DerivedInterior["station"] = null;
  const floorsByRoom = new Map<string, DerivedFloor[]>();
  for (const f of floors) {
    let list = floorsByRoom.get(f.room);
    if (!list) {
      list = [];
      floorsByRoom.set(f.room, list);
    }
    list.push(f);
  }
  const [ox0, , ox1] = vg.bounds;
  for (const room of rooms) {
    const roomFloors = floorsByRoom.get(room.id) ?? [];
    const own = roomFloors.filter((f) => !f.partial).map((f) => f.cell);
    if (!own.length) continue;
    const x0 = Math.min(...own.map((c) => c[0]));
    const y0 = Math.min(...own.map((c) => c[1]));
    const x1 = Math.max(...own.map((c) => c[0])) + 1;
    const y1 = Math.max(...own.map((c) => c[1])) + 1;
    const spec = G.roomTypes[room.type];
    const area = roomFloors.length;
    lights.push({
      room: room.id,
      at: [(x0 + x1) / 2, (y0 + y1) / 2],
      colour: spec.light,
      area,
    });
    labels.push({
      room: room.id,
      text: room.label,
      at: [(x0 + x1) / 2, (y0 + y1) / 2],
    });
    if (room.cargoGrid || room.placedOnly) continue;
    if (spec.control) {
      // Control rooms: the pilot seat faces fore on the room's centre line near the bow end;
      // consoles sit ahead of it (their operator looks fore) and banks behind it (worked from the
      // room side, so their operator looks aft). See the facing convention in ship-furniture.ts.
      const cy = (y0 + y1) / 2;
      const bowward = x1 > (ox0 + ox1) / 2;
      const seatX = bowward ? x1 - 1.6 : x0 + 1.0;
      for (const [designId, w, d, h] of spec.sockets) {
        const sw = w * TEXEL;
        const sd = d * TEXEL;
        let at: [number, number];
        if (designId.endsWith("pilot-seat")) at = [seatX - sd / 2, cy - sw / 2];
        else if (designId.endsWith("command-console"))
          at = [Math.min(seatX + 0.55, x1 - 0.3 - sd), cy - sw / 2];
        else at = [Math.max(x0 + 0.3, seatX - 1.4 - sd), cy - sw / 2];
        if (at[0] < x0 + 0.2 || at[0] + sd > x1 - 0.2 || sw > y1 - y0 - 0.4)
          continue;
        const control = designId.endsWith("pilot-seat");
        const behindSeat = !control && !designId.endsWith("command-console");
        sockets.push({
          designId,
          room: room.id,
          at,
          size: [sd, sw],
          heightTexels: h,
          facing: behindSeat ? "aft" : "fore",
          control,
        });
        if (control)
          station = { at: [at[0] + sd / 2, at[1] + sw / 2], room: room.id };
      }
      continue;
    }
    // Other rooms: along the longest side without a door, facing into the room.
    const doorSides = new Set<string>();
    for (const d of doors) {
      if (!d.rooms.includes(room.id)) continue;
      if (d.a[1] === d.b[1])
        doorSides.add(
          Math.abs(d.a[1] - y0) < Math.abs(d.a[1] - y1) ? "south" : "north",
        );
      else
        doorSides.add(
          Math.abs(d.a[0] - x0) < Math.abs(d.a[0] - x1) ? "west" : "east",
        );
    }
    const sidesAll = [
      { side: "north", len: x1 - x0, facing: "starboard" as FaceNormal },
      { side: "south", len: x1 - x0, facing: "port" as FaceNormal },
      { side: "west", len: y1 - y0, facing: "fore" as FaceNormal },
      { side: "east", len: y1 - y0, facing: "aft" as FaceNormal },
    ];
    const free = sidesAll.filter((s) => !doorSides.has(s.side));
    const pick = (free.length ? free : sidesAll).sort(
      (m, n) => n.len - m.len,
    )[0];
    const centred = room.type === "engineering";
    let u = 0.35;
    for (const [designId, w, d, h] of spec.sockets) {
      const sw = w * TEXEL;
      const sd = d * TEXEL;
      if (u + sw > pick.len - 0.3) break;
      let at: [number, number];
      let size: [number, number];
      if (centred) {
        size = [sw, sd];
        at = [(x0 + x1) / 2 - sw / 2, (y0 + y1) / 2 - sd / 2];
      } else if (pick.side === "north") {
        size = [sw, sd];
        at = [x0 + u, y1 - 0.3 - sd];
      } else if (pick.side === "south") {
        size = [sw, sd];
        at = [x0 + u, y0 + 0.3];
      } else if (pick.side === "west") {
        size = [sd, sw];
        at = [x0 + 0.3, y0 + u];
      } else {
        size = [sd, sw];
        at = [x1 - 0.3 - sd, y0 + u];
      }
      sockets.push({
        designId,
        room: room.id,
        at,
        size,
        heightTexels: h,
        // Fixtures open into the room; a wall console's operator looks at the wall.
        facing:
          interiorArtQuarterTurns(designId) === 2
            ? OPPOSITE_FACING[pick.facing]
            : pick.facing,
        control: false,
      });
      u += sw + 0.3;
      if (centred) break;
    }
  }

  // Pressure compartments: rooms joined by non-sealing edges (half walls, open edges).
  const parent = new Map(rooms.map((r) => [r.id, r.id]));
  const find = (x: string): string =>
    parent.get(x) === x ? x : find(parent.get(x)!);
  for (const e of features)
    if (!G.edgeTypes[e.type].seals)
      for (const [a, b] of unitSegments(e.a, e.b)) {
        const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const n: Pt = a[1] === b[1] ? [0, 0.5] : [0.5, 0];
        const r1 = roomAt(mid[0] + n[0], mid[1] + n[1]);
        const r2 = roomAt(mid[0] - n[0], mid[1] - n[1]);
        if (r1 && r2 && r1 !== r2) parent.set(find(r1.id), find(r2.id));
      }
  const groups = new Map<string, string[]>();
  for (const r of rooms) {
    const k = find(r.id);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r.id);
  }
  const compartments = [...groups.values()].map((rs, i) => ({
    id: `compartment-${i + 1}`,
    rooms: rs,
  }));

  // A pilot console component (station "pilot") overrides the derived seat socket (deck 0).
  if (deck === 0 && catalog)
    for (const m of doc.mounts) {
      if (m.attach !== "interior") continue;
      const spec = catalog.get(m.component);
      if (spec?.station !== "pilot") continue;
      const mp = placeMount(m, spec, []);
      const room = roomAt(mp.anchor[0], mp.anchor[1]);
      if (room) {
        station = { at: mp.anchor, room: room.id };
        break;
      }
    }

  // With a chair in front of the console the pilot sits there, and not in the console.
  const chair = deck === 0 ? prefabPilotChair(doc, catalog) : null;
  if (chair && station)
    station = { at: [chair.at[0], chair.at[1]], room: station.room };

  // One object per footprint: a room-type socket gives way to an interior module that occupies
  // it (the engineering reactor socket under a mounted reactor, the quarters bunk under a bunk
  // module, the command console under a helm). Every consumer (dresser, collision, stats) sees
  // the same set, so nothing is drawn or counted twice.
  const moduleRects =
    deck === 0 && catalog
      ? doc.mounts
          .filter((m) => m.attach === "interior" && catalog.get(m.component))
          .map((m) => placeMount(m, catalog.get(m.component), []).rect)
      : [];
  // Hand-placed storage fixtures stand exactly where authored: never dropped under a module or
  // nudged (validateShipPrefab reports one that blocks a door, button or module). Room-type
  // furniture gives way to them.
  const fixtureSockets: DerivedSocket[] = [];
  if (deck === 0)
    for (const f of doc.fixtures ?? []) {
      const size = fixtureSize(f);
      const room = roomAt(f.at[0] + size[0] / 2, f.at[1] + size[1] / 2);
      if (!room) continue;
      fixtureSockets.push({
        designId: f.design,
        room: room.id,
        at: [f.at[0], f.at[1]],
        size,
        heightTexels: fixtureDesignTexels(f.design)[2],
        facing: f.facing,
        control: f.design === PILOT_CHAIR,
        fixture: f.id,
      });
    }
  const fixtureRects = fixtureSockets.map((s): Rect4 => [
    s.at[0],
    s.at[1],
    s.at[0] + s.size[0],
    s.at[1] + s.size[1],
  ]);
  const freeSockets = sockets.filter((s) => {
    if (chair && s.control) return false;
    const r = [s.at[0], s.at[1], s.at[0] + s.size[0], s.at[1] + s.size[1]];
    return ![...moduleRects, ...fixtureRects].some(
      (q) => r[0] < q[2] && q[0] < r[2] && r[1] < q[3] && q[1] < r[3],
    );
  });

  // Room furniture never stands in a door or pilot approach: those sockets are skipped so the
  // dressed deck and the authoritative walking obstacles (sim/prefab-deck-objects) agree.
  const approaches = deckApproachZones(
    doors,
    station?.at ?? null,
    (x, y) => roomAt(x, y) !== null,
  );
  const socketRect = (s: DerivedSocket, dx = 0, dy = 0): Rect4 => [
    s.at[0] + dx,
    s.at[1] + dy,
    s.at[0] + s.size[0] + dx,
    s.at[1] + s.size[1] + dy,
  ];
  const clearSockets: DerivedSocket[] = [];
  for (const s of freeSockets) {
    const blocked = (r: Rect4) =>
      approaches.some((z) => planRectsOverlap(z.rect, r)) ||
      clearSockets.some((o) => planRectsOverlap(socketRect(o), r)) ||
      fixtureRects.some((q) => planRectsOverlap(q, r)) ||
      // Never nudged onto an interior module (e.g. the helm console the pilot sits at).
      moduleRects.some((q) => planRectsOverlap(q, r));
    if (
      s.control ||
      // A corner intruding by at most SOCKET_APPROACH_TOLERANCE_M still leaves the doorway
      // walkable; placed sockets (and their bound containers) stay where they were.
      !approaches.some((z) =>
        planRectsOverlap(z.rect, socketRect(s), SOCKET_APPROACH_TOLERANCE_M),
      )
    ) {
      clearSockets.push(s);
      continue;
    }
    // Nudge the smallest distance out of the approach zones, staying 0.2 m inside the room.
    const own = floors.filter((f) => f.room === s.room).map((f) => f.cell);
    const bounds: Rect4 = [
      Math.min(...own.map((c) => c[0])) + 0.2,
      Math.min(...own.map((c) => c[1])) + 0.2,
      Math.max(...own.map((c) => c[0])) + 0.8,
      Math.max(...own.map((c) => c[1])) + 0.8,
    ];
    const r = socketRect(s);
    const shifts = approaches
      .filter((z) => planRectsOverlap(z.rect, r))
      .flatMap((z) => [
        [z.rect[0] - r[2], 0],
        [z.rect[2] - r[0], 0],
        [0, z.rect[1] - r[3]],
        [0, z.rect[3] - r[1]],
      ])
      .sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
    for (const [dx, dy] of shifts) {
      const q = socketRect(s, dx, dy);
      if (
        q[0] < bounds[0] - 1e-9 ||
        q[1] < bounds[1] - 1e-9 ||
        q[2] > bounds[2] + 1e-9 ||
        q[3] > bounds[3] + 1e-9 ||
        blocked(q)
      )
        continue;
      clearSockets.push({ ...s, at: [q[0] + 0, q[1] + 0] });
      break;
    }
  }

  return {
    deck,
    volume: vg.volume.id,
    floors,
    exteriorWalls: exteriorFinal,
    exteriorSlopes,
    partitions,
    doors,
    posts,
    sockets: [...clearSockets, ...fixtureSockets],
    lights,
    labels,
    compartments,
    station,
  };
}

// ---------------------------------------------------------------- validation
export type PrefabIssueRef =
  | { kind: "document" }
  | { kind: "volume"; id: string; tile?: number }
  | { kind: "room"; id: string }
  | { kind: "edge"; id: string }
  | { kind: "mount"; id: string }
  | { kind: "tile"; id: string }
  | { kind: "skylight"; id: string }
  | { kind: "logic"; id: string }
  | { kind: "fixture"; id: string };

export interface PrefabIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  ref: PrefabIssueRef;
}

const rectsOverlap = (a: readonly number[], b: readonly number[]) =>
  a[0] < b[2] - 1e-9 &&
  b[0] < a[2] - 1e-9 &&
  a[1] < b[3] - 1e-9 &&
  b[1] < a[3] - 1e-9;

/** A roof footprint must lie on the hull roof at one height (0.25 m sampling). */
function roofFootprintIssue(
  rect: readonly number[],
  geoms: readonly VolumeGeometry[],
): { code: string; message: string } | null {
  const [x0, y0, x1, y1] = rect;
  let hostZ: number | null = null;
  for (let x = x0 + 0.125; x < x1; x += 0.25)
    for (let y = y0 + 0.125; y < y1; y += 0.25) {
      let z: number | null = null;
      for (const g of geoms)
        if (g.outline && insideOutline(g.outline, x, y))
          z = Math.max(z ?? -1, g.z[1]);
      if (z === null)
        return { code: "off-hull", message: "footprint leaves the hull roof" };
      if (hostZ !== null && z !== hostZ)
        return { code: "uneven", message: "footprint spans two roof heights" };
      hostZ = z;
    }
  return null;
}

const SIZE_NUMBER: Record<MountSizeId, number> = {
  SM: 0,
  MD: 1,
  LG: 2,
  XL: 3,
  XXL: 4,
};
/** "a size-2 (LG) turret mount holds 1 x MD or 2 x SM" for validation messages. */
export function mountTileCapacityText(
  kind: MountTileKind,
  size: MountSizeId,
): string {
  const configs = [1, 2, 4]
    .map((n) => [n, mountTileCapacity(kind, size, n)] as const)
    .filter(([, s]) => s)
    .map(([n, s]) => `${n} x ${s} (size ${SIZE_NUMBER[s!]})`);
  return `a size-${SIZE_NUMBER[size]} (${size}) ${kind} mount holds ${configs.join(" or ")}`;
}

const SIZE_FREE = new Set(["weapon", "sensor", "power", "thermal"]);
/** Validate one roof mount tile and the items on it. */
export function validateMountTile(
  doc: ShipPrefabDocumentV1,
  tile: PrefabMountTile,
  catalog: PrefabComponentCatalog,
  geoms: readonly VolumeGeometry[] = doc.volumes.map(volumeGeometry),
): PrefabIssue[] {
  const issues: PrefabIssue[] = [];
  const ref = { kind: "tile" as const, id: tile.id };
  const push = (severity: "error" | "warning", code: string, message: string) =>
    issues.push({ severity, code, message, ref });
  const label = `${tile.size} ${tile.kind} mount`;
  const tp = placeMountTile(tile, geoms);
  const roof = roofFootprintIssue(tp.rect, geoms);
  if (roof) push("error", `tile.${roof.code}`, `${label} ${roof.message}`);
  for (const s of doc.skylights)
    if (
      rectsOverlap(tp.rect, [
        s.at[0],
        s.at[1],
        s.at[0] + s.size[0],
        s.at[1] + s.size[1],
      ])
    )
      push("error", "tile.skylight", `${label} overlaps skylight ${s.id}`);
  for (const o of doc.mountTiles ?? [])
    if (
      o.id !== tile.id &&
      rectsOverlap(tp.rect, placeMountTile(o, geoms).rect)
    )
      push("error", "tile.overlap", `${label} overlaps mount tile ${o.id}`);
  const items = tileMounts(doc, tile.id);
  if (!items.length) {
    push("warning", "tile.empty", `${label} carries nothing`);
    return issues;
  }
  const specs = items.map((m) => catalog.get(m.component));
  if (new Set(items.map((m) => m.component)).size > 1)
    push(
      "error",
      "tile.mixed",
      `Linked items on one mount must be identical (${[...new Set(items.map((m) => m.component))].join(", ")})`,
    );
  const max = mountTileCapacity(tile.kind, tile.size, items.length);
  if (!max)
    push(
      "error",
      "tile.config",
      `${items.length} items do not fit: ${mountTileCapacityText(tile.kind, tile.size)}`,
    );
  else
    for (const sp of specs)
      if (
        sp &&
        !mountTileAccepts(tile.kind, tile.size, items.length, sp.sizeClass)
      ) {
        push(
          "error",
          "tile.item-size",
          `${sp.label} is ${sp.sizeClass}: ${mountTileCapacityText(tile.kind, tile.size)}${tile.kind === "turret" ? " (turret mounts carry one size smaller)" : ""}`,
        );
        break;
      }
  return issues;
}

/** Validate one mount against the ship (used for live green/red placement feedback). */
export function validateMount(
  doc: ShipPrefabDocumentV1,
  mount: PrefabMount,
  catalog: PrefabComponentCatalog,
  geoms: readonly VolumeGeometry[] = doc.volumes.map(volumeGeometry),
  others: readonly PrefabMount[] = doc.mounts.filter((m) => m.id !== mount.id),
): PrefabIssue[] {
  const issues: PrefabIssue[] = [];
  const ref = { kind: "mount" as const, id: mount.id };
  const err = (code: string, message: string) =>
    issues.push({ severity: "error", code, message, ref });
  const spec = catalog.get(mount.component);
  if (!spec) {
    err("mount.unknown-component", `Unknown component ${mount.component}`);
    return issues;
  }
  const size = G.blueprintSizeClasses[doc.sizeClass];
  // Guns, and what feeds and cools them, may be of any size: room, power, heat and mass decide
  // (owner, 2026-12-24). Edge openings (airlocks/doors) are hull doors, not weapon/engine mounts.
  if (
    !SIZE_FREE.has(spec.category) &&
    mount.attach !== "edge" &&
    mountSizeRank(spec.sizeClass) > mountSizeRank(size.maxMount)
  )
    err(
      "mount.size-class",
      `${spec.label} is ${spec.sizeClass}; a size-${doc.sizeClass} blueprint allows up to ${size.maxMount}`,
    );
  const place = placeMount(mount, spec, geoms, doc);
  if (
    spec.scuFootprint &&
    (mount.attach === "interior" || mount.attach === "top") &&
    !isRotationAllowed(spec.scuFootprint, place.quarterTurns)
  ) {
    err(
      "mount.rotation",
      `${spec.label} does not allow rotation ${place.quarterTurns}`,
    );
  }
  // 2026-09-29 mount rules (documents with `mountTiles`): weapons and sensors only on roof mount
  // tiles; only propulsion, side guns and lamps on side/aft faces (edge openings are hull doors, not mounts).
  const strict = doc.mountTiles !== undefined;
  const onTile = mount.tile !== undefined;
  if (onTile) {
    const tile = doc.mountTiles?.find((t) => t.id === mount.tile);
    if (!tile) {
      err("mount.tile-unknown", `Mount tile ${mount.tile} does not exist`);
      return issues;
    }
    if (!mountTileRequired(spec.category))
      err(
        "mount.tile-category",
        `${spec.label} is not a weapon or sensor; mount tiles carry only weapons and sensors`,
      );
    if (!spec.attach.includes("top"))
      err("mount.attach", `${spec.label} cannot mount on the roof`);
    if (mount.at[0] !== tile.at[0] || mount.at[1] !== tile.at[1])
      err(
        "mount.tile-at",
        `${spec.label} must share its tile's position (${tile.at.join(", ")})`,
      );
    // The tile validates its own roof footprint, overlaps and size configuration.
    return issues;
  }
  if (strict && mount.attach === "top" && mountTileRequired(spec.category))
    err(
      "mount.tile-required",
      `${spec.label} must sit on a roof mount tile (fixed or turret)`,
    );
  if (strict && mount.attach === "face" && spec.category !== "propulsion") {
    const along =
      mount.normal === "port" || mount.normal === "starboard" ? 0 : 1;
    if (!isSideGun(spec) && !hasShipHead(spec.id))
      err(
        "mount.side-engines-only",
        `Only engines, side guns, lamps and cameras mount on side or aft faces; move ${spec.label} to the roof`,
      );
    else if (!Number.isInteger(mount.at[along] - spec.cells[0] / 2))
      err("mount.face-grid", `${spec.label} must stand on whole tiles`);
  }
  if (mount.attach === "interior") {
    if (!spec.attach.includes("interior"))
      err("mount.attach", `${spec.label} is not an interior module`);
    const deck = deckVolume(doc, 0);
    if (!deck?.outline)
      err("mount.no-deck", "Interior modules need a walkable deck");
    else {
      const cellRoom = new Map<string, string>();
      for (const room of doc.rooms)
        for (const [x, y] of roomCells(room, deck.outline))
          if (!cellRoom.has(`${x},${y}`)) cellRoom.set(`${x},${y}`, room.id);
      const full = new Set(
        outlineFullCells(deck.outline).map(([x, y]) => `${x},${y}`),
      );
      const rooms = new Set<string>();
      let outside = false;
      for (const [x0, y0, x1, y1] of mountOccupiedRects(place)) {
        for (let x = x0 + 0.125; x < x1; x += 0.25)
          for (let y = y0 + 0.125; y < y1; y += 0.25) {
            const k = `${Math.floor(x)},${Math.floor(y)}`;
            const r = cellRoom.get(k);
            if (!r || !full.has(k)) outside = true;
            else rooms.add(r);
          }
      }
      if (outside)
        err(
          "mount.off-floor",
          `${spec.label} must sit on whole floor cells inside a room`,
        );
      else if (rooms.size > 1)
        err("mount.two-rooms", `${spec.label} straddles a room boundary`);
    }
  } else if (mount.attach === "edge") {
    if (!spec.attach.includes("edge"))
      err(
        "mount.attach",
        `${spec.label} is not an exterior opening (edge) component`,
      );
    const deck = deckVolume(doc, 0);
    const along = mount.normal === "fore" || mount.normal === "aft" ? 1 : 0;
    if (
      !Number.isInteger(mount.at[1 - along]) ||
      !Number.isInteger(mount.at[along] - spec.cells[0] / 2)
    )
      err("mount.edge-grid", `${spec.label} must span whole wall cells`);
    if (!deck?.outline || place.host !== deck.volume.id)
      err(
        "mount.edge-face",
        `${spec.label} must sit on a straight face of the walkable deck hull`,
      );
    else {
      const interior = deriveInterior(doc, 0, catalog);
      const door = interior.doors.find((d) => d.id === mount.id);
      if (!door?.rooms[0])
        err("mount.edge-room", `${spec.label} must open into a room`);
    }
  } else if (mount.attach === "top") {
    if (!spec.attach.includes("top"))
      err("mount.attach", `${spec.label} cannot mount on a top hardpoint`);
    const occRects = mountOccupiedRects(place);
    for (const t of doc.mountTiles ?? []) {
      const tr = placeMountTile(t, geoms).rect;
      if (occRects.some((r) => rectsOverlap(r, tr)))
        err("mount.overlap", `Overlaps mount tile ${t.id}`);
    }
    let hostZ: number | null = null;
    for (const [x0, y0, x1, y1] of occRects) {
      for (let x = x0 + 0.125; x < x1; x += 0.25)
        for (let y = y0 + 0.125; y < y1; y += 0.25) {
          let z: number | null = null;
          for (const g of geoms)
            if (g.outline && insideOutline(g.outline, x, y))
              z = Math.max(z ?? -1, g.z[1]);
          if (z === null) {
            err(
              "mount.off-hull",
              `${spec.label} footprint leaves the hull roof`,
            );
            return issues;
          }
          if (hostZ !== null && z !== hostZ) {
            err(
              "mount.uneven",
              `${spec.label} footprint spans two roof heights`,
            );
            return issues;
          }
          hostZ = z;
        }
    }
    for (const s of doc.skylights) {
      const sr: Rect4 = [
        s.at[0],
        s.at[1],
        s.at[0] + s.size[0],
        s.at[1] + s.size[1],
      ];
      if (occRects.some((r) => rectsOverlap(r, sr)))
        err("mount.skylight", `${spec.label} overlaps skylight ${s.id}`);
    }
  } else {
    const rear = mount.normal === "aft";
    if (
      !spec.attach.includes("face") &&
      !(rear && spec.attach.includes("rear"))
    )
      err(
        "mount.attach",
        `${spec.label} cannot mount on ${rear ? "a rear" : "a side"} face`,
      );
    if (!place.host)
      err(
        "mount.off-face",
        `${spec.label} must sit fully on one straight hull face`,
      );
    else {
      const g = geoms.find((v) => v.volume.id === place.host)!;
      const overhang =
        Math.max(0, g.z[0] - place.z[0]) + Math.max(0, place.z[1] - g.z[1]);
      // Grammar rule (r007, low-profile decks): rear drives are nacelles and may overhang the
      // face band freely; side and fore face mounts may overhang it by at most 0.625 m in total.
      const allowed = rear ? Infinity : 10;
      if (overhang > allowed)
        err(
          "mount.face-height",
          `${spec.label} is taller than the ${g.volume.height} face (rear drives may overhang freely, others by 0.625 m)`,
        );
      // The face must be exposed: nothing else occupies the strip just outside it.
      const [nx, ny] = NORMAL_VECTOR[mount.normal!];
      const mid: Pt = [mount.at[0] + nx * 0.3, mount.at[1] + ny * 0.3];
      for (const o of geoms)
        if (
          o !== g &&
          o.outline &&
          insideOutline(o.outline, mid[0], mid[1]) &&
          o.z[0] < place.z[1] &&
          place.z[0] < o.z[1]
        )
          err(
            "mount.face-covered",
            `${spec.label} stands against another part of the hull`,
          );
      // Barrels are longer than their mount is deep.
      const half = spec.cells[0] / 2 - 0.05;
      const inHull = (out: number, across: number) =>
        geoms.some(
          (o) =>
            o.outline &&
            o.z[0] < place.z[1] &&
            place.z[0] < o.z[1] &&
            insideOutline(
              o.outline,
              mount.at[0] + nx * out - ny * across,
              mount.at[1] + ny * out + nx * across,
            ),
        );
      if (isSideGun(spec))
        for (let out = sideGunLengthM(spec.sizeClass); out > 0.3; out -= 0.25)
          if ([-half, 0, half].some((across) => inHull(out, across))) {
            err("mount.barrels", `${spec.label} points into the hull`);
            break;
          }
    }
  }
  const lineKind = (a: string) => (a === "edge" ? "face" : a);
  const mountKind = lineKind(mount.attach);
  for (const o of others) {
    if (o.tile !== undefined) continue;
    if (lineKind(o.attach) !== mountKind) continue;
    const ospec = catalog.get(o.component);
    const op = placeMount(o, ospec, geoms, doc);
    const onFace = mount.attach === "face" || mount.attach === "edge";
    if (onFace && o.normal !== mount.normal) continue;
    if (
      onFace &&
      Math.abs(
        o.at[o.normal === "fore" || o.normal === "aft" ? 0 : 1] -
          mount.at[mount.normal === "fore" || mount.normal === "aft" ? 0 : 1],
      ) > 1e-6
    )
      continue;
    const zOverlap = place.z[0] < op.z[1] && op.z[0] < place.z[1];
    const pOcc = mountOccupiedRects(place);
    const oOcc = mountOccupiedRects(op);
    const pClr = mountClearanceRects(place);
    const oClr = mountClearanceRects(op);
    const occOverlap = pOcc.some((r) => oOcc.some((q) => rectsOverlap(r, q)));
    const clrOverlap =
      !onFace &&
      (pClr.some((r) => oOcc.some((q) => rectsOverlap(r, q))) ||
        oClr.some((r) => pOcc.some((q) => rectsOverlap(r, q))));
    if ((occOverlap || clrOverlap) && (!onFace || zOverlap))
      err("mount.overlap", `Overlaps mount ${o.id}`);
  }
  return issues;
}

export interface ValidateShipPrefabOptions {
  /** Allow contiguous multi-deck drafts (0..7) without emitting `decks.launch`. */
  allowMultiDeck?: boolean;
  /** A ship somebody still designs may have no bridge yet (#1491). */
  unbuilt?: true;
}

export function validateShipPrefabDraft(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): PrefabIssue[] {
  return validateShipPrefab(doc, catalog, { allowMultiDeck: true });
}

export function validateShipPrefab(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  options?: ValidateShipPrefabOptions,
): PrefabIssue[] {
  return whileUnchanged(doc, () => checkShipPrefab(doc, catalog, options));
}

function checkShipPrefab(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  options?: ValidateShipPrefabOptions,
): PrefabIssue[] {
  if (isWayfarerGameplay(doc)) {
    if (doc.rooms.some((r) => r.dressingSeed !== undefined)) {
      return [
        {
          severity: "error",
          code: "room.dressing.authored",
          message:
            "Procedural room dressing choices are not allowed on fixed authored gameplay profiles",
          ref: { kind: "document" },
        },
      ];
    }
    try {
      assertWayfarerPrefabContract(doc);
    } catch {
      return [
        {
          severity: "error",
          code: "authored.source",
          message: "Authored profile requires the exact registered source",
          ref: { kind: "document" },
        },
      ];
    }
    if (doc.decks.length !== 1 || doc.decks[0].index !== 0)
      return [
        {
          severity: "error",
          code: "decks.launch",
          message: "Authored gameplay ships have exactly one deck (index 0)",
          ref: { kind: "document" },
        },
      ];
    if (!/^ship-components-v1@4(?:\+[0-9a-f]{16})?$/.test(catalog.revision))
      return [
        {
          severity: "error",
          code: "authored.catalog",
          message:
            "Authored Wayfarer requires a component catalogue based on revision 4",
          ref: { kind: "document" },
        },
      ];
    return doc.mounts
      .filter((m) => !catalog.get(m.component))
      .map((m) => ({
        severity: "error" as const,
        code: "mount.unknown",
        message: `Unknown ${m.component}`,
        ref: { kind: "mount" as const, id: m.id },
      }));
  }
  const issues: PrefabIssue[] = [];
  const push = (
    severity: "error" | "warning",
    code: string,
    message: string,
    ref: PrefabIssueRef,
  ) => issues.push({ severity, code, message, ref });
  const size = G.blueprintSizeClasses[doc.sizeClass];
  const docRef = { kind: "document" as const };
  const sortedDecks = [...doc.decks].sort((a, b) => a.index - b.index);
  const deckIndices = new Set<number>();
  let decksContiguous = sortedDecks.length > 0 && sortedDecks.length <= 8;
  for (let i = 0; i < sortedDecks.length; i++) {
    const idx = sortedDecks[i].index;
    if (deckIndices.has(idx) || idx !== i) decksContiguous = false;
    deckIndices.add(idx);
  }
  if (!sortedDecks.length)
    push(
      "error",
      "decks.empty",
      "A ship needs at least one deck (index 0)",
      docRef,
    );
  else if (!decksContiguous)
    push(
      "error",
      "decks.contiguous",
      "Decks must have unique contiguous indices starting at 0",
      docRef,
    );
  if (
    !options?.allowMultiDeck &&
    (doc.decks.length !== 1 || doc.decks[0].index !== 0)
  )
    push(
      "error",
      "decks.launch",
      "Launch ships have exactly one deck (index 0)",
      docRef,
    );
  const geoms = doc.volumes.map(volumeGeometry);
  if (!doc.volumes.some((v) => v.kind === "hull" && v.deck === 0))
    push(
      "error",
      "volumes.none",
      "A ship needs at least one hull volume",
      docRef,
    );
  for (const g of geoms) {
    const v = g.volume;
    const ref = { kind: "volume" as const, id: v.id };
    for (const pair of bowJoinErrors(v.tiles, v.height))
      push("error", "bow.profile-join", `Bow socket mismatch ${pair}`, ref);
    if (!v.tiles.length)
      push("error", "volume.empty", `Volume ${v.id} has no tiles`, ref);
    if (!G.heightClasses[v.height].kinds.includes(v.kind))
      push(
        "error",
        "volume.height",
        `${v.height} is not a ${v.kind} height class`,
        ref,
      );
    if (!deckIndices.has(v.deck))
      push(
        "error",
        "volume.deck",
        `Volume ${v.id} references undeclared deck ${v.deck}`,
        ref,
      );
    if (g.islands > 1)
      push(
        "error",
        "volume.islands",
        `Volume ${v.id} is ${g.islands} separate pieces; split it into volumes`,
        ref,
      );
    for (const [i, j] of tileOverlaps(v.tiles))
      push("error", "volume.overlap", `Tiles ${i} and ${j} overlap`, {
        kind: "volume",
        id: v.id,
        tile: j,
      });
  }
  const deckVols = new Map<number, VolumeGeometry | null>();
  const deckCellSets = new Map<number, Set<string>>();
  for (const d of sortedDecks) {
    const dv = deckVolume(doc, d.index);
    deckVols.set(d.index, dv);
    if (dv?.outline) {
      deckCellSets.set(
        d.index,
        new Set(outlineFullCells(dv.outline).map(([x, y]) => `${x},${y}`)),
      );
    }
    if (d.index > 0) {
      if (!dv?.outline)
        push(
          "error",
          "deck.no-hull",
          `Deck ${d.index} (${d.name}) needs a walkable deck-class hull volume`,
          docRef,
        );
      else {
        const below = deckCellSets.get(d.index - 1);
        const here = deckCellSets.get(d.index);
        if (below && here && ![...here].some((c) => below.has(c)))
          push(
            "error",
            "deck.unsupported",
            `Deck ${d.index} (${d.name}) must overlap deck ${d.index - 1} vertically`,
            docRef,
          );
      }
    }
  }
  const [bx0, by0, bx1, by1] = prefabBounds(geoms);
  if (bx1 - bx0 > size.maxCells[0] || by1 - by0 > size.maxCells[1])
    push(
      "error",
      "size.extent",
      `Structure is ${bx1 - bx0} x ${by1 - by0} m; size ${doc.sizeClass} allows ${size.maxCells[0]} x ${size.maxCells[1]} m`,
      docRef,
    );
  // Rooms (validated per deck).
  const claimedByDeck = new Map<number, Map<string, string>>();
  for (const room of doc.rooms) {
    const ref = { kind: "room" as const, id: room.id };
    if (!deckIndices.has(room.deck)) {
      push(
        "error",
        "room.deck",
        `${room.label} references undeclared deck ${room.deck}`,
        ref,
      );
      continue;
    }
    const deck = deckVols.get(room.deck);
    if (!deck?.outline) {
      push(
        "error",
        "room.no-deck",
        "Rooms need a walkable deck-class hull volume",
        ref,
      );
      continue;
    }
    let claimed = claimedByDeck.get(room.deck);
    if (!claimed) {
      claimed = new Map<string, string>();
      claimedByDeck.set(room.deck, claimed);
    }
    const cells = roomCells(room, deck.outline);
    if (!cells.length)
      push(
        "error",
        "room.outside",
        `${room.label} is outside the deck hull`,
        ref,
      );
    for (const [x, y] of cells) {
      const k = `${x},${y}`;
      if (claimed.has(k)) {
        push(
          "error",
          "room.overlap",
          `${room.label} overlaps room ${claimed.get(k)}`,
          ref,
        );
        break;
      }
      claimed.set(k, room.id);
    }
    const [x0, y0, x1, y1] = room.rect;
    if (
      room.type === "corridor" &&
      Math.min(x1 - x0, y1 - y0) < G.deck.minCorridorCells
    )
      push(
        "error",
        "room.corridor-width",
        `Corridors must be at least ${G.deck.minCorridorCells} cells wide`,
        ref,
      );
    else if (Math.min(x1 - x0, y1 - y0) < 2 && room.type !== "cockpit")
      push("warning", "room.narrow", `${room.label} is under 2 m wide`, ref);
  }
  const control = doc.rooms.find(
    (r) => r.deck === 0 && G.roomTypes[r.type].control,
  );
  if (!control && !options?.unbuilt)
    push(
      "error",
      "rooms.control",
      "A ship needs a bridge or cockpit room on deck 0 for its pilot station",
      docRef,
    );

  // Edges and per-deck interiors.
  const interiorsByDeck = new Map<number, DerivedInterior>();
  for (const d of sortedDecks) {
    const deck = deckVols.get(d.index);
    const interior = deriveInterior(doc, d.index, catalog);
    interiorsByDeck.set(d.index, interior);
    const grids = reservedCargoGrids(doc, d.index);
    if (grids.length) {
      const { zones, modules, buttons } = storageExclusions(
        doc,
        interior,
        d.index,
        catalog,
      );
      const blocked = [...zones, ...modules, ...buttons];
      for (const { room, rect } of grids) {
        const ref = { kind: "room" as const, id: room };
        const [x0, y0, x1, y1] = rect;
        const covered = interior.floors.filter(
          ({ room: id, partial, cell: [x, y] }) =>
            room === id &&
            !partial &&
            x + 1 > x0 &&
            x < x1 &&
            y + 1 > y0 &&
            y < y1,
        );
        if (
          covered.length !==
          (Math.ceil(x1) - Math.floor(x0)) * (Math.ceil(y1) - Math.floor(y0))
        )
          push(
            "error",
            "room.cargo-grid",
            `${room} cargo grid needs full floor cells`,
            ref,
          );
        if (
          blocked.some((b) => planRectsOverlap(b.rect, rect)) ||
          interior.sockets.some(({ at: [x, y], size: [w, h] }) =>
            planRectsOverlap([x, y, x + w, y + h], rect),
          )
        )
          push(
            "error",
            "room.cargo-obstruction",
            `${room} cargo grid overlaps equipment or an approach`,
            ref,
          );
      }
    }
    const partitionKeys = new Set(
      interior.partitions.map((p) => ekey(p.a, p.b)),
    );
    const exteriorKeys = new Set(
      [...interior.exteriorWalls].map((p) => ekey(p.a, p.b)),
    );
    for (const dr of interior.doors)
      if (dr.exterior)
        for (const [a, b] of unitSegments(dr.a, dr.b))
          exteriorKeys.add(ekey(a, b));
    const roomEdgeKeys = new Set<string>();
    const deckRooms = doc.rooms.filter((r) => r.deck === d.index);
    if (deck?.outline)
      for (const room of deckRooms)
        for (const [x, y] of roomCells(room, deck.outline))
          for (const [a, b] of [
            [
              [x, y],
              [x + 1, y],
            ],
            [
              [x, y + 1],
              [x + 1, y + 1],
            ],
            [
              [x, y],
              [x, y + 1],
            ],
            [
              [x + 1, y],
              [x + 1, y + 1],
            ],
          ] as [Pt, Pt][])
            roomEdgeKeys.add(ekey(a, b));
    const edgeClaims = new Map<string, string>();
    const outerLoop = deck?.outline ? ccw(deck.outline.outer) : [];
    const deckEdges = doc.edges.filter((e) => e.deck === d.index);
    for (const e of deckEdges) {
      const ref = { kind: "edge" as const, id: e.id };
      const spec = G.edgeTypes[e.type];
      if (spec.exterior) {
        // Canopy runs follow the hull outline between two of its vertices (any direction).
        const on = (p: readonly number[]) =>
          outerLoop.some(
            (q) => Math.abs(q[0] - p[0]) < 1e-6 && Math.abs(q[1] - p[1]) < 1e-6,
          );
        if (!on(e.a) || !on(e.b) || (e.a[0] === e.b[0] && e.a[1] === e.b[1]))
          push(
            "error",
            "edge.canopy-placement",
            `${spec.label} must run along the deck hull outline between two of its vertices`,
            ref,
          );
        continue;
      }
      const segs = unitSegments(e.a, e.b);
      if (spec.door && segs.length !== 1 && segs.length !== 2)
        push(
          "error",
          "edge.door-module",
          "Doors are one or two cells wide (1 or 2 m)",
          ref,
        );
      for (const [a, b] of segs) {
        const k = ekey(a, b);
        if (edgeClaims.has(k))
          push(
            "error",
            "edge.overlap",
            `Overlaps edge ${edgeClaims.get(k)}`,
            ref,
          );
        edgeClaims.set(k, e.id);
      }
      const allExterior = segs.every(([a, b]) => exteriorKeys.has(ekey(a, b)));
      const onRooms = segs.every(
        ([a, b]) =>
          roomEdgeKeys.has(ekey(a, b)) && !exteriorKeys.has(ekey(a, b)),
      );
      if (allExterior)
        push(
          "error",
          "edge.exterior",
          "Exterior openings are edge mounts (airlock or cargo-door components), not edges",
          ref,
        );
      else if (!onRooms)
        push(
          "error",
          "edge.placement",
          `${spec.label} must lie on room boundaries inside the hull`,
          ref,
        );
      if (
        !spec.door &&
        !allExterior &&
        onRooms &&
        !segs.every(
          ([a, b]) => partitionKeys.has(ekey(a, b)) || e.type === "open",
        )
      )
        push(
          "warning",
          "edge.inside-room",
          `${spec.label} lies inside one room`,
          ref,
        );
    }
    // Traversal: every room on this deck reachable from its anchor room (control on deck 0).
    const anchor = d.index === 0 ? control : deckRooms[0];
    const claimed = claimedByDeck.get(d.index);
    if (anchor && deck?.outline && claimed) {
      const adj = new Map<string, Set<string>>();
      const link = (a: string | null, b: string | null) => {
        if (!a || !b || a === b) return;
        if (!adj.has(a)) adj.set(a, new Set());
        if (!adj.has(b)) adj.set(b, new Set());
        adj.get(a)!.add(b);
        adj.get(b)!.add(a);
      };
      for (const dr of interior.doors) link(dr.rooms[0], dr.rooms[1]);
      for (const e of deckEdges)
        if (e.type === "open")
          for (const [a, b] of unitSegments(e.a, e.b)) {
            const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            const n: Pt = a[1] === b[1] ? [0, 0.5] : [0.5, 0];
            const at = (x: number, y: number) =>
              claimed.get(`${Math.floor(x)},${Math.floor(y)}`) ?? null;
            link(
              at(mid[0] + n[0], mid[1] + n[1]),
              at(mid[0] - n[0], mid[1] - n[1]),
            );
          }
      const seen = new Set([anchor.id]);
      const queue = [anchor.id];
      while (queue.length)
        for (const n of adj.get(queue.shift()!) ?? [])
          if (!seen.has(n)) (seen.add(n), queue.push(n));
      for (const r of deckRooms)
        if (!seen.has(r.id))
          push(
            "warning",
            "room.unreachable",
            `${r.label} cannot be reached from ${anchor.label}`,
            { kind: "room", id: r.id },
          );
    }
  }
  for (const e of doc.edges)
    if (!deckIndices.has(e.deck))
      push(
        "error",
        "edge.deck",
        `Edge ${e.id} references undeclared deck ${e.deck}`,
        { kind: "edge", id: e.id },
      );
  const interior = interiorsByDeck.get(0);
  if (control && !interior?.station)
    push(
      "error",
      "rooms.station",
      `${control.label} is too small for a pilot seat`,
      { kind: "room", id: control.id },
    );

  // Mounts and skylights (anchored to deck 0; upper-deck volumes must not obstruct roof clearance).
  const deck0Geoms = geoms.filter((g) => g.volume.deck === 0);
  const upperGeoms = geoms.filter((g) => g.volume.deck > 0 && g.outline);
  const coveredByUpperDeck = (
    rect: readonly [number, number, number, number],
  ) => {
    if (!upperGeoms.length) return false;
    const [x0, y0, x1, y1] = rect;
    const dx = Math.min(0.1, (x1 - x0) / 4);
    const dy = Math.min(0.1, (y1 - y0) / 4);
    const pts: Pt[] = [
      [(x0 + x1) / 2, (y0 + y1) / 2],
      [x0 + dx, y0 + dy],
      [x1 - dx, y0 + dy],
      [x0 + dx, y1 - dy],
      [x1 - dx, y1 - dy],
    ];
    return upperGeoms.some((g) =>
      pts.some(([px, py]) => insideOutline(g.outline!, px, py)),
    );
  };
  for (const m of doc.mounts) {
    issues.push(...validateMount(doc, m, catalog, deck0Geoms));
    if (m.attach === "top" && m.tile === undefined) {
      const mp = placeMount(m, catalog.get(m.component), deck0Geoms, doc);
      if (mountOccupiedRects(mp).some((r) => coveredByUpperDeck(r)))
        push(
          "error",
          "mount.roof-blocked",
          `Roof mount ${m.id} is obstructed by an upper deck`,
          { kind: "mount", id: m.id },
        );
    }
  }
  for (const t of doc.mountTiles ?? []) {
    issues.push(...validateMountTile(doc, t, catalog, deck0Geoms));
    const tp = placeMountTile(t, deck0Geoms);
    if (coveredByUpperDeck(tp.rect))
      push(
        "error",
        "mount-tile.roof-blocked",
        `Roof mount tile ${t.id} is obstructed by an upper deck`,
        { kind: "tile", id: t.id },
      );
  }
  for (const s of doc.skylights) {
    const ref = { kind: "skylight" as const, id: s.id };
    const hostOk = deck0Geoms.some(
      (g) =>
        g.outline &&
        g.volume.kind === "hull" &&
        [
          [0.1, 0.1],
          [s.size[0] - 0.1, 0.1],
          [0.1, s.size[1] - 0.1],
          [s.size[0] - 0.1, s.size[1] - 0.1],
        ].every(([dx, dy]) =>
          insideOutline(g.outline!, s.at[0] + dx, s.at[1] + dy),
        ),
    );
    if (!hostOk)
      push(
        "error",
        "skylight.off-roof",
        "Skylights sit fully on a hull roof",
        ref,
      );
    else if (
      coveredByUpperDeck([
        s.at[0],
        s.at[1],
        s.at[0] + s.size[0],
        s.at[1] + s.size[1],
      ])
    )
      push(
        "error",
        "skylight.roof-blocked",
        "Skylights cannot sit underneath an upper deck",
        ref,
      );
  }
  const stats = prefabStats(doc, catalog);
  if (doc.station) {
    if (
      doc.mounts.some(
        (m) => catalog.get(m.component)?.category === "propulsion",
      )
    )
      push("error", "station.engine", "A station has no engines", docRef);
  } else if (stats.thrustN <= 0)
    push(
      "warning",
      "flight.no-thrust",
      "No engines: the ship cannot fly",
      docRef,
    );
  else if (
    !doc.mounts.some(
      (m) => (catalog.get(m.component)?.maneuverThrustN ?? 0) > 0,
    )
  )
    push(
      "warning",
      "flight.no-maneuver",
      "No RCS thrusters: the ship cannot brake, strafe or turn in place",
      docRef,
    );
  if (stats.powerBalanceW < 0)
    push(
      "warning",
      "power.deficit",
      `Power deficit of ${Math.round(-stats.powerBalanceW / 1000)} kW`,
      docRef,
    );
  if (stats.heatBalanceW > 0)
    push(
      "warning",
      "heat.surplus",
      `Heat surplus of ${Math.round(stats.heatBalanceW / 1000)} kW: add a radiator`,
      docRef,
    );
  if (doc.logic)
    for (const i of validatePrefabLogic(doc, catalog))
      push(i.severity, i.code, i.message, { kind: "logic", id: i.id });
  const bunk = doc.mounts.find((m) => m.id === doc.wakeBeside);
  if (catalog && bunk && !catalog.get(bunk.component)?.berths)
    push("error", "wake.bunk", `${bunk.id} is no bunk to wake beside`, {
      kind: "mount",
      id: bunk.id,
    });
  for (const i of validatePrefabFixtures(doc, catalog))
    push(i.severity, i.code, i.message, { kind: "fixture", id: i.id });
  return issues;
}

// ---------------------------------------------------------------- storage fixtures
/** Fixtures keep this much floor between them and the walls of their room (m). */
export const FIXTURE_WALL_GAP_M = 0.2;

const isHalfTile = (v: number) => Math.abs(v * 2 - Math.round(v * 2)) < 1e-6;
const nearCoord = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/**
 * Art Bible rule F2 (#743) for ship fixtures:
 * - along the wall (or free in the room): edge sits on a 0.5 m half-tile line;
 * - towards the wall: back edge sits on a 0.5 m half-tile line or touches the room's wall face
 *   (`FIXTURE_WALL_GAP_M` inside the room tile line).
 */
export function fixtureGridIssue(
  room: Pick<PrefabRoom, "id" | "rect">,
  f: PrefabFixture,
): string | null {
  const [w, h] = fixtureSize(f);
  const r: Rect4 = [f.at[0], f.at[1], f.at[0] + w, f.at[1] + h];
  const along = f.facing === "port" || f.facing === "starboard" ? r[0] : r[1];
  const back =
    f.facing === "port"
      ? r[1]
      : f.facing === "starboard"
        ? r[3]
        : f.facing === "fore"
          ? r[0]
          : r[2];
  const wallFace =
    f.facing === "port"
      ? room.rect[1] + FIXTURE_WALL_GAP_M
      : f.facing === "starboard"
        ? room.rect[3] - FIXTURE_WALL_GAP_M
        : f.facing === "fore"
          ? room.rect[0] + FIXTURE_WALL_GAP_M
          : room.rect[2] - FIXTURE_WALL_GAP_M;
  if (!isHalfTile(along))
    return `${f.id} must snap to a 0.5 m half-tile line along its wall in ${room.id}`;
  if (!isHalfTile(back) && !nearCoord(back, wallFace))
    return `${f.id} back edge must snap to a 0.5 m half-tile line or touch the ${FIXTURE_WALL_GAP_M} m wall face of ${room.id}`;
  return null;
}
/** Keep-clear zone in front of an interior wall button: half width and depth from its surface (m). */
export const BUTTON_APPROACH_HALF_M = 0.3;
export const BUTTON_APPROACH_DEPTH_M = 0.7;

/** Plan rectangle in front of an interior wall button where the presser stands. */
export function buttonApproachRect(
  place: Pick<LogicWallPlacement, "surface" | "normal">,
): [number, number, number, number] {
  const [sx, sy] = place.surface;
  const [nx, ny] = place.normal;
  const ex = sx + nx * BUTTON_APPROACH_DEPTH_M,
    ey = sy + ny * BUTTON_APPROACH_DEPTH_M;
  const hx = nx === 0 ? BUTTON_APPROACH_HALF_M : 0,
    hy = ny === 0 ? BUTTON_APPROACH_HALF_M : 0;
  return [
    Math.min(sx, ex) - hx,
    Math.min(sy, ey) - hy,
    Math.max(sx, ex) + hx,
    Math.max(sy, ey) + hy,
  ];
}

/** Standing place beside a bunk: this far out from its open side, this much kept clear around it. */
export const WAKE_OFFSET_M = 0.5;
export const WAKE_HALF_M = 0.4;
export const WAKE_ZONE_ID = "wake-place";

/** Where people wake (prefab plan metres): on the open side of the bunk the ship names. */
export function prefabWakePoint(
  doc: ShipPrefabDocumentV1,
  catalog?: PrefabComponentCatalog,
): Pt | null {
  const bunk = doc.mounts.find((m) => m.id === doc.wakeBeside);
  if (!bunk) return null;
  const { rect } = placeMount(bunk, catalog?.get(bunk.component), [], doc);
  const [nx, ny] = NORMAL_VECTOR[bunk.normal ?? "fore"];
  return [
    (rect[0] + rect[2]) / 2 + nx * ((rect[2] - rect[0]) / 2 + WAKE_OFFSET_M),
    (rect[1] + rect[3]) / 2 + ny * ((rect[3] - rect[1]) / 2 + WAKE_OFFSET_M),
  ];
}

const interiorFloorIndexCache = new WeakMap<
  Pick<DerivedInterior, "floors">,
  {
    readonly cellRoom: ReadonlyMap<string, string>;
    readonly fullByRoom: ReadonlyMap<string, ReadonlySet<string>>;
  }
>();

function floorIndexOf(interior: Pick<DerivedInterior, "floors">) {
  let idx = interiorFloorIndexCache.get(interior);
  if (idx) return idx;
  const cellRoom = new Map<string, string>();
  const fullByRoom = new Map<string, Set<string>>();
  for (const f of interior.floors) {
    const k = `${f.cell[0]},${f.cell[1]}`;
    cellRoom.set(k, f.room);
    if (!f.partial) {
      let s = fullByRoom.get(f.room);
      if (!s) {
        s = new Set();
        fullByRoom.set(f.room, s);
      }
      s.add(k);
    }
  }
  idx = { cellRoom, fullByRoom };
  interiorFloorIndexCache.set(interior, idx);
  return idx;
}

/** Fixtures and cargo grids must leave the same equipment and approaches clear. */
export function storageExclusions(
  doc: ShipPrefabDocumentV1,
  interior: DerivedInterior,
  deck: number,
  catalog?: PrefabComponentCatalog,
) {
  const { cellRoom } = floorIndexOf(interior);
  const zones = deckApproachZones(
    interior.doors,
    interior.station?.at ?? null,
    (x, y) => cellRoom.has(`${Math.floor(x)},${Math.floor(y)}`),
  );
  const wake = deck === 0 ? prefabWakePoint(doc, catalog) : null;
  if (wake)
    zones.push({
      id: WAKE_ZONE_ID,
      rect: [
        wake[0] - WAKE_HALF_M,
        wake[1] - WAKE_HALF_M,
        wake[0] + WAKE_HALF_M,
        wake[1] + WAKE_HALF_M,
      ],
    });
  const modules =
    deck === 0 && catalog
      ? doc.mounts
          .filter((m) => m.attach === "interior" && catalog.get(m.component))
          .flatMap((m) => {
            const placed = placeMount(m, catalog.get(m.component), [], doc);
            return [
              ...mountOccupiedRects(placed),
              ...mountClearanceRects(placed),
            ].map((rect) => ({ id: m.id, rect: rect as Rect4 }));
          })
      : [];
  const buttons = (deck === 0 ? (doc.logic?.devices ?? []) : []).flatMap(
    (d) => {
      if (d.kind !== "button") return [];
      const place = logicWallPlacement(doc, d, catalog);
      return "error" in place || place.side !== "interior"
        ? []
        : [{ id: d.id, rect: buttonApproachRect(place) }];
    },
  );
  return { zones, modules, buttons };
}

/**
 * The placed chair that belongs to the ship's helm console: on the tile right in front of it, with
 * the same way of looking. A chair without a console controls nothing.
 */
export function prefabPilotChair(
  doc: ShipPrefabDocumentV1,
  catalog?: PrefabComponentCatalog,
): { id: string; at: Pt; helm: string } | null {
  const chairs = (doc.fixtures ?? []).filter((f) => f.design === PILOT_CHAIR);
  if (!chairs.length || !catalog) return null;
  for (const m of doc.mounts) {
    const spec = catalog.get(m.component);
    if (m.attach !== "interior" || spec?.station !== "pilot") continue;
    const { anchor } = placeMount(m, spec, []);
    const facing = m.normal ?? "fore";
    const [nx, ny] = NORMAL_VECTOR[facing];
    const chair = chairs.find(
      (f) =>
        f.facing === facing &&
        Math.hypot(
          f.at[0] + 0.5 + nx - anchor[0],
          f.at[1] + 0.5 + ny - anchor[1],
        ) < 1e-6,
    );
    // The first console is the helm, as in `deriveInterior`.
    return chair
      ? {
          id: chair.id,
          at: [chair.at[0] + 0.5, chair.at[1] + 0.5],
          helm: m.id,
        }
      : null;
  }
  return null;
}

/**
 * Fixture issues: each hand-placed storage object stands on full floor inside one room, clear of
 * its walls, and never in a door or pilot approach, a wall button's standing zone, an interior
 * module or another fixture (so it can never seal a door, the airlock cycle or a button).
 */
export function validatePrefabFixtures(
  doc: ShipPrefabDocumentV1,
  catalog?: PrefabComponentCatalog,
  options?: { strictGrid?: boolean },
): {
  severity: "error" | "warning";
  code: string;
  message: string;
  id: string;
}[] {
  const fixtures = doc.fixtures ?? [];
  if (!fixtures.length) return [];
  const interior = deriveInterior(doc, 0, catalog);
  const taken = storageExclusions(doc, interior, 0, catalog);
  const chair = prefabPilotChair(doc, catalog);
  // A rule of authoring, not of flying: a ship that is in the game always loads.
  const checkGrid = !!options?.strictGrid;
  return fixtures.flatMap((f, i) =>
    fixtureIssues(
      doc,
      f,
      interior,
      taken,
      fixtures.slice(0, i),
      chair,
      checkGrid,
    ),
  );
}

/**
 * The issues of one fixture beside what `taken` keeps clear and the fixtures in `others`; `chair`
 * is the chair that belongs to the helm (`prefabPilotChair`).
 */
export function fixtureIssues(
  doc: Pick<ShipPrefabDocumentV1, "rooms">,
  f: PrefabFixture,
  interior: Pick<DerivedInterior, "floors">,
  { zones, modules, buttons }: ReturnType<typeof storageExclusions>,
  others: readonly PrefabFixture[],
  chair?: ReturnType<typeof prefabPilotChair>,
  checkGrid = false,
): ReturnType<typeof validatePrefabFixtures> {
  const out: ReturnType<typeof validatePrefabFixtures> = [];
  const push = (code: string, message: string) =>
    out.push({ severity: "error", code, message, id: f.id });
  const rectOf = (x: PrefabFixture): Rect4 => {
    const [w, h] = fixtureSize(x);
    return [x.at[0], x.at[1], x.at[0] + w, x.at[1] + h];
  };
  const r = rectOf(f);
  const [cx, cy] = [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2].map(Math.floor);
  const { cellRoom, fullByRoom } = floorIndexOf(interior);
  const under = cellRoom.get(`${cx},${cy}`);
  const room = under && doc.rooms.find((x) => x.id === under);
  const ownSet = room ? fullByRoom.get(room.id) : undefined;
  let onFloor = !!room && !!ownSet;
  if (onFloor) {
    const x0 = Math.floor(r[0]);
    const x1 = Math.ceil(r[2] - 1e-9);
    const y0 = Math.floor(r[1]);
    const y1 = Math.ceil(r[3] - 1e-9);
    for (let x = x0; x < x1 && onFloor; x++) {
      for (let y = y0; y < y1; y++) {
        if (!ownSet!.has(`${x},${y}`)) {
          onFloor = false;
          break;
        }
      }
    }
  }
  if (!room || !onFloor) {
    push("fixture.room", `${f.id} must stand on full floor inside one room`);
    return out;
  }
  const g = FIXTURE_WALL_GAP_M - 1e-9;
  const walkable = f.design === PILOT_CHAIR;
  if (walkable && f.id !== chair?.id)
    push(
      "fixture.chair",
      `${f.id} must stand on the tile in front of the helm console and look the same way`,
    );
  if (
    !walkable &&
    (r[0] < room.rect[0] + g ||
      r[1] < room.rect[1] + g ||
      r[2] > room.rect[2] - g ||
      r[3] > room.rect[3] - g)
  )
    push(
      "fixture.wall",
      `${f.id} must keep ${FIXTURE_WALL_GAP_M} m from the walls of ${room.id}`,
    );
  if (!walkable && checkGrid) {
    const gridMsg = fixtureGridIssue(room, f);
    if (gridMsg) push("fixture.grid", gridMsg);
  }
  for (const z of walkable ? [] : zones)
    if (planRectsOverlap(z.rect, r))
      push(
        "fixture.approach",
        `${f.id} blocks the ${z.id === "pilot-approach" ? "pilot seat approach" : z.id === WAKE_ZONE_ID ? "place where people wake" : `door ${z.id} approach`}`,
      );
  for (const b of walkable ? [] : buttons)
    if (planRectsOverlap(b.rect, r))
      push("fixture.button", `${f.id} blocks wall button ${b.id}`);
  const helm =
    f.design === COMMAND_POST && modules.find((m) => m.id === chair?.helm);
  if (f.design === COMMAND_POST && !(helm && isHelmOf(r, helm.rect)))
    push(
      "fixture.post",
      `${f.id} must stand round the helm console, with a pilot chair before it`,
    );
  for (const m of modules)
    if (m !== helm && planRectsOverlap(m.rect, r))
      push("fixture.module", `${f.id} overlaps module ${m.id}`);
  for (const other of others)
    if (planRectsOverlap(rectOf(other), r))
      push("fixture.overlap", `${f.id} overlaps fixture ${other.id}`);
  return out;
}

// ---------------------------------------------------------------- ship logic placement
/** Where a wall logic device sits and is used from (prefab plan metres). */
export interface LogicWallPlacement {
  /** Point on the wall's lattice line. */
  at: Pt;
  /** Unit plan normal of the side the panel faces. */
  normal: Pt;
  /** interior: pressed from a room aboard; exterior: pressed from space (EVA). */
  side: "interior" | "exterior";
  /** hull: the exterior shell (inner shell face or outer hull face); partition: a room wall. */
  wall: "hull" | "partition";
  /** Panel surface point (the device's back face). */
  surface: Pt;
  /** Room the panel faces (interior devices). */
  room: string | null;
}
/** Surface offsets from the lattice line: inner shell face, partition face, outer hull face. */
export const LOGIC_WALL_OFFSET_M = {
  shell: 0.25,
  partition: 0.07,
  exterior: 0.02,
} as const;

const onSegment = (p: Pt, a: Pt, b: Pt) => {
  const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  if (Math.abs(cross) > 1e-6) return false;
  const t =
    ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) /
    Math.max(1e-12, (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);
  return t >= -1e-9 && t <= 1 + 1e-9;
};

/**
 * Placement of a wall device, or the reason it is not on a usable wall. A wall device sits on an
 * axis-aligned lattice line: on the hull outline facing out (exterior), on the hull outline facing
 * into a room (the inner shell), or on a room boundary facing into a room (a partition). Never on
 * a door opening.
 */
export function logicWallPlacement(
  doc: ShipPrefabDocumentV1,
  device: Pick<PrefabLogicDevice, "at" | "normal">,
  catalog?: PrefabComponentCatalog,
): LogicWallPlacement | { error: string } {
  if (!device.at || !device.normal)
    return { error: "needs a wall point and a facing" };
  if (isWayfarerHullAccessProfile(doc)) {
    assertWayfarerPrefabContract(doc);
    const installed = HULL_ACCESS_SOURCE.logic?.devices.find(
      (d) =>
        d.kind === "button" &&
        d.normal === device.normal &&
        d.at?.[0] === device.at![0] &&
        d.at?.[1] === device.at![1],
    );
    if (!installed) return { error: "unregistered native hull control" };
    const exterior = installed.id.endsWith("outside-button");
    const hall = installed.id.endsWith("hall-button");
    const module = installed.id.startsWith("cargo-") ? "cargo" : "personnel";
    const normal = NORMAL_VECTOR[device.normal];
    // These exact devices attach to the native hull jambs and existing entrance
    // pilasters. Generic grammar ships retain the integer wall-line admission.
    return {
      at: [...device.at],
      // Quarter-metre device anchors select the exact native aperture cheek.
      surface: installed.id.endsWith("inside-button")
        ? [module === "personnel" ? 3.6 : -5.125, device.at[1]]
        : [...device.at],
      normal: [...normal],
      side: exterior ? "exterior" : "interior",
      wall:
        installed.id.endsWith("inside-button") || exterior
          ? "hull"
          : "partition",
      room: exterior
        ? null
        : hall
          ? "hall"
          : module === "cargo"
            ? "cargo"
            : "utility",
    };
  }
  const deck = deckVolume(doc, 0);
  if (!deck?.outline) return { error: "the ship has no walkable deck" };
  const n = NORMAL_VECTOR[device.normal];
  const at: Pt = [device.at[0], device.at[1]];
  const axis = n[0] !== 0 ? 0 : 1;
  if (!Number.isInteger(at[axis]))
    return { error: "must sit on a wall line (whole metre across its facing)" };
  const probe = (d: number): Pt => [at[0] + n[0] * d, at[1] + n[1] * d];
  const front = probe(0.3),
    back = probe(-0.3);
  const inDeck = (p: Pt) => insideOutline(deck.outline!, p[0], p[1]);
  const anyHull = (p: Pt) =>
    doc.volumes.some((v) => {
      const g = volumeGeometry(v);
      return !!g.outline && insideOutline(g.outline, p[0], p[1]);
    });
  const roomAt = (p: Pt) =>
    doc.rooms.find(
      (r) =>
        r.deck === 0 &&
        p[0] > r.rect[0] &&
        p[0] < r.rect[2] &&
        p[1] > r.rect[1] &&
        p[1] < r.rect[3] &&
        inDeck(p),
    )?.id ?? null;
  const interior = deriveInterior(doc, 0, catalog);
  for (const door of interior.doors)
    if (onSegment(at, door.a, door.b))
      return { error: "sits on a door opening" };
  const shift = (d: number): Pt => [at[0] + n[0] * d, at[1] + n[1] * d];
  if (!inDeck(front)) {
    if (!inDeck(back)) return { error: "is not on the hull wall" };
    if (anyHull(front))
      return { error: "faces another hull part (not open space)" };
    return {
      at,
      normal: [n[0], n[1]],
      side: "exterior",
      wall: "hull",
      surface: shift(LOGIC_WALL_OFFSET_M.exterior),
      room: null,
    };
  }
  const room = roomAt(front);
  if (!room) return { error: "does not face into a room" };
  if (!inDeck(back))
    return {
      at,
      normal: [n[0], n[1]],
      side: "interior",
      wall: "hull",
      surface: shift(LOGIC_WALL_OFFSET_M.shell),
      room,
    };
  const behind = roomAt(back);
  if (behind === room) return { error: "is not on a wall (open floor)" };
  const open = doc.edges.some(
    (e) =>
      (e.type === "open" || e.type === "window") && onSegment(at, e.a, e.b),
  );
  if (open) return { error: "sits on an open edge" };
  return {
    at,
    normal: [n[0], n[1]],
    side: "interior",
    wall: "partition",
    surface: shift(LOGIC_WALL_OFFSET_M.partition),
    room,
  };
}

/** Logic issues of a document: wiring (`validateLogicWiring`) plus doors and placement. */
export function validatePrefabLogic(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): {
  severity: "error" | "warning";
  code: string;
  message: string;
  id: string;
}[] {
  const logic = doc.logic;
  if (!logic) return [];
  const out = validateLogicWiring(logic).map((i) => ({
    severity: i.severity,
    code: i.code,
    message: i.message,
    id: i.ref.id,
  }));
  const push = (
    severity: "error" | "warning",
    code: string,
    message: string,
    id: string,
  ) => out.push({ severity, code, message, id });
  const interior = deriveInterior(doc, 0, catalog);
  const devices = new Map(logic.devices.map((d) => [d.id, d]));
  const doorOf = (deviceId: string) => {
    const d = devices.get(deviceId);
    return d?.kind === "door"
      ? interior.doors.find((x) => x.id === d.door)
      : undefined;
  };
  for (const d of logic.devices) {
    if (d.kind === "door") {
      const door = interior.doors.find((x) => x.id === d.door);
      if (!door) {
        push(
          "error",
          "logic.door.unknown",
          `${d.id}: no door ${d.door} on the deck`,
          d.id,
        );
        continue;
      }
      if (door.type === "door.forcefield")
        push(
          "error",
          "logic.door.forcefield",
          `${d.id}: a forcefield has no leaves to actuate`,
          d.id,
        );
      const mount = doc.mounts.find((m) => m.id === d.door);
      if (mount && !catalog.get(mount.component)?.dataPort)
        push(
          "error",
          "logic.door.no-data-port",
          `${d.id}: ${mount.component} has no data port to take commands`,
          d.id,
        );
    } else if (d.kind === "button") {
      const place = logicWallPlacement(doc, d, catalog);
      if ("error" in place)
        push("error", "logic.button.placement", `${d.id} ${place.error}`, d.id);
    } else if (d.kind === "airlock-controller") {
      const targets = (port: string) =>
        logic.links
          .filter((l) => l.from.device === d.id && l.from.port === port)
          .map((l) => l.to.device);
      const inner = targets("inner"),
        outer = targets("outer")[0];
      const outerDoor = outer ? doorOf(outer) : undefined;
      if (outer && !outerDoor?.exterior)
        push(
          "error",
          "logic.airlock.outer",
          `${d.id}: the outer door must be an exterior door`,
          d.id,
        );
      for (const innerDoor of inner.map(doorOf)) {
        if (!innerDoor || innerDoor.exterior)
          push(
            "error",
            "logic.airlock.inner",
            `${d.id}: the inner door must be an interior door`,
            d.id,
          );
        else if (
          outerDoor &&
          !outerDoor.rooms.some(
            (r) => r !== null && innerDoor.rooms.includes(r),
          )
        )
          push(
            "error",
            "logic.airlock.chamber",
            `${d.id}: the inner and outer doors must open into the same chamber room`,
            d.id,
          );
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- stats
export interface PrefabStats {
  lengthM: number;
  beamM: number;
  hullAreaM2: number;
  deckAreaM2: number;
  rooms: number;
  structureMassKg: number;
  componentMassKg: number;
  massKg: number;
  thrustN: number;
  /** Forward acceleration from rear engines (m/s^2). */
  accelerationMs2: number;
  thrustToWeight: number;
  powerGenerationW: number;
  powerDrawW: number;
  powerBalanceW: number;
  heatGenerationW: number;
  heatDissipationW: number;
  /** What the radiators really carry away: without a coolant pump, nothing. */
  heatUsableW: number;
  heatBalanceW: number;
  mountsBySize: Record<MountSizeId, number>;
  mountsByCategory: Record<string, number>;
  /** Roof mount tiles by kind and their own mass (included in componentMassKg). */
  mountTiles: { fixed: number; turret: number; massKg: number };
  crew: number;
  /** Places to sleep. A small craft has none and still flies with a crew of one. */
  beds: number;
  cargoCells: number;
}

/** Mass of a floor cell and a wall unit (kg): light-alloy decking and partitions. Proposed, not balance-approved. */
const FLOOR_KG_PER_M2 = 40;
const WALL_KG_PER_M = 60;

/** Installed ratings relative to the component catalogue. Full-height cargo
 * bays add mass at the ends of both wings, requiring stronger corner jets.
 * The same mounts, power, propellant and damage gates still apply. */
function bastionPropulsion(
  revision: string,
  ahead: number,
  astern: number,
  rcs: number,
) {
  return {
    revision,
    lateralRcsMultiplier: 6,
    scale(componentId: string, reverse = false) {
      if (componentId === "ion-drive.xl") return reverse ? astern : ahead;
      if (componentId === "rcs.sm" || componentId === "rcs.md") return rcs;
      return 1;
    },
  };
}
const BASTION_R4 = bastionPropulsion("bastion-propulsion-v2", 1.5, 8, 6);
const BASTION_R5 = bastionPropulsion("bastion-propulsion-v3", 1.6, 9, 7);
/** The plan that replaces it is 23 t heavier, with medium jets instead of small ones. */
const BASTION_PLAN = bastionPropulsion("bastion-plan-propulsion-v1", 1.5, 5, 3);
/** With a large drone bay and lamps on the roof, 2 t more. */
const BASTION_PLAN_BAY = bastionPropulsion(
  "bastion-plan-propulsion-v2",
  1.53,
  5.07,
  3.05,
);
/** These plans have to fly like the lighter or stronger ships they replace. */
function planPropulsion(
  revision: string,
  drive: string,
  ahead: number,
  astern: number,
  rcs: number,
) {
  return {
    revision,
    lateralRcsMultiplier: 1,
    scale(componentId: string, reverse = false) {
      if (componentId === drive) return reverse ? astern : ahead;
      return componentId.startsWith("rcs.") ? rcs : 1;
    },
  };
}
const thrusters = (revision: string, rcs: number) =>
  planPropulsion(revision, "", 1, 1, rcs);
const INSTALLED = new Map([
  [
    "au.s.lumen-plan",
    planPropulsion(
      "lumen-plan-propulsion-v1",
      "resonance-drive.aurelian.md",
      1.3,
      2,
      1.3,
    ),
  ],
  [
    "fed.s.petrel-plan",
    planPropulsion(
      "petrel-plan-propulsion-v1",
      "thrust-block.md",
      1.15,
      1.65,
      1.3,
    ),
  ],
  // Stronger small thrusters only, so that these heavier ships stop and turn like today's.
  ["fed.s.wren-plan", thrusters("wren-plan-propulsion-v1", 1.4)],
  ["cw.s.patrol-plan", thrusters("patrol-plan-propulsion-v1", 1.4)],
  ["fed.m.wayfarer-plan", thrusters("wayfarer-plan-propulsion-v1", 1.4)],
  ["fed.m.crest-plan", thrusters("crest-plan-propulsion-v1", 1.35)],
  ["cw.m.cutter-plan", thrusters("cutter-plan-propulsion-v1", 1.35)],
  ["fed.m.heron-plan", thrusters("heron-plan-propulsion-v1", 1.25)],
  ["cry.m.shard-plan", thrusters("shard-plan-propulsion-v1", 2.5)],
  [
    "fed.s.shuttle-plan",
    // Two engines on so small a hull: together they give just what the flight computer uses.
    planPropulsion(
      "shuttle-plan-propulsion-v2",
      "thrust-block.sm",
      0.59,
      1.1,
      1.15,
    ),
  ],
  // The dome is heavier than the pointed hull of the Choir.
  [
    "au.s.shuttle-plan",
    planPropulsion(
      "ligong-propulsion-v1",
      "resonance-drive.aurelian.sm",
      1.08,
      1.08,
      1,
    ),
  ],
  // Two engines each, just within what the flight computer uses.
  [
    "rj.s.shuttle-plan",
    planPropulsion("cloy-propulsion-v1", "ion-drive.salvaged.sm", 0.8, 1, 1),
  ],
  [
    "cw.s.shuttle-plan",
    planPropulsion("provost-propulsion-v1", "thrust-block.sm", 0.83, 1.15, 1.1),
  ],
  // Fighters: the same, on a hull that weighs little.
  [
    "fed.xs.fighter-plan",
    planPropulsion("vireo-propulsion-v1", "thrust-block.sm", 0.59, 1, 1),
  ],
  [
    "cw.xs.fighter-plan",
    planPropulsion("fifer-propulsion-v1", "thrust-block.sm", 0.57, 1, 1),
  ],
  [
    "ind.xs.fighter-plan",
    planPropulsion("geevor-propulsion-v1", "thrust-block.sm", 0.63, 1, 1),
  ],
  [
    "rj.xs.fighter-plan",
    planPropulsion("galloper-propulsion-v1", "thrust-block.sm", 0.65, 1, 1),
  ],
]);
/** From the revision with the drone bay on: drives and thrusters that carry its weight. */
const WITH_DRONE_BAY = new Map([
  [
    "ind.m.mule-plan",
    {
      since: 4,
      rating: planPropulsion(
        "mule-plan-propulsion-v1",
        "thrust-block.lg",
        1.015,
        1.015,
        1.02,
      ),
    },
  ],
  [
    "fed.l.albatross-plan",
    {
      since: 3,
      rating: planPropulsion(
        "albatross-plan-propulsion-v1",
        "thrust-block.xl",
        1.012,
        1.012,
        1.01,
      ),
    },
  ],
  ["fed.l.bastion-plan", { since: 3, rating: BASTION_PLAN_BAY }],
]);
export function installedPropulsion(doc: ShipPrefabDocumentV1) {
  const bay = WITH_DRONE_BAY.get(doc.id);
  if (bay && doc.revision >= bay.since) return bay.rating;
  const installed = INSTALLED.get(doc.id);
  if (installed) return installed;
  if (doc.id === "fed.l.bastion-plan") return BASTION_PLAN;
  if (doc.id !== "fed.l.bastion") return;
  if (doc.revision === 4) return BASTION_R4;
  if (doc.revision === 5 || doc.revision === 6) return BASTION_R5;
}

export function prefabStats(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): PrefabStats {
  const geoms = doc.volumes.map(volumeGeometry);
  const [x0, y0, x1, y1] = prefabBounds(geoms);
  let structureMassKg = 0;
  let hullAreaM2 = 0;
  for (const g of geoms) {
    hullAreaM2 += g.area;
    structureMassKg +=
      g.area * G.heightClasses[g.volume.height].massPerM2 * 1000;
  }
  const interiors = [...doc.decks]
    .sort((a, b) => a.index - b.index)
    .map((d) => deriveInterior(doc, d.index, catalog));
  const deckAreaM2 = interiors.reduce(
    (total, interior) =>
      total +
      interior.floors.reduce(
        (sum, floor) =>
          sum + (floor.extentM ? floor.extentM[0] * floor.extentM[1] : 1),
        0,
      ),
    0,
  );
  structureMassKg += deckAreaM2 * FLOOR_KG_PER_M2;
  for (const interior of interiors)
    structureMassKg +=
      (interior.partitions.length + interior.exteriorWalls.length) *
      WALL_KG_PER_M;
  const mountsBySize: Record<MountSizeId, number> = {
    SM: 0,
    MD: 0,
    LG: 0,
    XL: 0,
    XXL: 0,
  };
  const mountsByCategory: Record<string, number> = {};
  let componentMassKg = 0;
  const propulsion = installedPropulsion(doc);
  let thrustN = 0;
  let pg = 0;
  let pd = 0;
  let hg = 0;
  let hd = 0;
  let pumped = 0;
  let berths = 0;
  for (const m of doc.mounts) {
    const spec = catalog.get(m.component);
    if (!spec) continue;
    mountsBySize[spec.sizeClass]++;
    mountsByCategory[spec.category] =
      (mountsByCategory[spec.category] ?? 0) + 1;
    componentMassKg += spec.massKg;
    if (spec.thrustN && m.attach === "face" && m.normal === "aft")
      thrustN += spec.thrustN * (propulsion?.scale(spec.id) ?? 1);
    pg += spec.powerGenerationW ?? 0;
    pd += spec.powerDrawW ?? 0;
    hg += spec.heatW ?? 0;
    hd += spec.heatRejectionW ?? 0;
    pumped += coolantHeat.get(spec) ?? 0;
    berths += spec.berths ?? 0;
  }
  // Roof mount tiles: plinth/ring mass; turret traverse drives draw power and make heat.
  const mountTiles = { fixed: 0, turret: 0, massKg: 0 };
  for (const t of doc.mountTiles ?? []) {
    const ts = mountTileSpec(t.kind, t.size);
    if (!ts) continue;
    mountTiles[t.kind]++;
    mountTiles.massKg += ts.massKg;
    componentMassKg += ts.massKg;
    pd += ts.powerKw * 1000;
    hg += ts.heatKw * 1000;
  }
  const massKg = structureMassKg + componentMassKg;
  const bunks = interiors.reduce(
    (sum, interior) =>
      sum +
      interior.sockets.filter((s) => s.designId.endsWith("crew-bunk")).length,
    0,
  );
  const beds = berths + bunks * 2;
  return {
    lengthM: x1 - x0,
    beamM: y1 - y0,
    hullAreaM2,
    deckAreaM2,
    rooms: doc.rooms.length,
    structureMassKg,
    componentMassKg,
    massKg,
    thrustN,
    accelerationMs2: massKg > 0 ? thrustN / massKg : 0,
    thrustToWeight: massKg > 0 ? thrustN / (massKg * 9.81) : 0,
    powerGenerationW: pg,
    powerDrawW: pd,
    powerBalanceW: pg - pd,
    heatGenerationW: hg,
    heatDissipationW: hd,
    heatUsableW: Math.min(hd, pumped),
    heatBalanceW: hg - hd,
    mountsBySize,
    mountsByCategory,
    mountTiles,
    crew: Math.max(1, beds),
    beds,
    cargoCells: interiors.reduce(
      (sum, interior) =>
        sum +
        interior.floors.filter(
          (f) => doc.rooms.find((r) => r.id === f.room)?.type === "cargo",
        ).length,
      0,
    ),
  };
}

/** Empty document for the editor's "new prefab" action. */
export function blankShipPrefab(
  id: string,
  name: string,
  sizeClass: BlueprintSizeClassId = "S",
  theme: ShipThemeId = "federation",
): ShipPrefabDocumentV1 {
  const tiles: ShapeTilePlacement[] = [];
  for (let x = 0; x < 8; x++)
    for (let y = 0; y < 4; y++)
      tiles.push({ x, y, shape: "square", rot: 0, reflected: false });
  return {
    schema: SHIP_PREFAB_SCHEMA,
    id,
    name,
    revision: 1,
    description: "",
    faction: "",
    role: "",
    theme,
    sizeClass,
    decks: [{ index: 0, name: "Main deck" }],
    volumes: [
      {
        id: "hull",
        kind: "hull",
        height: "deck",
        deck: 0,
        tiles,
        spine: false,
      },
    ],
    rooms: [
      {
        id: "bridge",
        label: "BRIDGE",
        type: "bridge",
        deck: 0,
        rect: [4, 0, 8, 4],
      },
    ],
    edges: [],
    mounts: [],
    mountTiles: [],
    skylights: [],
    markings: {
      name: name.toUpperCase().slice(0, 16),
      number: "",
      emblem: "none",
    },
  };
}

/** Unused export guard so tree-shaking keeps the helpers referenced by tests. */
export const __prefabInternals = { unitSegments, ekey, insidePolygon };
