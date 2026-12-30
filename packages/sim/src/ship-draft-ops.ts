/**
 * Pure, deterministic, validated 3D ship assembly draft operations & room furnishing
 * persistence (issue #188).
 *
 * Design invariants:
 * - Multi-deck origin remains anchored to deck 0 (`prefabOrigin`), preserving single-deck pins.
 * - Rooms are labels only (`PrefabRoom` with bounds + deckIndex + role type); never structural walls.
 * - Cosmetic per-room dressing choices (`PrefabRoom.dressingSeed`: omitted = default/inherit,
 *   `null` = disabled, integer `0..2147483647` = stable seed) are mutated exclusively via the
 *   explicit `set_room_dressing` operation; strict key allowlists continue to reject arbitrary
 *   auto-decor fields on every other operation and persisted furnishing record.
 * - Reuses `readShipPrefab` and `validateShipPrefabDraft` from `@sidereal/content/ship-prefab` so
 *   size class limits, hardpoint budgets, non-overlap, and roof-mount clearance are enforced
 *   identically across direct draft saves and incremental assembly operations.
 */
import {
  EDGE_TYPE_IDS,
  FACE_NORMALS,
  G,
  MOUNT_SIZE_IDS,
  MOUNT_TILE_KINDS,
  ROOM_TYPE_IDS,
  TEXEL,
  insideOutline,
  type EdgeTypeId,
  type FaceNormal,
  type MountSizeId,
  type MountTileKind,
  type Pt,
  type RoomTypeId,
} from "@sidereal/content/construction-grammar";
import {
  PREFAB_FIXTURE_DESIGNS,
  ROOM_DRESSING_SEED_MAX,
  SHIP_PREFAB_LIMITS,
  SHIP_PREFAB_SCHEMA,
  deckApproachZones,
  deckVolume,
  deriveInterior,
  fixtureDesignTexels,
  fixtureSize,
  mountClearanceRects,
  mountOccupiedRects,
  placeMount,
  planRectsOverlap,
  prefabOrigin,
  readShipPrefab,
  roomCells,
  validateShipPrefabDraft,
  type PrefabComponentCatalog,
  type PrefabEdge,
  type PrefabFixtureDesign,
  type PrefabMount,
  type PrefabMountTile,
  type PrefabRoom,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { fleetAccessPhysicalGeometry } from "@sidereal/content/prefabs";
import { ROOM_PROPS } from "@sidereal/content/ship-furniture";
import { canonicalPolygon, positiveOverlap } from "./layout-geometry";

export const SERVICE_PIPE_CHANNELS = [
  "power",
  "coolant",
  "fuel",
  "data",
  "oxygen",
] as const;
export type ServicePipeChannel = (typeof SERVICE_PIPE_CHANNELS)[number];

export const SHIP_DRAFT_OP_LIMITS = {
  maxOperationBytes: 32768,
  maxServicePipes: 64,
  maxPipeWaypoints: 64,
  maxPipeLengthM: 256,
  maxFurnishings: 128,
  minFurnishingFootprintM: 0.2,
  maxFurnishingFootprintM: 8.0,
  defaultFurnishingFootprintM: [1, 1] as readonly [number, number],
} as const;

export interface ShipServicePipe {
  id: string;
  deckIndex: number;
  channel: ServicePipeChannel;
  /** Orthogonal integer lattice waypoints [x, y] on the 1 m ship plan grid. */
  waypoints: [number, number][];
}

export interface ShipDraftFurnishing {
  placementId: string;
  deckIndex: number;
  objectId: string;
  x: number;
  y: number;
  /** Yaw in radians (finite, within [-2*PI, 2*PI]). */
  yaw: number;
  /** Optional plan footprint [widthM, depthM]. */
  footprintM?: [number, number];
}

export interface ShipDraftExtensions {
  servicePipes?: ShipServicePipe[];
  furnishings?: ShipDraftFurnishing[];
}

export interface ShipDraftState {
  document: ShipPrefabDocumentV1;
  servicePipes: ShipServicePipe[];
  furnishings: ShipDraftFurnishing[];
}

export type ShipDraftInput =
  | ShipPrefabDocumentV1
  | {
      document: ShipPrefabDocumentV1;
      servicePipes?: readonly ShipServicePipe[];
      furnishings?: readonly ShipDraftFurnishing[];
    };

export interface StampRoomOperation {
  kind: "stamp_room";
  id: string;
  label: string;
  type: RoomTypeId;
  deckIndex: number;
  /** Cell rectangle [x0, y0, x1, y1), whole metres. */
  bounds: [number, number, number, number];
}

export interface SetWallOpeningOperation {
  kind: "set_wall_opening";
  id: string;
  deckIndex: number;
  remove?: boolean;
  a?: [number, number];
  b?: [number, number];
  edgeType?: EdgeTypeId;
}

export interface PlaceMountOperation {
  kind: "place_mount";
  id: string;
  component: string;
  attach: "top" | "face" | "edge" | "interior";
  at: [number, number];
  normal?: FaceNormal;
  z?: number;
  tile?: string;
  mountTile?: PrefabMountTile;
}

export interface RemoveMountOperation {
  kind: "remove_mount";
  id: string;
  removeTile?: boolean;
}

export interface RouteServicePipeOperation {
  kind: "route_service_pipe";
  id: string;
  deckIndex: number;
  channel: ServicePipeChannel;
  waypoints?: [number, number][];
  remove?: boolean;
}

export interface PlaceFurnishingOperation {
  kind: "place_furnishing";
  deckIndex: number;
  placementId: string;
  objectId: string;
  x: number;
  y: number;
  yaw: number;
  footprintM?: [number, number];
}

export interface MoveFurnishingOperation {
  kind: "move_furnishing";
  deckIndex: number;
  placementId: string;
  x: number;
  y: number;
  yaw: number;
}

export interface RemoveFurnishingOperation {
  kind: "remove_furnishing";
  placementId: string;
  deckIndex?: number;
}

export const ROOM_DRESSING_MODES = ["default", "disabled", "seed"] as const;
export type RoomDressingMode = (typeof ROOM_DRESSING_MODES)[number];

export interface SetRoomDressingOperation {
  kind: "set_room_dressing";
  roomId: string;
  /** "default" clears override (inherit), "disabled" sets null (bare), "seed" locks an integer seed. */
  mode: RoomDressingMode;
  /** Required integer 0..2147483647 when mode === "seed"; must be omitted otherwise. */
  seed?: number;
}

export type ShipDraftOperation =
  | StampRoomOperation
  | SetRoomDressingOperation
  | SetWallOpeningOperation
  | PlaceMountOperation
  | RemoveMountOperation
  | RouteServicePipeOperation
  | PlaceFurnishingOperation
  | MoveFurnishingOperation
  | RemoveFurnishingOperation;

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const LABEL_RE = /^[A-Za-z0-9 ._/'&-]{1,32}$/;
const COMPONENT_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const OBJECT_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/;
const EPS = 1e-6;

function fail(path: string, why: string): never {
  throw Error(`Invalid ship draft operation (${path}): ${why}`);
}

function strictObj(
  value: unknown,
  path: string,
  required: readonly string[],
  optional: readonly string[] = [],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail(path, "expected an object");
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!required.includes(key) && !optional.includes(key))
      fail(path, `unknown field ${key}`);
  }
  for (const key of required) {
    if (!(key in record)) fail(path, `missing field ${key}`);
  }
  return record;
}

function readInt(
  value: unknown,
  path: string,
  lo: number = -SHIP_PREFAB_LIMITS.coordinate,
  hi: number = SHIP_PREFAB_LIMITS.coordinate,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < lo ||
    value > hi
  )
    fail(path, `expected integer in [${lo}, ${hi}]`);
  return value;
}

function readHalf(value: unknown, path: string): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    Math.abs(value) > SHIP_PREFAB_LIMITS.coordinate ||
    !Number.isInteger(value * 2)
  )
    fail(path, "expected coordinate on the 0.5 m grid");
  return value;
}

function readFinite(
  value: unknown,
  path: string,
  lo: number = -SHIP_PREFAB_LIMITS.coordinate,
  hi: number = SHIP_PREFAB_LIMITS.coordinate,
): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < lo ||
    value > hi
  )
    fail(path, `expected finite number in [${lo}, ${hi}]`);
  return Math.round(value * 1e6) / 1e6 + 0;
}

function readStr(value: unknown, path: string, re: RegExp): string {
  if (typeof value !== "string" || !re.test(value)) fail(path, "invalid text");
  return value;
}

function readOneOf<T extends string>(
  value: unknown,
  path: string,
  values: readonly T[],
): T {
  if (typeof value !== "string" || !values.includes(value as T))
    fail(path, `expected one of ${values.join(", ")}`);
  return value as T;
}

function readIntPair(value: unknown, path: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2)
    fail(path, "expected [x, y] pair");
  return [readInt(value[0], `${path}[0]`), readInt(value[1], `${path}[1]`)];
}

function readHalfPair(value: unknown, path: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2)
    fail(path, "expected [x, y] pair");
  return [readHalf(value[0], `${path}[0]`), readHalf(value[1], `${path}[1]`)];
}

function readFootprint(
  value: unknown,
  path: string,
): [number, number] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length !== 2)
    fail(path, "expected [widthM, depthM]");
  return [
    readFinite(
      value[0],
      `${path}[0]`,
      SHIP_DRAFT_OP_LIMITS.minFurnishingFootprintM,
      SHIP_DRAFT_OP_LIMITS.maxFurnishingFootprintM,
    ),
    readFinite(
      value[1],
      `${path}[1]`,
      SHIP_DRAFT_OP_LIMITS.minFurnishingFootprintM,
      SHIP_DRAFT_OP_LIMITS.maxFurnishingFootprintM,
    ),
  ];
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Parse and strictly validate a service pipe record (rejects unknown / auto-decor fields). */
export function readShipServicePipe(
  value: unknown,
  path = "servicePipe",
): ShipServicePipe {
  const o = strictObj(value, path, ["id", "deckIndex", "channel", "waypoints"]);
  if (
    !Array.isArray(o.waypoints) ||
    o.waypoints.length < 2 ||
    o.waypoints.length > SHIP_DRAFT_OP_LIMITS.maxPipeWaypoints
  )
    fail(
      `${path}.waypoints`,
      `expected 2..${SHIP_DRAFT_OP_LIMITS.maxPipeWaypoints} waypoints`,
    );
  const waypoints = o.waypoints.map((pt, i) =>
    readIntPair(pt, `${path}.waypoints[${i}]`),
  );
  return {
    id: readStr(o.id, `${path}.id`, ID_RE),
    deckIndex: readInt(o.deckIndex, `${path}.deckIndex`, 0, 7),
    channel: readOneOf(o.channel, `${path}.channel`, SERVICE_PIPE_CHANNELS),
    waypoints,
  };
}

/** Parse and strictly validate a persisted room furnishing record (zero auto-decor fields). */
export function readShipDraftFurnishing(
  value: unknown,
  path = "furnishing",
): ShipDraftFurnishing {
  const o = strictObj(
    value,
    path,
    ["placementId", "deckIndex", "objectId", "x", "y", "yaw"],
    ["footprintM"],
  );
  const footprintM = readFootprint(o.footprintM, `${path}.footprintM`);
  return {
    placementId: readStr(o.placementId, `${path}.placementId`, ID_RE),
    deckIndex: readInt(o.deckIndex, `${path}.deckIndex`, 0, 7),
    objectId: readStr(o.objectId, `${path}.objectId`, OBJECT_RE),
    x: readFinite(o.x, `${path}.x`),
    y: readFinite(o.y, `${path}.y`),
    yaw: readFinite(o.yaw, `${path}.yaw`, -Math.PI * 2, Math.PI * 2),
    ...(footprintM ? { footprintM } : {}),
  };
}

/** Parse and strictly validate untrusted operation JSON or object. */
export function readShipDraftOperation(value: unknown): ShipDraftOperation {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("operation", "expected an object");
  const kind = (value as Record<string, unknown>).kind;
  if (kind === "stamp_room") {
    const o = strictObj(value, "stamp_room", [
      "kind",
      "id",
      "label",
      "type",
      "deckIndex",
      "bounds",
    ]);
    if (!Array.isArray(o.bounds) || o.bounds.length !== 4)
      fail("stamp_room.bounds", "expected [x0, y0, x1, y1]");
    const bounds: [number, number, number, number] = [
      readInt(o.bounds[0], "stamp_room.bounds[0]"),
      readInt(o.bounds[1], "stamp_room.bounds[1]"),
      readInt(o.bounds[2], "stamp_room.bounds[2]"),
      readInt(o.bounds[3], "stamp_room.bounds[3]"),
    ];
    if (bounds[2] <= bounds[0] || bounds[3] <= bounds[1])
      fail("stamp_room.bounds", "expected x1 > x0 and y1 > y0");
    return {
      kind: "stamp_room",
      id: readStr(o.id, "stamp_room.id", ID_RE),
      label: readStr(o.label, "stamp_room.label", LABEL_RE),
      type: readOneOf(o.type, "stamp_room.type", ROOM_TYPE_IDS),
      deckIndex: readInt(o.deckIndex, "stamp_room.deckIndex", 0, 7),
      bounds,
    };
  }
  if (kind === "set_room_dressing") {
    const o = strictObj(
      value,
      "set_room_dressing",
      ["kind", "roomId", "mode"],
      ["seed"],
    );
    const roomId = readStr(o.roomId, "set_room_dressing.roomId", ID_RE);
    const mode = readOneOf(
      o.mode,
      "set_room_dressing.mode",
      ROOM_DRESSING_MODES,
    );
    if (mode === "seed") {
      if (o.seed === undefined)
        fail("set_room_dressing.seed", "seed is required when mode is 'seed'");
      return {
        kind: "set_room_dressing",
        roomId,
        mode,
        seed: readInt(
          o.seed,
          "set_room_dressing.seed",
          0,
          ROOM_DRESSING_SEED_MAX,
        ),
      };
    }
    if (o.seed !== undefined)
      fail(
        "set_room_dressing.seed",
        `seed is not allowed when mode is '${mode}'`,
      );
    return { kind: "set_room_dressing", roomId, mode };
  }
  if (kind === "set_wall_opening") {
    const o = strictObj(
      value,
      "set_wall_opening",
      ["kind", "id", "deckIndex"],
      ["remove", "a", "b", "edgeType"],
    );
    const remove = o.remove === true;
    if (o.remove !== undefined && typeof o.remove !== "boolean")
      fail("set_wall_opening.remove", "expected boolean");
    if (remove) {
      if (o.a !== undefined || o.b !== undefined || o.edgeType !== undefined)
        fail("set_wall_opening", "remove cannot specify a, b or edgeType");
      return {
        kind: "set_wall_opening",
        id: readStr(o.id, "set_wall_opening.id", ID_RE),
        deckIndex: readInt(o.deckIndex, "set_wall_opening.deckIndex", 0, 7),
        remove: true,
      };
    }
    return {
      kind: "set_wall_opening",
      id: readStr(o.id, "set_wall_opening.id", ID_RE),
      deckIndex: readInt(o.deckIndex, "set_wall_opening.deckIndex", 0, 7),
      a: readIntPair(o.a, "set_wall_opening.a"),
      b: readIntPair(o.b, "set_wall_opening.b"),
      edgeType: readOneOf(
        o.edgeType,
        "set_wall_opening.edgeType",
        EDGE_TYPE_IDS,
      ),
    };
  }
  if (kind === "place_mount") {
    const o = strictObj(
      value,
      "place_mount",
      ["kind", "id", "component", "attach", "at"],
      ["normal", "z", "tile", "mountTile"],
    );
    const op: PlaceMountOperation = {
      kind: "place_mount",
      id: readStr(o.id, "place_mount.id", ID_RE),
      component: readStr(o.component, "place_mount.component", COMPONENT_RE),
      attach: readOneOf(o.attach, "place_mount.attach", [
        "top",
        "face",
        "edge",
        "interior",
      ] as const),
      at: readHalfPair(o.at, "place_mount.at"),
    };
    if (o.normal !== undefined)
      op.normal = readOneOf(o.normal, "place_mount.normal", FACE_NORMALS);
    if (o.z !== undefined) op.z = readInt(o.z, "place_mount.z", -64, 128);
    if (o.tile !== undefined)
      op.tile = readStr(o.tile, "place_mount.tile", ID_RE);
    if (o.mountTile !== undefined) {
      const mt = strictObj(o.mountTile, "place_mount.mountTile", [
        "id",
        "kind",
        "size",
        "at",
        "facing",
      ]);
      op.mountTile = {
        id: readStr(mt.id, "place_mount.mountTile.id", ID_RE),
        kind: readOneOf(
          mt.kind,
          "place_mount.mountTile.kind",
          MOUNT_TILE_KINDS,
        ) as MountTileKind,
        size: readOneOf(
          mt.size,
          "place_mount.mountTile.size",
          MOUNT_SIZE_IDS,
        ) as MountSizeId,
        at: readHalfPair(mt.at, "place_mount.mountTile.at"),
        facing: readOneOf(
          mt.facing,
          "place_mount.mountTile.facing",
          FACE_NORMALS,
        ),
      };
    }
    return op;
  }
  if (kind === "remove_mount") {
    const o = strictObj(value, "remove_mount", ["kind", "id"], ["removeTile"]);
    if (o.removeTile !== undefined && typeof o.removeTile !== "boolean")
      fail("remove_mount.removeTile", "expected boolean");
    return {
      kind: "remove_mount",
      id: readStr(o.id, "remove_mount.id", ID_RE),
      ...(o.removeTile ? { removeTile: true } : {}),
    };
  }
  if (kind === "route_service_pipe") {
    const o = strictObj(
      value,
      "route_service_pipe",
      ["kind", "id", "deckIndex", "channel"],
      ["waypoints", "remove"],
    );
    const remove = o.remove === true;
    if (o.remove !== undefined && typeof o.remove !== "boolean")
      fail("route_service_pipe.remove", "expected boolean");
    if (remove) {
      return {
        kind: "route_service_pipe",
        id: readStr(o.id, "route_service_pipe.id", ID_RE),
        deckIndex: readInt(o.deckIndex, "route_service_pipe.deckIndex", 0, 7),
        channel: readOneOf(
          o.channel,
          "route_service_pipe.channel",
          SERVICE_PIPE_CHANNELS,
        ),
        remove: true,
      };
    }
    const pipe = readShipServicePipe(
      {
        id: o.id,
        deckIndex: o.deckIndex,
        channel: o.channel,
        waypoints: o.waypoints,
      },
      "route_service_pipe",
    );
    return {
      kind: "route_service_pipe",
      ...pipe,
    };
  }
  if (kind === "place_furnishing") {
    const o = strictObj(
      value,
      "place_furnishing",
      ["kind", "deckIndex", "placementId", "objectId", "x", "y", "yaw"],
      ["footprintM"],
    );
    const f = readShipDraftFurnishing(
      {
        placementId: o.placementId,
        deckIndex: o.deckIndex,
        objectId: o.objectId,
        x: o.x,
        y: o.y,
        yaw: o.yaw,
        ...(o.footprintM !== undefined ? { footprintM: o.footprintM } : {}),
      },
      "place_furnishing",
    );
    return { kind: "place_furnishing", ...f };
  }
  if (kind === "move_furnishing") {
    const o = strictObj(value, "move_furnishing", [
      "kind",
      "deckIndex",
      "placementId",
      "x",
      "y",
      "yaw",
    ]);
    return {
      kind: "move_furnishing",
      deckIndex: readInt(o.deckIndex, "move_furnishing.deckIndex", 0, 7),
      placementId: readStr(o.placementId, "move_furnishing.placementId", ID_RE),
      x: readFinite(o.x, "move_furnishing.x"),
      y: readFinite(o.y, "move_furnishing.y"),
      yaw: readFinite(o.yaw, "move_furnishing.yaw", -Math.PI * 2, Math.PI * 2),
    };
  }
  if (kind === "remove_furnishing") {
    const o = strictObj(
      value,
      "remove_furnishing",
      ["kind", "placementId"],
      ["deckIndex"],
    );
    return {
      kind: "remove_furnishing",
      placementId: readStr(
        o.placementId,
        "remove_furnishing.placementId",
        ID_RE,
      ),
      ...(o.deckIndex !== undefined
        ? {
            deckIndex: readInt(
              o.deckIndex,
              "remove_furnishing.deckIndex",
              0,
              7,
            ),
          }
        : {}),
    };
  }
  fail("kind", `unsupported operation kind ${String(kind)}`);
}

export function parseShipDraftOperationJson(raw: string): ShipDraftOperation {
  if (
    typeof raw !== "string" ||
    new TextEncoder().encode(raw).length >
      SHIP_DRAFT_OP_LIMITS.maxOperationBytes
  )
    fail("json", "operation payload exceeds size limit");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    fail("json", "malformed JSON");
  }
  return readShipDraftOperation(parsed);
}

/** Validate persisted under-floor service pipes against the prefab's declared deck outlines. */
export function validateShipServicePipes(
  doc: ShipPrefabDocumentV1,
  pipes: readonly ShipServicePipe[],
): ShipServicePipe[] {
  if (pipes.length > SHIP_DRAFT_OP_LIMITS.maxServicePipes)
    throw Error(
      `Too many service pipes (max ${SHIP_DRAFT_OP_LIMITS.maxServicePipes})`,
    );
  const declaredDecks = new Set(doc.decks.map((d) => d.index));
  const seenIds = new Set<string>();
  const normalized: ShipServicePipe[] = [];
  for (let i = 0; i < pipes.length; i++) {
    const pipe = readShipServicePipe(pipes[i], `servicePipes[${i}]`);
    if (seenIds.has(pipe.id))
      throw Error(`Duplicate service pipe id ${pipe.id}`);
    seenIds.add(pipe.id);
    if (!declaredDecks.has(pipe.deckIndex))
      throw Error(
        `Service pipe ${pipe.id} references undeclared deck ${pipe.deckIndex}`,
      );
    const dv = deckVolume(doc, pipe.deckIndex);
    if (!dv?.outline)
      throw Error(
        `Service pipe ${pipe.id} requires a walkable hull volume on deck ${pipe.deckIndex}`,
      );
    const [bx0, by0, bx1, by1] = dv.bounds;
    let totalLength = 0;
    const usedUnitEdges = new Set<string>();
    for (let j = 0; j < pipe.waypoints.length; j++) {
      const [wx, wy] = pipe.waypoints[j];
      if (wx < bx0 || wx > bx1 || wy < by0 || wy > by1)
        throw Error(
          `Service pipe ${pipe.id} waypoint [${wx}, ${wy}] lies outside deck ${pipe.deckIndex} bounds`,
        );
      if (j === 0) continue;
      const [ax, ay] = pipe.waypoints[j - 1];
      const dx = wx - ax;
      const dy = wy - ay;
      if ((dx !== 0) === (dy !== 0))
        throw Error(
          `Service pipe ${pipe.id} segment ${j - 1} must be orthogonal with non-zero length`,
        );
      const len = Math.abs(dx) + Math.abs(dy);
      totalLength += len;
      if (totalLength > SHIP_DRAFT_OP_LIMITS.maxPipeLengthM)
        throw Error(
          `Service pipe ${pipe.id} exceeds max run length (${SHIP_DRAFT_OP_LIMITS.maxPipeLengthM} m)`,
        );
      const sx = Math.sign(dx);
      const sy = Math.sign(dy);
      for (let step = 0; step < len; step++) {
        const x0 = ax + sx * step;
        const y0 = ay + sy * step;
        const x1 = x0 + sx;
        const y1 = y0 + sy;
        const edgeKey =
          x0 < x1 || (x0 === x1 && y0 <= y1)
            ? `${x0},${y0}|${x1},${y1}`
            : `${x1},${y1}|${x0},${y0}`;
        if (usedUnitEdges.has(edgeKey))
          throw Error(
            `Service pipe ${pipe.id} overlaps itself at segment ${edgeKey}`,
          );
        usedUnitEdges.add(edgeKey);
        const mx = (x0 + x1) / 2;
        const my = (y0 + y1) / 2;
        const probes: Pt[] = [
          [mx, my],
          [mx + 0.25, my],
          [mx - 0.25, my],
          [mx, my + 0.25],
          [mx, my - 0.25],
        ];
        if (!probes.some(([px, py]) => insideOutline(dv.outline!, px, py)))
          throw Error(
            `Service pipe ${pipe.id} runs outside deck ${pipe.deckIndex} hull envelope`,
          );
      }
    }
    normalized.push(pipe);
  }
  return normalized.sort((a, b) => a.id.localeCompare(b.id));
}

const GRAMMAR_SOCKET_TEXELS: ReadonlyMap<string, readonly [number, number]> =
  (() => {
    const map = new Map<string, readonly [number, number]>();
    for (const spec of Object.values(G.roomTypes)) {
      for (const [id, wT, dT] of spec.sockets) {
        if (!map.has(id)) map.set(id, [wT, dT]);
      }
    }
    // Preserve explicit fleet-fixture study envelopes (e.g. lounge-sofa, bridge-bank).
    for (const design of PREFAB_FIXTURE_DESIGNS) {
      const [wT, dT] = fixtureDesignTexels(design);
      map.set(design, [wT, dT]);
    }
    return map;
  })();

const ROOM_PROP_SIZES: ReadonlyMap<string, readonly [number, number]> = new Map(
  ROOM_PROPS.map((prop) => [prop.id, prop.size] as const),
);

/**
 * Room-grammar, fixture, and `ROOM_PROPS` objectIds with authoritative server-known
 * default footprints. Any other valid objectId matching OBJECT_RE (such as Orbital
 * study `prop.props_*` ids) is accepted and uses its explicit `footprintM` when
 * supplied, or the 1.0 x 1.0 m default.
 */
export const SHIP_DRAFT_FURNISHING_KNOWN_DESIGN_IDS: readonly string[] =
  Object.freeze(
    [
      ...new Set([...GRAMMAR_SOCKET_TEXELS.keys(), ...ROOM_PROP_SIZES.keys()]),
    ].sort(),
  );

const roundMetres = (n: number) => Math.round(n * 1e6) / 1e6 + 0;

/** Known server-side plan footprint [widthM, depthM] for a grammar/fixture or `ROOM_PROPS` objectId, if any. */
export function shipDraftFurnishingKnownFootprint(
  objectId: string,
): [number, number] | undefined {
  const texels = GRAMMAR_SOCKET_TEXELS.get(objectId);
  if (texels) return [texels[0] * TEXEL, texels[1] * TEXEL];
  const propSize = ROOM_PROP_SIZES.get(objectId);
  if (propSize) return [propSize[0], propSize[1]];
  return undefined;
}

/** Effective authoritative plan footprint [widthM, depthM] (m) for a ShipDraftFurnishing. */
export function shipDraftFurnishingFootprint(
  f: Pick<ShipDraftFurnishing, "objectId" | "footprintM">,
): [number, number] {
  if (f.footprintM) return [f.footprintM[0], f.footprintM[1]];
  const known = shipDraftFurnishingKnownFootprint(f.objectId);
  if (known) return known;
  return [
    SHIP_DRAFT_OP_LIMITS.defaultFurnishingFootprintM[0],
    SHIP_DRAFT_OP_LIMITS.defaultFurnishingFootprintM[1],
  ];
}

/** Exact oriented 4-corner plan-metre footprint polygon (+X fore, +Y port, CCW). */
export function shipDraftFurnishingPolygonPlan(
  f: Pick<ShipDraftFurnishing, "objectId" | "x" | "y" | "yaw" | "footprintM">,
): [number, number][] {
  const [w, d] = shipDraftFurnishingFootprint(f);
  const hw = w / 2;
  const hd = d / 2;
  const c = Math.cos(f.yaw);
  const s = Math.sin(f.yaw);
  const corners: readonly [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  return corners.map(([lx, ly]) => [
    roundMetres(f.x + lx * c - ly * s),
    roundMetres(f.y + lx * s + ly * c),
  ]);
}

/** Exact oriented 4-corner ship-local collision polygon (x starboard, y fore, canonical CCW, metres). */
export function shipDraftFurnishingPolygonShip(
  doc: ShipPrefabDocumentV1,
  f: Pick<ShipDraftFurnishing, "objectId" | "x" | "y" | "yaw" | "footprintM">,
): [number, number][] {
  const [ox, oy] = prefabOrigin(doc);
  return canonicalPolygon(
    shipDraftFurnishingPolygonPlan(f).map(([px, py]) => [
      roundMetres(-(py - oy)),
      roundMetres(px - ox),
    ]),
  );
}

function segmentIntersectsPolygonInterior(
  a: Pt,
  b: Pt,
  poly: readonly [number, number][],
): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let tMin = 0;
  let tMax = 1;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const ex = q[0] - p[0];
    const ey = q[1] - p[1];
    const len = Math.hypot(ex, ey);
    if (len <= EPS) continue;
    // CCW polygon inward normal.
    const nx = -ey;
    const ny = ex;
    const num = nx * (a[0] - p[0]) + ny * (a[1] - p[1]);
    const den = nx * dx + ny * dy;
    const margin = EPS * len;
    if (Math.abs(den) <= 1e-12) {
      if (num <= margin) return false;
      continue;
    }
    const tEdge = (margin - num) / den;
    if (den > 0) tMin = Math.max(tMin, tEdge);
    else tMax = Math.min(tMax, tEdge);
    if (tMin >= tMax - 1e-9) return false;
  }
  return tMax > tMin + 1e-9;
}

function rectToPoly(
  r: readonly [number, number, number, number],
): [number, number][] {
  return [
    [r[0], r[1]],
    [r[2], r[1]],
    [r[2], r[3]],
    [r[0], r[3]],
  ];
}

function polyAabb(
  poly: readonly [number, number][],
): [number, number, number, number] {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Validate persisted room furnishings against deck outlines, rooms, walls, approaches, sockets, mounts & overlaps. */
export function validateShipDraftFurnishings(
  doc: ShipPrefabDocumentV1,
  furnishings: readonly ShipDraftFurnishing[],
  catalog?: PrefabComponentCatalog,
): ShipDraftFurnishing[] {
  if (furnishings.length > SHIP_DRAFT_OP_LIMITS.maxFurnishings)
    throw Error(
      `Too many draft furnishings (max ${SHIP_DRAFT_OP_LIMITS.maxFurnishings})`,
    );
  if (doc.authoredGameplay && furnishings.length > 0)
    throw Error(
      "Draft furnishings are not available for fixed authored gameplay ships",
    );
  const declaredDecks = new Set(doc.decks.map((d) => d.index));
  const seenIds = new Set<string>();
  const normalized: ShipDraftFurnishing[] = [];
  const deckCache = new Map<
    number,
    {
      dv: ReturnType<typeof deckVolume>;
      interior: ReturnType<typeof deriveInterior>;
      walkableCells: Set<string>;
      approaches: ReturnType<typeof deckApproachZones>;
      rooms: PrefabRoom[];
      polys: { id: string; poly: [number, number][] }[];
    }
  >();

  const getDeckContext = (deckIndex: number) => {
    let entry = deckCache.get(deckIndex);
    if (!entry) {
      const dv = deckVolume(doc, deckIndex);
      const interior = deriveInterior(doc, deckIndex, catalog);
      const walkableCells = new Set(
        interior.floors
          .filter((f) => !f.partial)
          .map((f) => `${f.cell[0]},${f.cell[1]}`),
      );
      const approaches = deckApproachZones(
        interior.doors,
        interior.station?.at ?? null,
        (x, y) => walkableCells.has(`${Math.floor(x)},${Math.floor(y)}`),
      );
      const rooms = doc.rooms.filter((r) => r.deck === deckIndex);
      const polys: { id: string; poly: [number, number][] }[] = [];
      // Reserve derived room sockets (including control seats & deck-0 fixtures) on this deck.
      const socketCounts = new Map<string, number>();
      const seenFixtures = new Set<string>();
      for (const s of interior.sockets) {
        const n = socketCounts.get(s.room) ?? 0;
        socketCounts.set(s.room, n + 1);
        if (s.fixture) seenFixtures.add(s.fixture);
        polys.push({
          id: s.fixture ? `fixture:${s.fixture}` : `socket:${s.room}:${n}`,
          poly: rectToPoly([
            s.at[0],
            s.at[1],
            s.at[0] + s.size[0],
            s.at[1] + s.size[1],
          ]),
        });
      }
      if (deckIndex === 0) {
        for (const fx of doc.fixtures ?? []) {
          if (seenFixtures.has(fx.id)) continue;
          const [w, h] = fixtureSize(fx);
          polys.push({
            id: `fixture:${fx.id}`,
            poly: rectToPoly([fx.at[0], fx.at[1], fx.at[0] + w, fx.at[1] + h]),
          });
        }
        if (catalog) {
          for (const m of doc.mounts) {
            if (m.attach !== "interior" || !catalog.get(m.component)) continue;
            const placed = placeMount(m, catalog.get(m.component), [], doc);
            for (const rect of [
              ...mountOccupiedRects(placed),
              ...mountClearanceRects(placed),
            ]) {
              polys.push({
                id: `mount:${m.id}`,
                poly: rectToPoly(rect),
              });
            }
          }
        }
        for (const access of fleetAccessPhysicalGeometry(doc)) {
          for (const solid of [...access.frame, ...access.pockets]) {
            if (solid.minZ >= 1.8 + 0.1875 || solid.maxZ <= 0.1875) continue;
            polys.push({
              id: `access:${solid.id}`,
              poly: solid.polygon.map(([x, y]) => [x, y] as [number, number]),
            });
          }
        }
      }
      entry = { dv, interior, walkableCells, approaches, rooms, polys };
      deckCache.set(deckIndex, entry);
    }
    return entry;
  };

  for (let i = 0; i < furnishings.length; i++) {
    const f = readShipDraftFurnishing(furnishings[i], `furnishings[${i}]`);
    if (seenIds.has(f.placementId))
      throw Error(`Duplicate furnishing placementId ${f.placementId}`);
    seenIds.add(f.placementId);
    // Prevent spoofed undersized footprints on ROOM_PROPS-only designs (e.g. decor.*);
    // accepts exact mesh size (Fine mode) and >= enclosing ¼ SCU rectangles (SCU mode).
    if (
      f.footprintM &&
      !GRAMMAR_SOCKET_TEXELS.has(f.objectId) &&
      ROOM_PROP_SIZES.has(f.objectId)
    ) {
      const [minW, minD] = ROOM_PROP_SIZES.get(f.objectId)!;
      if (f.footprintM[0] + EPS < minW || f.footprintM[1] + EPS < minD) {
        throw Error(
          `Furnishing ${f.placementId} footprint [${f.footprintM[0]}, ${f.footprintM[1]}] is smaller than design ${f.objectId} envelope [${minW}, ${minD}]`,
        );
      }
    }
    if (!declaredDecks.has(f.deckIndex))
      throw Error(
        `Furnishing ${f.placementId} references undeclared deck ${f.deckIndex}`,
      );
    const ctx = getDeckContext(f.deckIndex);
    if (!ctx.dv?.outline)
      throw Error(
        `Furnishing ${f.placementId} requires a walkable hull volume on deck ${f.deckIndex}`,
      );
    const poly = shipDraftFurnishingPolygonPlan(f);
    const samplePts: [number, number][] = [[f.x, f.y], ...poly];
    for (const [px, py] of samplePts) {
      if (!insideOutline(ctx.dv.outline, px, py))
        throw Error(
          `Furnishing ${f.placementId} extends outside deck ${f.deckIndex} hull bounds`,
        );
    }
    // Must stand fully inside one declared room on this deck and on full walkable floor.
    const hostRoom = ctx.rooms.find((r) =>
      samplePts.every(
        ([px, py]) =>
          px >= r.rect[0] - EPS &&
          px <= r.rect[2] + EPS &&
          py >= r.rect[1] - EPS &&
          py <= r.rect[3] + EPS,
      ),
    );
    if (!hostRoom)
      throw Error(
        `Furnishing ${f.placementId} must lie inside a single room on deck ${f.deckIndex}`,
      );
    const aabb = polyAabb(poly);
    const cMinX = Math.floor(aabb[0] + EPS);
    const cMaxX = Math.ceil(aabb[2] - EPS);
    const cMinY = Math.floor(aabb[1] + EPS);
    const cMaxY = Math.ceil(aabb[3] - EPS);
    for (let cx = cMinX; cx < cMaxX; cx++) {
      for (let cy = cMinY; cy < cMaxY; cy++) {
        if (!positiveOverlap(poly, rectToPoly([cx, cy, cx + 1, cy + 1])))
          continue;
        if (!ctx.walkableCells.has(`${cx},${cy}`))
          throw Error(
            `Furnishing ${f.placementId} requires full walkable floor cells on deck ${f.deckIndex}`,
          );
      }
    }
    // Must not straddle interior partition walls or explicit non-walkable edges (flush contact is legal).
    for (const partition of ctx.interior.partitions) {
      if (segmentIntersectsPolygonInterior(partition.a, partition.b, poly))
        throw Error(
          `Furnishing ${f.placementId} intersects an interior partition on deck ${f.deckIndex}`,
        );
    }
    for (const edge of doc.edges) {
      if (edge.deck !== f.deckIndex || G.edgeTypes[edge.type].walkable)
        continue;
      if (segmentIntersectsPolygonInterior(edge.a, edge.b, poly))
        throw Error(
          `Furnishing ${f.placementId} intersects an interior partition on deck ${f.deckIndex}`,
        );
    }
    // Must not block door or pilot approach clearance zones.
    for (const zone of ctx.approaches) {
      if (positiveOverlap(poly, rectToPoly(zone.rect)))
        throw Error(
          `Furnishing ${f.placementId} blocks ${zone.id} approach clearance`,
        );
    }
    // Must not overlap derived sockets, fixtures, interior mounts, access frames, or other furnishings.
    for (const other of ctx.polys) {
      if (positiveOverlap(poly, other.poly))
        throw Error(`Furnishing ${f.placementId} overlaps ${other.id}`);
    }
    ctx.polys.push({ id: f.placementId, poly });
    normalized.push(f);
  }
  return normalized.sort((a, b) => a.placementId.localeCompare(b.placementId));
}

function normalizeState(input: ShipDraftInput): ShipDraftState {
  if ("schema" in input && input.schema === SHIP_PREFAB_SCHEMA) {
    return {
      document: readShipPrefab(cloneJson(input)),
      servicePipes: [],
      furnishings: [],
    };
  }
  const wrapped = input as {
    document: ShipPrefabDocumentV1;
    servicePipes?: readonly ShipServicePipe[];
    furnishings?: readonly ShipDraftFurnishing[];
  };
  return {
    document: readShipPrefab(cloneJson(wrapped.document)),
    servicePipes: wrapped.servicePipes
      ? cloneJson([...wrapped.servicePipes])
      : [],
    furnishings: wrapped.furnishings ? cloneJson([...wrapped.furnishings]) : [],
  };
}

function assertPrefabDraftValid(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const checked = readShipPrefab(doc);
  const errors = validateShipPrefabDraft(checked, catalog).filter(
    (issue) => issue.severity === "error",
  );
  if (errors.length) {
    throw Error(
      `Invalid ship prefab draft: ${errors.map((e) => `${e.code}: ${e.message}`).join("; ")}`,
    );
  }
  return checked;
}

/**
 * Pure, deterministic mutation engine for 3D ship assembly drafts.
 * Validates the operation, applies it to a cloned draft state, re-validates all
 * ShipPrefabDocumentV1 + multi-deck + service pipe + room furnishing invariants,
 * and returns the new canonical state. Never mutates the caller's input.
 */
export function applyShipDraftOperation(
  input: ShipDraftInput,
  operation: ShipDraftOperation,
  catalog: PrefabComponentCatalog,
): ShipDraftState {
  const op = readShipDraftOperation(operation);
  const state = normalizeState(input);
  const doc = state.document;
  let servicePipes = state.servicePipes;
  let furnishings = state.furnishings;

  switch (op.kind) {
    case "stamp_room": {
      if (!doc.decks.some((d) => d.index === op.deckIndex))
        throw Error(`Deck ${op.deckIndex} is not declared`);
      const dv = deckVolume(doc, op.deckIndex);
      if (!dv?.outline)
        throw Error(`Deck ${op.deckIndex} has no walkable hull volume`);
      const [bx0, by0, bx1, by1] = dv.bounds;
      const [x0, y0, x1, y1] = op.bounds;
      if (x0 < bx0 || y0 < by0 || x1 > bx1 || y1 > by1)
        throw Error(
          `Room ${op.id} bounds [${op.bounds.join(",")}] exceed deck ${op.deckIndex} envelope`,
        );
      const sizeLimit = G.blueprintSizeClasses[doc.sizeClass];
      if (x1 - x0 > sizeLimit.maxCells[0] || y1 - y0 > sizeLimit.maxCells[1])
        throw Error(`Room ${op.id} exceeds size class ${doc.sizeClass} extent`);
      const nextRoom: PrefabRoom = {
        id: op.id,
        label: op.label,
        type: op.type,
        deck: op.deckIndex,
        rect: [x0, y0, x1, y1],
      };
      if (!roomCells(nextRoom, dv.outline).length)
        throw Error(`Room ${op.id} has no cells inside deck ${op.deckIndex}`);
      const idx = doc.rooms.findIndex((r) => r.id === op.id);
      if (idx >= 0) {
        const existingSeed = doc.rooms[idx]!.dressingSeed;
        doc.rooms[idx] =
          existingSeed !== undefined
            ? { ...nextRoom, dressingSeed: existingSeed }
            : nextRoom;
      } else {
        if (doc.rooms.length >= SHIP_PREFAB_LIMITS.rooms)
          throw Error(`Room limit (${SHIP_PREFAB_LIMITS.rooms}) reached`);
        doc.rooms.push(nextRoom);
      }
      break;
    }

    case "set_room_dressing": {
      if (doc.authoredGameplay)
        throw Error(
          "Procedural room dressing is not available for fixed authored gameplay ships",
        );
      const idx = doc.rooms.findIndex((r) => r.id === op.roomId);
      if (idx < 0) throw Error(`Room ${op.roomId} not found`);
      const current = doc.rooms[idx]!;
      if (op.mode === "default") {
        const { dressingSeed: _drop, ...rest } = current;
        doc.rooms[idx] = rest;
      } else if (op.mode === "disabled") {
        doc.rooms[idx] = { ...current, dressingSeed: null };
      } else {
        doc.rooms[idx] = { ...current, dressingSeed: op.seed! };
      }
      break;
    }

    case "set_wall_opening": {
      if (!doc.decks.some((d) => d.index === op.deckIndex))
        throw Error(`Deck ${op.deckIndex} is not declared`);
      if (op.remove) {
        const idx = doc.edges.findIndex(
          (e) => e.id === op.id && e.deck === op.deckIndex,
        );
        if (idx < 0)
          throw Error(
            `Wall opening ${op.id} not found on deck ${op.deckIndex}`,
          );
        doc.edges.splice(idx, 1);
      } else {
        const nextEdge: PrefabEdge = {
          id: op.id,
          deck: op.deckIndex,
          a: [op.a![0], op.a![1]],
          b: [op.b![0], op.b![1]],
          type: op.edgeType!,
        };
        const edgeSpec = G.edgeTypes[nextEdge.type];
        if (edgeSpec.door) {
          const dv = deckVolume(doc, op.deckIndex);
          if (!dv?.outline)
            throw Error(`Deck ${op.deckIndex} has no walkable hull volume`);
          const interior = deriveInterior(doc, op.deckIndex, catalog);
          const fullCells = new Set(
            interior.floors
              .filter((f) => !f.partial)
              .map((f) => `${f.cell[0]},${f.cell[1]}`),
          );
          const horizontal = nextEdge.a[1] === nextEdge.b[1];
          const lo = horizontal
            ? Math.min(nextEdge.a[0], nextEdge.b[0])
            : Math.min(nextEdge.a[1], nextEdge.b[1]);
          const hi = horizontal
            ? Math.max(nextEdge.a[0], nextEdge.b[0])
            : Math.max(nextEdge.a[1], nextEdge.b[1]);
          const fixed = horizontal ? nextEdge.a[1] : nextEdge.a[0];
          for (let u = lo; u < hi; u++) {
            const sideA = horizontal
              ? fullCells.has(`${u},${fixed}`)
              : fullCells.has(`${fixed},${u}`);
            const sideB = horizontal
              ? fullCells.has(`${u},${fixed - 1}`)
              : fullCells.has(`${fixed - 1},${u}`);
            if (!sideA || !sideB)
              throw Error(
                `Wall opening ${op.id} lacks full walkable floor clearance on both sides`,
              );
          }
        }
        const idx = doc.edges.findIndex((e) => e.id === op.id);
        if (idx >= 0) doc.edges[idx] = nextEdge;
        else {
          if (doc.edges.length >= SHIP_PREFAB_LIMITS.edges)
            throw Error(`Edge limit (${SHIP_PREFAB_LIMITS.edges}) reached`);
          doc.edges.push(nextEdge);
        }
      }
      break;
    }

    case "place_mount": {
      if (!catalog.get(op.component))
        throw Error(`Unknown ship component ${op.component}`);
      if (op.mountTile) {
        if (!doc.mountTiles) doc.mountTiles = [];
        const existingTile = doc.mountTiles.findIndex(
          (t) => t.id === op.mountTile!.id,
        );
        if (existingTile >= 0) doc.mountTiles[existingTile] = op.mountTile;
        else {
          if (doc.mountTiles.length >= SHIP_PREFAB_LIMITS.mountTiles)
            throw Error(
              `Mount tile limit (${SHIP_PREFAB_LIMITS.mountTiles}) reached`,
            );
          doc.mountTiles.push(op.mountTile);
        }
      }
      const nextMount: PrefabMount = {
        id: op.id,
        component: op.component,
        attach: op.attach,
        at: [op.at[0], op.at[1]],
        ...(op.normal !== undefined ? { normal: op.normal } : {}),
        ...(op.z !== undefined ? { z: op.z } : {}),
        ...(op.tile !== undefined
          ? { tile: op.tile }
          : op.mountTile
            ? { tile: op.mountTile.id }
            : {}),
      };
      const idx = doc.mounts.findIndex((m) => m.id === op.id);
      if (idx >= 0) doc.mounts[idx] = nextMount;
      else {
        if (doc.mounts.length >= SHIP_PREFAB_LIMITS.mounts)
          throw Error(`Mount limit (${SHIP_PREFAB_LIMITS.mounts}) reached`);
        doc.mounts.push(nextMount);
      }
      break;
    }

    case "remove_mount": {
      const idx = doc.mounts.findIndex((m) => m.id === op.id);
      if (idx < 0) throw Error(`Mount ${op.id} not found`);
      const [removed] = doc.mounts.splice(idx, 1);
      if (
        op.removeTile &&
        removed.tile &&
        doc.mountTiles &&
        !doc.mounts.some((m) => m.tile === removed.tile)
      ) {
        doc.mountTiles = doc.mountTiles.filter((t) => t.id !== removed.tile);
      }
      break;
    }

    case "route_service_pipe": {
      if (op.remove) {
        const idx = servicePipes.findIndex(
          (p) => p.id === op.id && p.deckIndex === op.deckIndex,
        );
        if (idx < 0)
          throw Error(
            `Service pipe ${op.id} not found on deck ${op.deckIndex}`,
          );
        servicePipes = servicePipes.filter((_, i) => i !== idx);
      } else {
        const nextPipe: ShipServicePipe = {
          id: op.id,
          deckIndex: op.deckIndex,
          channel: op.channel,
          waypoints: op.waypoints!.map(([x, y]) => [x, y] as [number, number]),
        };
        const idx = servicePipes.findIndex((p) => p.id === op.id);
        if (idx >= 0) {
          servicePipes = servicePipes.map((p, i) => (i === idx ? nextPipe : p));
        } else {
          servicePipes = [...servicePipes, nextPipe];
        }
      }
      break;
    }

    case "place_furnishing": {
      if (op.objectId === "cargo.standard.medium")
        throw Error("Crates are placed as cargo, not furniture");
      if (furnishings.some((f) => f.placementId === op.placementId))
        throw Error(`Furnishing ${op.placementId} already exists`);
      const nextFurnishing: ShipDraftFurnishing = {
        placementId: op.placementId,
        deckIndex: op.deckIndex,
        objectId: op.objectId,
        x: op.x,
        y: op.y,
        yaw: op.yaw,
        ...(op.footprintM ? { footprintM: [...op.footprintM] } : {}),
      };
      furnishings = [...furnishings, nextFurnishing];
      break;
    }

    case "move_furnishing": {
      const idx = furnishings.findIndex(
        (f) => f.placementId === op.placementId,
      );
      if (idx < 0) throw Error(`Furnishing ${op.placementId} not found`);
      const current = furnishings[idx];
      const moved: ShipDraftFurnishing = {
        ...current,
        deckIndex: op.deckIndex,
        x: op.x,
        y: op.y,
        yaw: op.yaw,
      };
      furnishings = furnishings.map((f, i) => (i === idx ? moved : f));
      break;
    }

    case "remove_furnishing": {
      const idx = furnishings.findIndex(
        (f) =>
          f.placementId === op.placementId &&
          (op.deckIndex === undefined || f.deckIndex === op.deckIndex),
      );
      if (idx < 0) throw Error(`Furnishing ${op.placementId} not found`);
      furnishings = furnishings.filter((_, i) => i !== idx);
      break;
    }
  }

  // Re-validate full prefab invariants (size class, roof clearance, rooms, doors, mounts)
  // plus all persisted service pipes and room furnishings.
  const validatedDoc = assertPrefabDraftValid(doc, catalog);
  const validatedPipes = validateShipServicePipes(validatedDoc, servicePipes);
  const validatedFurnishings = validateShipDraftFurnishings(
    validatedDoc,
    furnishings,
    catalog,
  );

  // Additional guard: ensure no new door overlaps an existing fixture/furnishing approach.
  if (
    op.kind === "set_wall_opening" &&
    !op.remove &&
    validatedDoc.fixtures?.length
  ) {
    const interior = deriveInterior(validatedDoc, op.deckIndex, catalog);
    const zones = deckApproachZones(
      interior.doors,
      interior.station?.at ?? null,
      (x, y) =>
        interior.floors.some(
          (f) => f.cell[0] === Math.floor(x) && f.cell[1] === Math.floor(y),
        ),
    );
    for (const fx of validatedDoc.fixtures) {
      const [w, h] = fixtureSize(fx);
      const r: [number, number, number, number] = [
        fx.at[0],
        fx.at[1],
        fx.at[0] + w,
        fx.at[1] + h,
      ];
      for (const z of zones) {
        if (planRectsOverlap(z.rect, r))
          throw Error(`Wall opening ${op.id} conflicts with fixture ${fx.id}`);
      }
    }
  }

  return {
    document: validatedDoc,
    servicePipes: validatedPipes,
    furnishings: validatedFurnishings,
  };
}
