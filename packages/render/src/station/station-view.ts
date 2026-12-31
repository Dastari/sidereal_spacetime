/**
 * The inside of a hosted station. Rooms are built shortly before they come into
 * view, shown only while they are in view and released when they are far away;
 * the server decides separately which people and items are sent, with the same
 * rules.
 */
import { roomAvailable, visitorRooms } from "@sidereal/sim/station-blueprint";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/instancedMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { dotsPerMetre, showsNear } from "../screen-detail";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPoint } from "@sidereal/content/station-plan";
import {
  BEAM_HEIGHT_M,
  FLOOR_TOP_M,
  castGlass,
  withStanding,
  type BeamObject,
} from "@sidereal/sim/prefab-beam";
import {
  CLOSED_PASSAGES,
  hostedStation,
  readStationDeckId,
  type CompiledStation,
  type StationOpening,
  type StationPassages,
} from "@sidereal/sim/station-structure";
import {
  withBerthPassages,
  type BerthPassages,
} from "@sidereal/sim/station-berth-floor";
import { stationDoorstep } from "@sidereal/sim/station-doorstep";
import { shownStationRooms } from "@sidereal/sim/station-visibility";
import {
  castStationBeam,
  doorsNearPeople,
  stationBeamModel,
  stationDeckFrame,
} from "@sidereal/sim/station-walk";
import {
  createHitSurface,
  createWallQuery,
  type HitSurfaceQuery,
  type WallQuery,
} from "../hit-surface";
import { loadProgress } from "../load-progress";
import { setMeshRole } from "../mesh-roles";
import { staysSolid } from "../see-player";
import { createStationGeometry } from "./geometry";
import {
  castStationCursor,
  standingCursorBodies,
  stationCursorBodies,
  stationCursorGlass,
  type CursorGlass,
} from "./cursor";
import { createStationThings, type StationThingLook } from "./things";
import { stationWallIsLow, STATION_LEAF_KINDS } from "./layout";
import type { StationKitPaint } from "../station-kit/paints";
import { alarmGlowCards, createStationGlow } from "./glow-cards";
import { createStationMaterials, stationPaletteRow } from "./materials";
import { qualityOf } from "../quality-presets";
import { prepareRooms, stationIdle } from "../render-quality";
import { STATION_AHEAD_M, stationRoomsAhead } from "./near-rooms";
import { createStationFloorShade, type StationFloorShade } from "./floor-shade";
import { createRoomFade } from "./room-fade";
import {
  createStationPieces,
  STATION_CUT_M,
  STATION_OPENING_HEIGHT_M,
  type StationPieceSet,
} from "./pieces";
import type { Point3 } from "./geometry";
import {
  stationRoomSteps,
  showStationWalls,
  stationWallGlows,
  type StationRoomView,
} from "./room-mesh";
import { markStationRoomBuilding } from "./build-budget";
import { roomWorkerFor, type RoomPace } from "./room-worker-client";

const COVERED = 0x10000000;
/** Time in a frame for rooms out of view and for more detail, while a worker does
 * the number work: what is left is to lay pieces out and to hand over buffers. */
const TEND_MS = 1.2;
/** The same, at least, for a room that is in view and not there yet. */
const MISSING_MS = 6;
/** The same where all of it is done here: this share of what the frame before
 * took without it, so that slow frames do not make themselves slower. */
const TEND_ALONE = { share: 0.2, from: 3, to: 10 };
/** What the worker does first. */
const RANK = { missing: 0, detail: 1, ahead: 2, detailAhead: 3, spare: 4 };
/** Rooms out of view that wait for the worker at one time. */
const AHEAD_AT_ONCE = 3;
/** The same for the rooms of an overview, which come into view as they are built. */
const OVERVIEW_SLICE_MS = 12;
/** A room that is far away stays this much longer, seconds. */
const LINGER_S = 10;
/** The rooms ahead are looked up again after a walk this long, metres. */
const LOOK_AGAIN_M = 2;
/** While standing still, use spare time for the next few rooms already in
 * the retention area. A lift may lead to a whole deck at one distance. */
const IDLE = { afterS: 5, rooms: 8, sliceMs: 1.5 };
/** From this far behind everything, all walls that face the camera are in the way. */
const FAR_BEHIND_M = 10_000;
/** Somebody else this near a door may open it, metres. */
const OTHERS_M = 8;

/** The hosted station the player stands on, as the server names it. */
export interface StationInput {
  id: string;
  planId: string;
  planRevision: number;
  /** Whose colours it wears. */
  factionId?: string;
}
export interface StationPerson {
  deck: number;
  x: number;
  y: number;
}
export interface StationViewFrame {
  deck: number;
  player: StationPoint;
  /** Direction from the player to the camera over the ground, station frame. */
  toCamera: StationPoint;
  /** Everyone the player can see, the player too: doors open for them. */
  people: readonly StationPerson[];
  dt: number;
  /** For the first look, `dt` Infinity: stop building after this long and go on
   * at the next call, until `settled`. Without it all is built at once. */
  sliceMs?: number;
  /** The rooms to show, when somebody else knows better: on a stair, in a lift. */
  rooms?: ReadonlySet<string>;
  /** Nobody stands here: `rooms` appear one after the other, and every wall that
   * faces the camera is cut low. */
  overview?: boolean;
  /** Rooms come and go at once: a picture of another place fades on top. */
  sudden?: boolean;
  /** Defer glow-card rebuild until caller calls `flushGlow()` (avoids double
   * rebuild when `addGlow`/`setDark` also run on the same frame). */
  deferGlow?: boolean;
}
/** What signs, docking, ways and the shops hang their own parts on. */
export interface StationRooms {
  /** Station frame at the floor of the room; undefined while it is not built. A
   * room that was far away comes back with a new node, and what hung on the old
   * one is gone. */
  node(roomId: string): TransformNode | undefined;
  readonly visible: ReadonlySet<string>;
  /** Told at once and at each change of the rooms in view. */
  onVisible(listener: (rooms: ReadonlySet<string>) => void): () => void;
  /** Told when a wall drops or rises: hide what hangs on it. */
  onCut(
    listener: (roomId: string, normal: StationPoint, low: boolean) => void,
  ): () => void;
}

export function createStationView(
  scene: Scene,
  parent: TransformNode,
  input: StationInput,
  options: {
    pieces?: Partial<StationPieceSet>;
    /** All of them, also those that other parts of the station draw. */
    allPieces?: StationPieceSet;
    paintSets?: readonly StationKitPaint[];
    /** Live doors and links; until the ways lane brings them, people open doors. */
    passages?: (people: readonly StationPerson[]) => StationPassages;
    /** False while parts of a room are still on their way; asks for them. The
     * room is built and shown when they are there. */
    ready?: (station: CompiledStation, roomId: string) => boolean;
    /** Production lines on a deck, which stop shots; the same list while nothing changes. */
    standing?: (deck: number) => readonly BeamObject[] | undefined;
    /** Ships at the berths: open hatches, collars, hulls in the bays. The same object while nothing changes. */
    berths?: () => BerthPassages | undefined;
    /** How far a door is open, 0..1, when something else drives it. */
    doorOpen?: (id: string) => number | undefined;
    /** Kinds of door whose leaves are drawn elsewhere. */
    foreignLeaves?: ReadonlySet<StationOpening["kind"]>;
    onChange?: () => void;
    /** The player's choice for glow; lamps have a soft edge while it is on. */
    glow?: () => boolean;
  } = {},
) {
  const structure = hostedStation({ ...input, stationId: input.id });
  if (!structure)
    throw new Error(
      `Station plan ${input.planId}@${input.planRevision} cannot be drawn`,
    );
  const station = structure,
    { plan } = station;
  const pieces = createStationPieces(options.pieces),
    materials = createStationMaterials(
      scene,
      plan,
      options.paintSets,
      input.factionId,
    );
  const glow = createStationGlow(scene, parent, options.glow);
  /** Rooms that were tried, so one that cannot be drawn is not tried again. */
  const tried = new Set<string>();
  /** Only rooms not yet needed by a walk, the picture or a screen. */
  const spare = new Set<string>();
  const prepare = prepareRooms(
    new URLSearchParams(globalThis.location?.search),
  );
  /** The first look takes several frames; until then it is not complete. */
  let settled = true;
  const rooms = new Map<string, StationRoomView>(),
    shown = new Map<string, boolean[]>();
  /** Track `parent`'s world matrix so frozen static descendants refresh automatically
   * if a caller ever moves the station root. */
  const lastParentWorld = parent.computeWorldMatrix(false).clone();
  function syncFrozenParentWorld() {
    const current = parent.computeWorldMatrix(false);
    const a = current.m;
    const b = lastParentWorld.m;
    let moved = false;
    for (let i = 0; i < 16; i++) {
      if (a[i] !== b[i]) {
        moved = true;
        break;
      }
    }
    if (!moved) return;
    lastParentWorld.copyFrom(current);
    for (const mesh of parent.getChildMeshes(false)) {
      if (!mesh.isWorldMatrixFrozen) continue;
      mesh.unfreezeWorldMatrix();
      mesh.computeWorldMatrix(true);
      mesh.freezeWorldMatrix();
    }
  }
  /** Open rooms whose padded 3D bounds lie completely outside the current camera frustum. */
  const ROOM_CULL_PAD_XZ_M = 2.0;
  const ROOM_CULL_PAD_Y_M = 2.0;
  const CULLED_ROOM = Symbol("station-culled-room");
  type TaggedRoomNode = TransformNode & { [CULLED_ROOM]?: boolean };
  const culledRoomNodes: TaggedRoomNode[] = [];
  const roomCullCandidates = { data: [] as AbstractMesh[], length: 0 };
  const parentCullMemo = new Map<unknown, boolean>();
  let disposed = false;
  let candidatesInstalled = false;
  let previousCandidates: Scene["getActiveMeshCandidates"] | undefined;
  let hasClosedRooms = false;
  const filterRoomCandidates: Scene["getActiveMeshCandidates"] = function () {
    const upstream = previousCandidates!.call(scene);
    if (disposed) return upstream;
    // draw-mesh-candidates already omits disabled (closed-room) meshes; only
    // check closed rooms here when upstream is raw scene.meshes (e.g. tests).
    const checkClosed = hasClosedRooms && upstream.data === scene.meshes;
    if (culledRoomNodes.length === 0 && !checkClosed) return upstream;
    if (parentCullMemo.size > 0) parentCullMemo.clear();
    let outLen = 0;
    const src = upstream.data;
    const dst = roomCullCandidates.data;
    for (let i = 0; i < upstream.length; i++) {
      const mesh = src[i]!;
      const directParent = mesh.parent as TaggedRoomNode | null;
      let skipped = false;
      if (directParent && directParent !== parent) {
        const cached = parentCullMemo.get(directParent);
        if (cached !== undefined) {
          skipped = cached;
        } else {
          for (
            let p: TaggedRoomNode | null = directParent;
            p && p !== parent;
            p = p.parent as TaggedRoomNode | null
          ) {
            if (p[CULLED_ROOM] || (checkClosed && !p.isEnabled(false))) {
              skipped = true;
              break;
            }
          }
          parentCullMemo.set(directParent, skipped);
        }
      }
      if (
        skipped &&
        (mesh.alwaysSelectAsActiveMesh ||
          ((mesh as Mesh).instances?.length ?? 0) > 0)
      ) {
        skipped = false;
      }
      if (!skipped) dst[outLen++] = mesh;
    }
    roomCullCandidates.length = outLen;
    dst.length = outLen;
    return roomCullCandidates;
  };
  const refreshRoomFrustumCulling = () => {
    for (let i = 0; i < culledRoomNodes.length; i++)
      culledRoomNodes[i]![CULLED_ROOM] = false;
    culledRoomNodes.length = 0;
    hasClosedRooms = false;
    if (disposed || !parent.isEnabled() || rooms.size === 0) return;
    // Install lazily on first active-mesh evaluation so we wrap *after*
    // createDrawMeshCandidates and only scan drawable candidates.
    if (!candidatesInstalled) {
      candidatesInstalled = true;
      previousCandidates = scene.getActiveMeshCandidates;
      scene.getActiveMeshCandidates = filterRoomCandidates;
    }
    syncFrozenParentWorld();
    const skipClip = scene.skipFrustumClipping;
    const planes = scene.frustumPlanes;
    const canFrustumCull = !skipClip && !!planes && planes.length >= 6;
    const parentWorld = parent.computeWorldMatrix(false);
    const isIdentity = parentWorld.isIdentity();
    const pm = parentWorld.m;
    for (const [id, view] of rooms) {
      if (!view.node.isEnabled(false)) {
        hasClosedRooms = true;
        continue;
      }
      if (!canFrustumCull || !visible.has(id)) continue;
      const box = roomBoxes.get(id);
      if (!box) continue;
      let minX = box[0] - ROOM_CULL_PAD_XZ_M;
      let maxX = box[2] + ROOM_CULL_PAD_XZ_M;
      let minY = box[4] - 1.0;
      let maxY = box[5] + ROOM_CULL_PAD_Y_M;
      let minZ = -box[3] - ROOM_CULL_PAD_XZ_M;
      let maxZ = -box[1] + ROOM_CULL_PAD_XZ_M;
      if (!isIdentity) {
        let wMinX = Infinity,
          wMaxX = -Infinity,
          wMinY = Infinity,
          wMaxY = -Infinity,
          wMinZ = Infinity,
          wMaxZ = -Infinity;
        for (let xi = 0; xi < 2; xi++) {
          const x = xi === 0 ? minX : maxX;
          for (let yi = 0; yi < 2; yi++) {
            const y = yi === 0 ? minY : maxY;
            for (let zi = 0; zi < 2; zi++) {
              const z = zi === 0 ? minZ : maxZ;
              const wx = x * pm[0]! + y * pm[4]! + z * pm[8]! + pm[12]!;
              const wy = x * pm[1]! + y * pm[5]! + z * pm[9]! + pm[13]!;
              const wz = x * pm[2]! + y * pm[6]! + z * pm[10]! + pm[14]!;
              if (wx < wMinX) wMinX = wx;
              if (wx > wMaxX) wMaxX = wx;
              if (wy < wMinY) wMinY = wy;
              if (wy > wMaxY) wMaxY = wy;
              if (wz < wMinZ) wMinZ = wz;
              if (wz > wMaxZ) wMaxZ = wz;
            }
          }
        }
        minX = wMinX;
        maxX = wMaxX;
        minY = wMinY;
        maxY = wMaxY;
        minZ = wMinZ;
        maxZ = wMaxZ;
      }
      let outside = false;
      for (let i = 0; i < 6; i++) {
        const p = planes![i]!;
        const nx = p.normal.x;
        const ny = p.normal.y;
        const nz = p.normal.z;
        const px = nx >= 0 ? maxX : minX;
        const py = ny >= 0 ? maxY : minY;
        const pz = nz >= 0 ? maxZ : minZ;
        if (nx * px + ny * py + nz * pz + p.d < 0) {
          outside = true;
          break;
        }
      }
      if (outside) {
        const roomNode = view.node as TaggedRoomNode;
        roomNode[CULLED_ROOM] = true;
        culledRoomNodes.push(roomNode);
      }
    }
  };
  const roomCullObserver = scene.onBeforeActiveMeshesEvaluationObservable.add(
    refreshRoomFrustumCulling,
  );
  /** Those in view, and `visible` with those that are still going. */
  let inView: ReadonlySet<string> = new Set(),
    visible: ReadonlySet<string> = new Set();
  const fade = createRoomFade(scene, parent, station);
  const seen = new Set<(ids: ReadonlySet<string>) => void>(),
    cut = new Set<
      (roomId: string, normal: StationPoint, low: boolean) => void
    >();
  const passagesOf = (people: readonly StationPerson[]): StationPassages =>
    withBerthPassages(
      options.passages?.(people) ?? { doors: doorsNearPeople(station, people) },
      options.berths?.(),
    );

  // ---- door leaves: one source mesh for each size, an instance for each leaf
  interface Door {
    opening: StationOpening;
    elevation: number;
    open: number;
    leaves: InstancedMesh[];
    drawn: string;
  }
  const doors = new Map<string, Door>(),
    sources = new Map<string, Mesh>();
  for (const deck of station.decks.values())
    for (const opening of deck.openings)
      if (
        STATION_LEAF_KINDS.has(opening.kind) &&
        !options.foreignLeaves?.has(opening.kind)
      )
        doors.set(opening.id, {
          opening,
          elevation: deck.elevationM,
          open: 0,
          leaves: [],
          drawn: "",
        });
  function leavesOf(door: Door) {
    if (door.leaves.length) return door.leaves;
    const { a, b, kind, id } = door.opening,
      width = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2,
      key = `${kind}:${width.toFixed(2)}`;
    let source = sources.get(key);
    if (!source) {
      const geometry = createStationGeometry(stationPaletteRow(plan, ""));
      pieces.doorLeaf(geometry, {
        width,
        height: STATION_OPENING_HEIGHT_M[kind],
        kind: kind as "sliding",
      });
      geometry.light([], 0.7);
      source = geometry.build(`station-door:${key}`, scene)!;
      source.parent = parent;
      source.material = materials.solid;
      source.layerMask |= COVERED;
      setMeshRole(source, "wall");
      staysSolid(source);
      source.isVisible = false;
      sources.set(key, source);
    }
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      const leaf = source.createInstance(`station-door:${id}`);
      leaf.parent = parent;
      leaf.isPickable = false;
      leaf.layerMask |= COVERED;
      setMeshRole(leaf, "wall");
      leaf.position.set(from[0], door.elevation, -from[1]);
      leaf.rotation.y = Math.atan2(to[1] - from[1], to[0] - from[0]);
      door.leaves.push(leaf);
    }
    return door.leaves;
  }

  const roomBoxes = new Map<
    string,
    readonly [
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      z0: number,
      z1: number,
    ]
  >();
  for (const [id, r] of station.rooms) {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const [px, py] of r.polygon) {
      if (px < x0) x0 = px;
      if (py < y0) y0 = py;
      if (px > x1) x1 = px;
      if (py > y1) y1 = py;
    }
    const z0 = station.decks.get(r.deck)?.elevationM ?? 0;
    const storeys = r.storeys ?? 1;
    const heightM = Math.max(plan.clearHeightM, storeys * plan.deckPitchM);
    roomBoxes.set(id, [x0, y0, x1, y1, z0, z0 + heightM]);
  }
  const roomWorldVP = new Matrix();
  /** Screen-space thresholds for keeping full-detail room walls (`lod0`).
   * Rooms in plain sight are near once the player zooms in, like the furniture in
   * them (screen-detail.ts); from the usual height, off-screen and in tiny edge
   * slivers they use the far wall LOD, with hysteresis to prevent popping. */
  const SCREEN_NEAR_AREA = 0.015;
  const FALLBACK_NEAR_M = 24;
  const eye = new Vector3(),
    toStation = new Matrix();
  /** Metres from the camera to the nearest place of a room. */
  const awayFrom = (
    box: NonNullable<ReturnType<(typeof roomBoxes)["get"]>>,
  ) => {
    parent.computeWorldMatrix(false).invertToRef(toStation);
    Vector3.TransformCoordinatesToRef(
      scene.activeCamera!.globalPosition,
      toStation,
      eye,
    );
    const [x0, y0, x1, y1, z0, z1] = box;
    return Math.hypot(
      Math.max(x0 - eye.x, 0, eye.x - x1),
      Math.max(y0 + eye.z, 0, -eye.z - y1),
      Math.max(z0 - eye.y, 0, eye.y - z1),
    );
  };
  /** Whether a room will be near once the player comes to its door, the camera
   * as far off as now. Then it is built like that at once and not twice. */
  const structureWillBeNear = (id: string, [x, y]: StationPoint) => {
    const box = roomBoxes.get(id);
    if (!box || !scene.activeCamera) return false;
    const [x0, y0, x1, y1, z0, z1] = box,
      dx = Math.max(x0 - x, Math.min(0, x1 - x)),
      dy = Math.max(y0 - y, Math.min(0, y1 - y)),
      moved = [x0 - dx, y0 - dy, x1 - dx, y1 - dy, z0, z1] as typeof box;
    return showsNear(dotsPerMetre(scene, awayFrom(moved)));
  };
  /** Vertical metres from the camera to the room's floor..ceiling span. */
  const verticalAwayFrom = (
    box: NonNullable<ReturnType<(typeof roomBoxes)["get"]>>,
  ) => {
    parent.computeWorldMatrix(false).invertToRef(toStation);
    Vector3.TransformCoordinatesToRef(
      scene.activeCamera!.globalPosition,
      toStation,
      eye,
    );
    return Math.max(box[4] - eye.y, 0, eye.y - box[5]);
  };
  const structureIsNear = (
    id: string,
    at: StationPoint,
    ownRoom: string | undefined,
    was = false,
  ) => {
    const box = roomBoxes.get(id),
      camera = scene.activeCamera;
    if (was) {
      // Keep already-built near geometry while the camera remains at walking
      // altitude; frustum culling skips off-screen rooms and release() frees
      // them when left behind, avoiding wasted near -> far rebuilds mid-sprint.
      if (
        box &&
        camera &&
        !showsNear(dotsPerMetre(scene, verticalAwayFrom(box)), true)
      )
        return false;
      return true;
    }
    if (box && camera && !showsNear(dotsPerMetre(scene, awayFrom(box)), false))
      return false;
    if (id === ownRoom) return true;
    if (!box) return true;
    if (!camera) {
      const dist = Math.hypot(
        Math.max(box[0] - at[0], 0, at[0] - box[2]),
        Math.max(box[1] - at[1], 0, at[1] - box[3]),
      );
      return dist < FALLBACK_NEAR_M;
    }
    parent
      .computeWorldMatrix(false)
      .multiplyToRef(camera.getTransformationMatrix(), roomWorldVP);
    const m = roomWorldVP.m;
    const xs = [box[0], box[2]] as const;
    const ys = [box[4], box[5]] as const;
    const zs = [-box[3], -box[1]] as const;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const x of xs)
      for (const y of ys)
        for (const z of zs) {
          const w = x * m[3]! + y * m[7]! + z * m[11]! + m[15]!;
          if (w <= 0.1) return true;
          const nx = (x * m[0]! + y * m[4]! + z * m[8]! + m[12]!) / w;
          const ny = (x * m[1]! + y * m[5]! + z * m[9]! + m[13]!) / w;
          if (nx < minX) minX = nx;
          if (nx > maxX) maxX = nx;
          if (ny < minY) minY = ny;
          if (ny > maxY) maxY = ny;
        }
    const visW = Math.max(0, Math.min(1, maxX) - Math.max(-1, minX)) / 2;
    const visH = Math.max(0, Math.min(1, maxY) - Math.max(-1, minY)) / 2;
    const visArea = visW * visH;
    return visArea >= SCREEN_NEAR_AREA;
  };
  let lastBuildFocus:
    { player: StationPoint; own: string | undefined } | undefined;
  const worker = roomWorkerFor(scene);
  /** Rooms that are being built, a little in each frame. */
  const builds = new Map<
    string,
    {
      steps: ReturnType<typeof stationRoomSteps>;
      pace: RoomPace;
      node?: TransformNode;
    }
  >();
  let roomWorkFrame = -1;
  /** What rooms took of the frame before. */
  let roomWorkMs = 0;
  /** Whether room work goes on after this: not while it waits, or after `until`. */
  const goesOn = ({ waits, helps }: RoomPace, until: number) =>
    (!waits || helps) && performance.now() < until;
  function markWork({ waits, helps }: RoomPace) {
    roomWorkFrame = scene.getFrameId();
    // What only waits leaves its time to others.
    if (!waits || helps) markStationRoomBuilding(scene);
  }
  /** Goes on with a room until it stands, waits for the worker or the time is up.
   * Without an end it does not wait. */
  function buildUntil(
    id: string,
    until: number,
    rank: number,
    lenses?: readonly Point3[],
    /** Works on it as well while it waits for the worker. */
    helps = false,
  ): "done" | "waits" | "late" {
    let build = builds.get(id);
    if (!build) {
      if (lenses) remote.set(id, lenses);
      const farStructure =
          !!lastBuildFocus &&
          !structureIsNear(id, lastBuildFocus.player, lastBuildFocus.own) &&
          !(
            rank === RANK.ahead &&
            structureWillBeNear(id, lastBuildFocus.player)
          ),
        pace: RoomPace = { worker, rank };
      build = {
        pace,
        steps: stationRoomSteps(
          scene,
          parent,
          station,
          id,
          pieces,
          materials,
          false,
          !!lenses || farStructure,
          lenses,
          pace,
        ),
      };
      builds.set(id, build);
    }
    const { steps, pace } = build;
    pace.now = until === Infinity;
    pace.helps = helps;
    do {
      const { done, value } = steps.next();
      if (!done) {
        if (!build.node) (build.node = value).setEnabled(false);
        continue;
      }
      builds.delete(id);
      tried.add(id);
      if (value) {
        rooms.set(id, value);
        shown.set(id, []);
      }
      markWork(pace);
      return "done";
    } while (goesOn(pace, until));
    markWork(pace);
    return pace.waits && !helps ? "waits" : "late";
  }
  function giveUp(id: string) {
    const build = builds.get(id);
    build?.steps.return(undefined);
    build?.node?.dispose();
    builds.delete(id);
  }
  /** Rooms that get more or less detail, a little in each frame. */
  const details = new Map<
    string,
    { steps: Generator<void, void>; pace: RoomPace }
  >();
  /** Goes on with it until it is there, waits or the time is up, at least one
   * step. True when the picture of the room changed. */
  function detailUntil(
    id: string,
    view: StationRoomView,
    near: boolean,
    player: StationPoint,
    own: boolean,
    until: number,
    rank: number,
  ) {
    let work = details.get(id);
    if (!work) {
      const pace: RoomPace = { worker, rank },
        steps = view.detail(near, player, own, pace);
      if (!steps) return false;
      details.set(id, (work = { steps, pace }));
    }
    const { steps, pace } = work;
    pace.rank = rank;
    pace.now = until === Infinity;
    let done: boolean | undefined;
    do done = steps.next().done;
    while (!done && goesOn(pace, until));
    markWork(pace);
    if (done) details.delete(id);
    return !!done;
  }
  const canBuild = (id: string) =>
    tried.has(id) ||
    (roomAvailable(station.plan, id) && (options.ready?.(station, id) ?? true));
  const facade: StationRooms = {
    node: (id) => rooms.get(id)?.node,
    get visible() {
      return visible;
    },
    onVisible(listener) {
      seen.add(listener);
      listener(visible);
      return () => seen.delete(listener);
    },
    onCut(listener) {
      cut.add(listener);
      for (const [id, state] of shown)
        rooms.get(id)?.sides.forEach(({ side }, i) => {
          if (state[i] !== undefined) listener(id, side.normal, state[i]);
        });
      return () => cut.delete(listener);
    },
  };
  let passages: StationPassages = { doors: new Set() },
    lowFrom: Pick<StationViewFrame, "player" | "toCamera"> | undefined;
  let beams: { key: string; model: ReturnType<typeof stationBeamModel> } = {
    key: "",
    model: undefined,
  };
  /** What stops a shot on a deck: the building and what people have set up in it. */
  const beamModel = (deckNumber: number, passages: StationPassages) => {
    const model = stationBeamModel(station, deckNumber, passages);
    return model && withStanding(model, () => options.standing?.(deckNumber));
  };
  /** What the cursor can point at, and where the player and the camera were. */
  let pointed:
    | {
        key: string;
        rooms: ReadonlySet<string>;
        things?: readonly BeamObject[];
        bodies: ReturnType<typeof stationCursorBodies>;
        glass: CursorGlass;
      }
    | undefined;
  let looked:
    Pick<StationViewFrame, "player" | "toCamera" | "deck"> | undefined;
  const things = createStationThings(station, options.allPieces ?? pieces);
  const pointedAt = (deckNumber: number) => {
    const key = `${deckNumber}:${doorKey()}`;
    const things = options.standing?.(deckNumber);
    if (
      pointed?.key !== key ||
      pointed.rooms !== visible ||
      pointed.things !== things
    )
      pointed = {
        key,
        rooms: visible,
        things,
        bodies: [
          ...stationCursorBodies(station, deckNumber, passages, visible),
          ...standingCursorBodies(things, FLOOR_TOP_M),
        ],
        glass: stationCursorGlass(station, deckNumber, visible),
      };
    return pointed;
  };
  /** A ray of the render world in the frame of a deck. */
  function rayOnDeck(
    shipRoot: TransformNode,
    elevation: number,
    origin: Vector3,
    direction: Vector3,
  ) {
    shipRoot.computeWorldMatrix(true).invertToRef(inverse);
    Vector3.TransformCoordinatesToRef(origin, inverse, from);
    Vector3.TransformNormalToRef(direction, inverse, along);
    return {
      from: [from.x, -from.z, from.y - elevation],
      along: [along.x, -along.z, along.y],
    } as const;
  }
  /** Faces for hits, per deck, with every door shut: a shot that passed an open
   * door does not end in it, and one that ended in it was stopped by it. */
  const surfaces = new Map<number, HitSurfaceQuery | undefined>();
  const walls = new Map<number, WallQuery>();
  const surfaceOf = (deckNumber: number) => {
    if (surfaces.has(deckNumber)) return surfaces.get(deckNumber);
    const deck = station.decks.get(deckNumber),
      model = beamModel(deckNumber, CLOSED_PASSAGES);
    const kinds = new Map(deck?.blockers.map(({ id, kind }) => [id, kind])),
      glass = new Set(deck?.walls.filter((w) => w.glass).map(({ id }) => id)),
      openings = new Map(deck?.openings.map(({ id, kind }) => [id, kind]));
    const query =
      model &&
      createHitSurface(
        model,
        (id) => kinds.get(id),
        (id) => {
          const opening = openings.get(id);
          if (opening === "window" || opening === "glass" || glass.has(id))
            return "glass";
          return opening && "door";
        },
      );
    surfaces.set(deckNumber, query);
    if (model) walls.set(deckNumber, createWallQuery(model));
    return query;
  };
  const doorKey = () => [...passages.doors].sort().join();
  const thingLook = (floorM = 0): StationThingLook | undefined =>
    looked && {
      floorM,
      rooms: visible,
      player: looked.player,
      toCamera: looked.toCamera,
      open: passages.doors,
    };
  let walk: {
    key: string;
    extra?: StationPassages["extra"];
    frame: ReturnType<typeof stationDeckFrame>;
  } = { key: "", frame: undefined };
  const inverse = new Matrix(),
    from = Vector3.Zero(),
    along = Vector3.Zero();

  let more: readonly Float32Array[] = [],
    dark: ReadonlySet<string> = new Set(),
    alarmed: ReadonlySet<string> = new Set(),
    glowDirty = false,
    glowDeferred = false;
  /** Cards for every lamp in view, in the one mesh that draws them. */
  const lightNow = () => {
    glowDirty = false;
    glow.set([
      ...[...visible].flatMap((id) => {
        const view = rooms.get(id);
        if (!view || dark.has(id)) return [];
        const low = shown.get(id)!,
          cards = [
            view.glow,
            ...view.furniture.glows(),
            ...stationWallGlows(view, (i) => low[i]),
          ];
        return alarmed.has(id) ? cards.map(alarmGlowCards) : cards;
      }),
      ...more,
    ]);
  };
  const light = () => {
    if (glowDeferred) {
      glowDirty = true;
      return;
    }
    lightNow();
  };

  /** The shade on the floors of all rooms in view, in one mesh. */
  let shade: Mesh | undefined,
    shaded: readonly StationFloorShade[] = [];
  function layShade(name: string, rooms: readonly StationFloorShade[]) {
    const mesh = createStationFloorShade(scene, name, materials.shade, rooms);
    if (mesh) setMeshRole(mesh, "effect").layerMask |= COVERED;
    return mesh;
  }
  function shadeFloors() {
    const now = [...visible].flatMap((id) => rooms.get(id)?.shade ?? []);
    if (now.length === shaded.length && now.every((s, i) => s === shaded[i]))
      return;
    shaded = now;
    shade?.dispose();
    shade = layShade("station-floor-shade", now);
    if (shade) {
      shade.parent = parent;
      shade.computeWorldMatrix(true);
      shade.freezeWorldMatrix();
    }
  }
  /** The shade of one room alone, for the picture of a camera. */
  const lensShades = new WeakMap<StationRoomView, Mesh | undefined>();
  function lensShade(view: StationRoomView) {
    if (view.shade && !lensShades.has(view)) {
      const mesh = layShade(`station:${view.id}:shade`, [
        { ...view.shade, upM: 0 },
      ]);
      if (mesh) {
        mesh.parent = view.node;
        mesh.isVisible = false;
        scene.removeMesh(mesh);
      }
      lensShades.set(view, mesh);
    }
    return lensShades.get(view);
  }

  /** Rooms that can soon be in view, with the walk until then in metres. */
  let ahead: ReadonlyMap<string, number> = new Map(),
    aheadOf = "",
    looking: ReturnType<typeof stationRoomsAhead> | undefined;
  /** When a room was last in view or not far, in seconds of this clock. */
  const wanted = new Map<string, number>();
  let clock = 0;
  // A room already in walking distance serves all lenses. Only a remote room
  // can omit cut walls and faces that point away from every requested lens.
  type Lenses = ReadonlyMap<string, readonly Point3[]>;
  let onScreens: Lenses = new Map();
  const remote = new Map<string, readonly Point3[]>();
  /** Rooms whose batches hold the whole walls. */
  const whole = new WeakSet<StationRoomView>();
  /** All walls of a room at full height, as a camera on its wall sees them. */
  function makeWhole(id: string, view: StationRoomView) {
    const state = shown.get(id)!;
    let changed = !whole.has(view);
    view.sides.forEach(({ side }, i) => {
      if (!state[i]) return;
      state[i] = false;
      changed = true;
      for (const listener of cut) listener(id, side.normal, false);
    });
    if (!changed) return;
    showStationWalls(view, (i) => state[i]);
    whole.add(view);
    view.syncBatches();
  }
  function release(id: string) {
    giveUp(id);
    remote.delete(id);
    details.get(id)?.steps.return();
    details.delete(id);
    rooms.get(id)?.node.dispose();
    rooms.delete(id);
    shown.delete(id);
    tried.delete(id);
    wanted.delete(id);
    spare.delete(id);
  }
  /** Rooms behind doors that open for anybody in view, the player too. */
  const besidePeople = ({ deck, people }: StationViewFrame) =>
    station.decks
      .get(deck)!
      .openings.filter(
        ({ passable, rooms, a, b }) =>
          passable &&
          rooms.some((id) => visible.has(id)) &&
          people.some(
            (person) =>
              person.deck === deck &&
              Math.hypot(
                person.x - (a[0] + b[0]) / 2,
                person.y - (a[1] + b[1]) / 2,
              ) < OTHERS_M,
          ),
      )
      .flatMap(({ rooms }) => rooms.filter((id) => id));
  /** Where the eyes are for the choice of rooms: in the tube to a docked ship
   * that is just inside its hatch. */
  const doorstepOf = ({ deck, player }: StationViewFrame) =>
    station.roomAt(deck, ...player)
      ? player
      : (stationDoorstep(station, deck, player) ?? player);
  /** Out of view: builds the rooms that come near, bit by bit, and releases the
   * far ones, one in a frame. */
  const tendMs = (dt: number) =>
    worker?.ready
      ? TEND_MS
      : Math.min(
          TEND_ALONE.to,
          Math.max(
            TEND_ALONE.from,
            (dt * 1000 - roomWorkMs) * TEND_ALONE.share,
          ),
        );
  let stillS = 0;
  const cameraAt = new Vector3();
  let cameraFov: number | undefined;
  // Boarding can park this deck without disposing it. Return the extra
  // buffers at the hatch, keeping the normal rooms ready for the way back.
  const parking = parent.onEnabledStateChangedObservable.add((enabled) => {
    stillS = 0;
    if (!enabled) for (const id of spare) release(id);
  });
  function tend(frame: StationViewFrame, ms: number, idle: boolean) {
    clock += frame.dt;
    if (ms <= 0) return;
    const { deck } = frame,
      player = doorstepOf(frame),
      until = performance.now() + ms;
    const key = `${deck}:${player.map((v) => Math.round(v / LOOK_AGAIN_M)).join()}`;
    if (key !== aheadOf && !looking) {
      aheadOf = key;
      looking = stationRoomsAhead(station, deck, player, visible);
    }
    while (looking) {
      const { done, value } = looking.next();
      if (done) {
        ahead = value;
        looking = undefined;
      }
      if (performance.now() > until) return;
    }
    const beside = besidePeople(frame);
    const walking = new Set([
      ...beside,
      ...[...ahead]
        .filter(([, walk]) => walk < STATION_AHEAD_M)
        .map(([id]) => id),
    ]);
    for (const id of walking) if (remote.has(id)) release(id);
    for (const id of spare) {
      if (walking.has(id) || onScreens.has(id)) spare.delete(id);
      else if (!ahead.has(id) || qualityOf(scene).preset === "low") {
        release(id);
        break;
      }
    }
    for (const id of [...visible, ...ahead.keys(), ...beside])
      if (!remote.has(id)) wanted.set(id, clock);
    // What was begun first, and while that waits for the worker the next ones. What
    // was begun where the player no longer is, as after a lift or a teleporter, comes
    // last, or is given up when it is far away.
    const begun = [...builds.keys()].filter((id) => !spare.has(id)),
      needed = new Set([...inView, ...walking, ...onScreens.keys()]);
    for (const id of begun) if (!needed.has(id) && !ahead.has(id)) release(id);
    let waiting = 0;
    for (const id of new Set([
      ...begun.filter((id) => needed.has(id)),
      ...walking,
      ...onScreens.keys(),
      ...begun.filter((id) => builds.has(id)),
    ])) {
      if (!builds.has(id)) {
        if (tried.has(id) || !canBuild(id)) continue;
        if (waiting >= AHEAD_AT_ONCE) break;
      }
      const lenses = walking.has(id) ? undefined : onScreens.get(id);
      if (!lenses) wanted.set(id, clock);
      const state = buildUntil(id, until, RANK.ahead, lenses);
      if (state === "done") rooms.get(id)?.node.setEnabled(false);
      if (state === "waits") waiting++;
      if (state === "late" || performance.now() > until) return;
    }
    // What the room next door will show at once is there when its door opens.
    const near = lastBuildFocus?.player;
    for (const id of near ? walking : []) {
      const view = rooms.get(id);
      if (!view || visible.has(id)) continue;
      const wanted =
        view.structureNear || structureIsNear(id, near!, undefined);
      if (
        detailUntil(id, view, wanted, near!, false, until, RANK.detailAhead)
      ) {
        view.furniture.update(near!, false);
        view.syncBatches();
      }
      if (performance.now() > until) return;
    }
    for (const id of rooms.keys())
      if (!onScreens.has(id) && clock - (wanted.get(id) ?? 0) > LINGER_S)
        return release(id);
    // Never delay a visible room, a neighbour or a camera. Keep a partly
    // built room paused during motion unless the ordinary queue needs it.
    if (
      !idle ||
      key !== aheadOf ||
      (spare.size >= IDLE.rooms && ![...spare].some((id) => builds.has(id)))
    )
      return;
    const now = performance.now();
    if (now >= until) return;
    let count = 0;
    for (const [id, walk] of ahead) {
      if (walk < STATION_AHEAD_M) continue;
      if (++count > IDLE.rooms) break;
      if (tried.has(id) || !canBuild(id)) continue;
      spare.add(id);
      const end = Math.min(until, now + IDLE.sliceMs);
      if (buildUntil(id, end, RANK.spare) === "done")
        rooms.get(id)?.node.setEnabled(false);
      break;
    }
  }
  return {
    input,
    station,
    /** False while the first look at the station is still being built, or a room in
     * view waits for its parts. */
    settled: () => settled,
    buildingRooms: () => !settled || roomWorkFrame === scene.getFrameId(),
    rooms: facade,
    /** What is open now, as of the last frame. */
    get open() {
      return passages.doors;
    },
    materials,
    /** Collision for walking and prediction: the frame the server uses. Its
     * identity is kept while nothing changed. */
    walkFrame(deckId: string | undefined, people: readonly StationPerson[]) {
      const deck = deckId && readStationDeckId(deckId);
      if (!deck || deck.stationId !== input.id) return undefined;
      passages = passagesOf(people);
      const key = `${deck.deck}:${doorKey()}`;
      if (passages.extra !== walk.extra || walk.key !== key)
        walk = {
          key,
          extra: passages.extra,
          frame: stationDeckFrame(station, input.id, deck.deck, passages),
        };
      return walk.frame;
    },
    /** Where a beam drawn on this client stops. Render-world in and out. */
    beamClip(
      shipRoot: TransformNode,
      deckNumber: number,
      origin: Vector3,
      direction: Vector3,
      range: number,
      brokenGlass?: ReadonlySet<string>,
    ) {
      const elevation = station.decks.get(deckNumber)?.elevationM;
      if (elevation === undefined) return undefined;
      const key = `${deckNumber}:${doorKey()}`;
      if (beams.key !== key)
        beams = { key, model: beamModel(deckNumber, passages) };
      if (!beams.model) return undefined;
      shipRoot.computeWorldMatrix(true).invertToRef(inverse);
      Vector3.TransformCoordinatesToRef(origin, inverse, from);
      Vector3.TransformNormalToRef(direction, inverse, along);
      along.normalize();
      const flat = Math.hypot(along.x, along.z);
      if (flat < 1e-6) return undefined;
      const hit = castStationBeam(
        beams.model,
        [from.x, -from.z],
        Math.atan2(along.x, -along.z),
        range * flat,
        from.y - BEAM_HEIGHT_M,
        elevation,
        along.y / flat,
        undefined,
        brokenGlass ? { brokenGlass } : undefined,
      );
      return hit.kind === "none" ? undefined : hit.distanceM / flat;
    },
    /** Distance along the cursor's ray to the first wall, door or piece of
     * furniture that is drawn on a deck. Render-world in and out. */
    cursor(
      shipRoot: TransformNode,
      deckNumber: number,
      origin: Vector3,
      direction: Vector3,
      broken?: ReadonlySet<string>,
    ) {
      const elevation = station.decks.get(deckNumber)?.elevationM;
      if (elevation === undefined || !looked) return undefined;
      const { bodies, glass } = pointedAt(deckNumber),
        { from, along } = rayOnDeck(shipRoot, elevation, origin, direction),
        body = castStationCursor(
          bodies,
          from,
          along,
          looked.player,
          looked.toCamera,
        ),
        pane = castGlass(glass.solid, from, along, broken);
      return pane === undefined || pane >= (body ?? Infinity) ? body : pane;
    },
    /** The same to glass that the player looks through, for where nothing else is hit. */
    cursorClear(
      shipRoot: TransformNode,
      deckNumber: number,
      origin: Vector3,
      direction: Vector3,
      broken?: ReadonlySet<string>,
    ) {
      const elevation = station.decks.get(deckNumber)?.elevationM;
      if (elevation === undefined || !looked) return undefined;
      const { from, along } = rayOnDeck(shipRoot, elevation, origin, direction);
      return castGlass(pointedAt(deckNumber).glass.clear, from, along, broken);
    },
    /** For a look at what stands under the cursor: the ray in the frame of the
     * deck, and two questions about it. `direction` of length one. */
    thingAt(
      shipRoot: TransformNode,
      deckNumber: number,
      origin: Vector3,
      direction: Vector3,
    ) {
      const elevation = station.decks.get(deckNumber)?.elevationM,
        look = thingLook(elevation);
      if (elevation === undefined || !look) return undefined;
      const { from, along } = rayOnDeck(shipRoot, elevation, origin, direction);
      return {
        elevationM: elevation,
        from,
        along,
        /** Whether it comes by something near that `asked` says yes to. */
        passes: (nearM: number, asked: (id: string) => boolean) =>
          things.passes(from, along, look, nearM, asked),
        /** `seen`: the way to the first solid surface in the picture. */
        pick: (seen: number) => things.pick(from, along, look, seen),
      };
    },
    /** A thing that can be seen now, how it looks and where it stands. */
    thing(id: string) {
      const thing = things.find(id),
        look = thingLook(),
        shape = thing && look && things.shown(thing, look);
      if (!shape) return undefined;
      const { deck } = station.rooms.get(thing.rooms[0]!)!;
      return {
        thing,
        shape,
        elevationM: station.decks.get(deck)!.elevationM,
      };
    },
    /** Whether a wall on this line is cut down for the camera at this moment. */
    wallIsLow: (at: StationPoint, normal: StationPoint) =>
      !!lowFrom &&
      stationWallIsLow({ at, normal }, lowFrom.player, lowFrom.toCamera),
    /** A few milliseconds of the first look at new rooms; true when done. */
    thingsReady: (budgetMs: number) => things.prepare(visible, budgetMs),
    thingStats: things.stats,
    /** Level distance to the next wall or door on a deck, for loose pieces. */
    wall(deckNumber: number, ...way: Parameters<WallQuery>) {
      surfaceOf(deckNumber);
      return walls.get(deckNumber)?.(...way);
    },
    /** Face and material an accepted shot stopped at on a deck. */
    surface(deckNumber: number, ...hit: Parameters<HitSurfaceQuery>) {
      return surfaceOf(deckNumber)?.(...hit);
    },
    update(frame: StationViewFrame) {
      syncFrozenParentWorld();
      let changed = false;
      const camera = scene.activeCamera;
      const still =
        prepare &&
        qualityOf(scene).preset !== "low" &&
        !frame.sudden &&
        !frame.overview &&
        frame.dt !== Infinity &&
        looked?.deck === frame.deck &&
        looked.player[0] === frame.player[0] &&
        looked.player[1] === frame.player[1] &&
        looked.toCamera[0] === frame.toCamera[0] &&
        looked.toCamera[1] === frame.toCamera[1] &&
        cameraFov === camera?.fov &&
        (!camera || cameraAt.equals(camera.position));
      if (camera) cameraAt.copyFrom(camera.position);
      cameraFov = camera?.fov;
      looked = frame;
      passages = passagesOf(frame.people);
      const see = new Set(passages.doors);
      for (const [id, door] of doors) {
        const given = options.doorOpen?.(id),
          goal = given ?? (passages.doors.has(id) ? 1 : 0);
        if (given !== undefined) door.open = given;
        else if (door.open !== goal)
          door.open =
            goal > door.open
              ? Math.min(goal, door.open + frame.dt * 4)
              : Math.max(goal, door.open - frame.dt * 2.5);
        if (door.open > 0.02) see.add(id);
        else if (given !== undefined) see.delete(id);
      }
      const first = frame.dt === Infinity,
        begun = performance.now(),
        share = first ? Infinity : tendMs(frame.dt),
        until =
          begun +
          (first
            ? (frame.sliceMs ?? Infinity)
            : frame.overview
              ? OVERVIEW_SLICE_MS
              : Math.max(share, MISSING_MS)),
        cutFrom: StationPoint = frame.overview
          ? [
              frame.player[0] - frame.toCamera[0] * FAR_BEHIND_M,
              frame.player[1] - frame.toCamera[1] * FAR_BEHIND_M,
            ]
          : frame.player;
      lowFrom = { player: cutFrom, toCamera: frame.toCamera };
      const eyes = doorstepOf(frame);
      inView = frame.rooms?.size
        ? frame.rooms
        : shownStationRooms(station, frame.deck, ...eyes, see, inView);
      // A camera-only room can never be shown to a player, even on a sudden move.
      for (const id of inView) {
        spare.delete(id);
        if (remote.has(id)) release(id);
      }
      let next = inView;
      const own = station.roomAt(frame.deck, ...eyes)?.id;
      lastBuildFocus = { player: frame.player, own };
      // All are asked, so that everything they need comes in together.
      const late = new Set([...inView].filter((id) => !canBuild(id)));
      settled = !late.size;
      if (late.size) next = new Set([...inView].filter((id) => !late.has(id)));
      // The room of the player first, then the one that was begun, the others as
      // time allows. Who stands in a room sees its floor at once, but for one that the
      // server delivers only now: that may take several pictures.
      const delivered = !first && !!visitorRooms(station.plan);
      const missing = [...inView]
        .filter((id) => !tried.has(id) && !late.has(id))
        .sort(
          (a, b) =>
            Number(b === own) - Number(a === own) ||
            Number(builds.has(b)) - Number(builds.has(a)),
        );
      // Where the player was before does not go to the worker first.
      for (const [id, { pace }] of builds)
        pace.rank = inView.has(id)
          ? RANK.missing
          : spare.has(id)
            ? RANK.spare
            : RANK.ahead;
      const missingStart = performance.now();
      // Once all of them wait for the worker, the first ones are done here too.
      const rounds = [false, true].flatMap((helps) =>
        missing.map((id) => ({ id, helps })),
      );
      for (const { id, helps } of rounds) {
        if (tried.has(id)) continue;
        const state = buildUntil(
          id,
          id === own && !first && !delivered ? Infinity : until,
          RANK.missing,
          undefined,
          helps,
        );
        if (state === "late") break;
        if (first && state === "done")
          loadProgress.advance(
            "place",
            [...inView].filter((id) => tried.has(id)).length /
              (inView.size + 1),
            station.rooms.get(id)?.name,
          );
        if (performance.now() > until) break;
      }
      const missingSpent = missing.length
        ? performance.now() - missingStart
        : 0;
      if (missing.some((id) => !tried.has(id))) {
        if (first || delivered) settled = false;
        next = new Set([...inView].filter((id) => tried.has(id)));
      }
      const fading =
        !!next.size &&
        fade.update(next, own, frame.sudden ? Infinity : frame.dt);
      const moved = fade.visible !== visible;
      if (moved) {
        visible = fade.visible;
        changed = true;
        for (const [id, view] of rooms) {
          const wantOpen = visible.has(id);
          if (view.node.isEnabled(false) !== wantOpen)
            view.node.setEnabled(wantOpen);
        }
      }
      // Rooms in view and rooms ahead share one per-frame time budget minus any
      // time already spent building missing visible rooms on this frame.
      const remainingBudget = first
          ? Infinity
          : Math.max(0, share - missingSpent),
        workUntil = first ? until : performance.now() + remainingBudget,
        detailsUntil = workUntil;
      let worked = false;
      const refine = (id: string, view: StationRoomView) => {
        if (
          !first &&
          (remainingBudget <= 0 || performance.now() >= detailsUntil)
        )
          return false;
        if (worked && performance.now() > detailsUntil) {
          if (first) settled = false;
          return false;
        }
        const done = detailUntil(
          id,
          view,
          structureIsNear(id, frame.player, own, view.structureNear),
          frame.player,
          id === own,
          detailsUntil,
          RANK.detail,
        );
        worked ||= done || details.has(id);
        if (first && details.has(id)) settled = false;
        return done;
      };
      for (const id of [...visible].sort(
        (a, b) => Number(b === own) - Number(a === own),
      )) {
        const view = rooms.get(id),
          state = shown.get(id)!;
        let roomChanged = moved;
        if (view) {
          if (refine(id, view)) changed = roomChanged = true;
          if (view.furniture.update(frame.player, id === own))
            changed = roomChanged = true;
        }
        let recut = false;
        view?.sides.forEach(({ side }, i) => {
          const isLow = stationWallIsLow(side, cutFrom, frame.toCamera);
          if (state[i] === isLow) return;
          state[i] = isLow;
          changed = roomChanged = recut = true;
          for (const listener of cut) listener(id, side.normal, isLow);
        });
        if (view && recut) showStationWalls(view, (i) => state[i]);
        if (roomChanged) view?.syncBatches();
      }
      stillS =
        still &&
        !moved &&
        !fading &&
        settled &&
        !missing.length &&
        parent.isEnabled() &&
        stationIdle(scene)
          ? stillS + Math.min(frame.dt, 0.1)
          : 0;
      if (!first && !moved)
        tend(
          frame,
          Math.max(0, workUntil - performance.now()),
          !worked && stillS >= IDLE.afterS,
        );
      roomWorkMs = performance.now() - begun;
      glowDeferred = !!frame.deferGlow;
      if (changed) {
        light();
        shadeFloors();
      }
      if ((!glowDeferred && glow.sync()) || fading) changed = true;
      for (const door of doors.values()) {
        const { opening } = door,
          isSeen = opening.rooms.some((id) => visible.has(id)),
          isLow =
            isSeen &&
            stationWallIsLow(
              {
                at: opening.a,
                normal: normalOf(opening),
              },
              cutFrom,
              frame.toCamera,
            ),
          drawn = `${isSeen && door.open < 0.98}:${isLow}:${door.open.toFixed(3)}`;
        if (drawn === door.drawn || (!isSeen && !door.leaves.length)) continue;
        door.drawn = drawn;
        changed = true;
        for (const leaf of leavesOf(door)) {
          leaf.setEnabled(isSeen && door.open < 0.98);
          leaf.scaling.set(
            Math.max(0.02, 1 - door.open),
            isLow ? STATION_CUT_M / STATION_OPENING_HEIGHT_M[opening.kind] : 1,
            1,
          );
        }
      }
      if (moved) for (const listener of seen) listener(visible);
      if (changed) options.onChange?.();
      return changed;
    },
    /** Lamps that others draw, station frame. Pass the same array while they
     * stay as they are. True when that changed the picture. */
    addGlow(cards: readonly Float32Array[]) {
      if (cards === more) return false;
      more = cards;
      light();
      return true;
    },
    /** Commit any deferred glow-card rebuild once after `update`/`setDark`/`addGlow`. */
    flushGlow() {
      glowDeferred = false;
      if (glowDirty) lightNow();
      return glow.sync();
    },
    /** Rooms on emergency lamps: those are too weak for a soft edge. */
    setDark(rooms: ReadonlySet<string>) {
      dark = rooms;
      light();
    },
    /** Rooms with an alarm: the light lines there turn red. */
    setAlarm(rooms: ReadonlySet<string>) {
      alarmed = rooms;
      light();
    },
    alarmGlow: glow.alarm,
    /** The rooms that cameras show now. */
    keepForScreens(rooms: Lenses) {
      onScreens = rooms;
      // Expire at the cut, independently of the simulation step. A new lens
      // in the same room needs faces that the previous one could not see.
      for (const [id, built] of remote) {
        const needed = rooms.get(id);
        if (
          !needed ||
          needed.some(
            ([x, y, z]) =>
              !built.some(([a, b, c]) => a === x && b === y && c === z),
          )
        )
          release(id);
      }
    },
    /** One room as a camera in it sees it, only while `draw` runs. A room in view
     * is given as it stands. False: it is not built yet. */
    withRoom(id: string, draw: (meshes: readonly AbstractMesh[]) => void) {
      const view = rooms.get(id);
      if (!view) return false;
      const hidden = !view.node.isEnabled(false),
        floor = lensShade(view),
        /** The leaves of its doors, and those that only the camera shows. */
        leaves: InstancedMesh[] = [],
        lent: InstancedMesh[] = [];
      if (hidden) {
        view.node.setEnabled(true);
        makeWhole(id, view);
        for (const door of doors.values()) {
          if (!door.opening.rooms.includes(id) || door.open >= 0.98) continue;
          const made = !door.leaves.length;
          for (const leaf of leavesOf(door)) {
            leaves.push(leaf);
            if (!made && leaf.isEnabled(false)) continue;
            leaf.scaling.set(Math.max(0.02, 1 - door.open), 1, 1);
            leaf.setEnabled(true);
            lent.push(leaf);
            // The next frame that sees this door sets it as it needs it.
            door.drawn = "";
          }
        }
      }
      if (floor) floor.isVisible = true;
      try {
        draw([
          ...view.node
            .getChildMeshes()
            .filter((mesh) => mesh.isVisible && mesh.isEnabled()),
          ...leaves,
        ]);
      } finally {
        if (floor) floor.isVisible = false;
        if (hidden) {
          view.node.setEnabled(false);
          for (const leaf of lent) leaf.setEnabled(false);
        }
      }
      return true;
    },
    /** For measuring: what is drawn now. */
    stats() {
      let triangles = 0,
        draws = 0;
      const count = (mesh: AbstractMesh) => {
        if (!mesh.isEnabled() || !mesh.isVisible) return;
        draws++;
        triangles += (mesh.getIndices()?.length ?? 0) / 3;
      };
      for (const { node } of rooms.values())
        for (const mesh of node.getChildMeshes()) count(mesh);
      if (glow.mesh) count(glow.mesh);
      if (shade) count(shade);
      return { rooms: visible.size, draws, triangles };
    },
    dispose() {
      disposed = true;
      scene.onBeforeActiveMeshesEvaluationObservable.remove(roomCullObserver);
      if (
        previousCandidates &&
        scene.getActiveMeshCandidates === filterRoomCandidates
      )
        scene.getActiveMeshCandidates = previousCandidates;
      for (let i = 0; i < culledRoomNodes.length; i++)
        culledRoomNodes[i]![CULLED_ROOM] = false;
      culledRoomNodes.length = 0;
      roomCullCandidates.data.length = roomCullCandidates.length = 0;
      parent.onEnabledStateChangedObservable.remove(parking);
      seen.clear();
      cut.clear();
      for (const id of [...builds.keys()]) giveUp(id);
      for (const { steps } of details.values()) steps.return();
      fade.dispose();
      shade?.dispose();
      for (const { node } of rooms.values()) node.dispose();
      for (const door of doors.values())
        for (const leaf of door.leaves) leaf.dispose();
      for (const source of sources.values()) source.dispose();
      glow.dispose();
      materials.dispose();
    },
  };
}
function normalOf({ a, b }: StationOpening): StationPoint {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
}
export type StationView = ReturnType<typeof createStationView>;
