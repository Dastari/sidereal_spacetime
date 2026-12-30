/**
 * Door leaves for prefab ships (owner live feedback 2026-09-29: "There is no door/airlock that I can
 * see, just looks like the ship is open to space."). Presentation only: walking, pressure and the
 * airlock cycle stay authoritative on the server; leaves never block or grant anything.
 *
 * - Exterior airlocks: a closed recessed double door in BOTH views (the component GLB's baked leaves
 *   are stripped at load by `withoutAirlockLeaves`, so the same leaves can animate). The outer door
 *   opens only during the own EVA airlock cycle (`own_eva_airlock_cycle`: "out" opens it near the end
 *   of the cycle, "in" at the start) or while another spacewalker cycles in at it
 *   (`visible_eva_bodies.cycling`, matched to the nearest hatch).
 * - Other exterior doors (cargo doors): closed leaves in the deck view (the flight view keeps the
 *   component's own closed door), so the pressure hull reads sealed.
 * - Interior doors: sliding leaves in the deck view that open as any character approaches. A door
 *   one tile wide has a single leaf, see `door-leaves.ts`.
 *
 * All leaves of a ship are thin instances of one box per material slot (a handful of draws).
 * Frame: the view `root` (ship-local game frame: Babylon X = game x, Y up, Z = -game y).
 */
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type {
  ShipPrefabDocumentV1,
  ShipThemeId,
} from "@sidereal/content/ship-prefab";
import {
  deriveInterior,
  keepDerived,
  prefabOrigin,
  SINGLE_DOOR_JAMB_M,
} from "@sidereal/content/ship-prefab";
import { singleLeaves, type DoorSlide } from "@sidereal/content/door-leaves";
import {
  NORMAL_VECTOR,
  type FaceNormal,
} from "@sidereal/content/construction-grammar";
import type { PrefabComponentCatalog } from "@sidereal/content/ship-prefab";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { AUTO_DOOR_APPROACH_M } from "@sidereal/sim/interior-visibility";
import type { ShipKitSlot } from "@sidereal/content/ship-kit";
import { slotMaterial } from "./materials";
import { setMeshRole } from "../mesh-roles";
import { staysSolid } from "../see-player";
import type { GlbGeometry } from "./glb-library";

type P2 = [number, number];

export interface PrefabDoorSpec {
  id: string;
  /** Door kind from the edge type (`door.<kind>`). */
  kind: string;
  exterior: boolean;
  /** Exterior airlock whose outer door follows the EVA cycle. */
  airlock: boolean;
  /** Centre of the opening at deck level (ship-local game frame, m). */
  center: P2;
  /** Unit vector along the door span. */
  along: P2;
  /** Unit outward normal (exterior doors); a span perpendicular for interior doors. */
  normal: P2;
  /** Span length (m). */
  span: number;
  /** One leaf instead of two, and where it goes: back or on along the span, or up (0). */
  slide?: DoorSlide;
}

/** Deck floor top above the ship datum (m): 3 texels, the walking elevation. */
export const DOOR_FLOOR_M = 0.1875;
/** Deck-view (cut-away) leaf top above the floor: below the cut jambs' dark header (26 texels). */
export const DOOR_DECK_HEIGHT_M = 1.5625;
/** Flight-view airlock leaf height: the component's opening less a texel top and bottom. */
export const AIRLOCK_FLIGHT_HEIGHT_M = 2.125;
/** Exterior airlock leaves: two 0.6 m leaves in the component's 1.25 m opening. */
export const AIRLOCK_LEAF_M = 0.6;
/** Outward offset of the airlock leaves from the hull edge line (the GLB's recessed leaf plane). */
export const AIRLOCK_LEAF_OFFSET_M = 0.09;
/** Interior door module: 2 m edge with 0.375 m jambs, so a 1.25 m opening (ship_kit idoor). */
const INTERIOR_JAMB_M = 0.375;
/** Half of an interior opening: one of two leaves, or half of a single one. A door one tile wide has
 * the slim jamb. */
export const interiorLeafM = (span: number) =>
  Math.max(
    0.3,
    span / 2 - (span > 1 + 1e-6 ? INTERIOR_JAMB_M : SINGLE_DOOR_JAMB_M),
  );
const LEAF_T = 0.07;
/** Interior doors open when a character is this close to the door centre (plan distance). */
export const DOOR_APPROACH_M = AUTO_DOOR_APPROACH_M;
/** A spacewalker cycling in within this distance of a hatch opens that hatch. */
const REMOTE_CYCLE_RADIUS_M = 3;
/** Seconds for a leaf to travel fully open or closed. */
export const DOOR_TRAVEL_S = 0.7;

const round = (v: number) => Math.round(v * 1e6) / 1e6 || 0;

/** Every door of a prefab deck as leaf specs (deterministic; grammar data only). */
export function prefabDoorSpecs(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): PrefabDoorSpec[] {
  const [ox, oy] = prefabOrigin(doc);
  const toShip = (p: readonly number[]): P2 => [
    round(-(p[1] - oy)),
    round(p[0] - ox),
  ];
  const toShipDir = (v: readonly number[]): P2 => [round(-v[1]), round(v[0])];
  const airlocks = new Map(
    prefabEvaModel(doc, catalog).airlocks.map((a) => [a.id, a]),
  );
  const out: PrefabDoorSpec[] = [];
  const interior = deriveInterior(doc, 0, catalog);
  const slides = singleLeaves(interior);
  for (const door of interior.doors) {
    const kind = door.type.replace(/^door\./, "");
    if (kind === "forcefield") continue;
    const a = toShip(door.a);
    const b = toShip(door.b);
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (span < 0.5) continue;
    const along: P2 = [
      round((b[0] - a[0]) / span),
      round((b[1] - a[1]) / span),
    ];
    const airlock = door.exterior ? airlocks.get(door.id) : undefined;
    const slide = slides.get(door.id);
    let normal: P2 = [round(-along[1]), round(along[0])];
    if (airlock) normal = [...airlock.normal];
    else if (door.exterior) {
      const mount = doc.mounts.find((m) => m.id === door.id);
      if (mount?.normal)
        normal = toShipDir(NORMAL_VECTOR[mount.normal as FaceNormal]);
    }
    out.push({
      id: door.id,
      kind,
      exterior: door.exterior,
      airlock: !!airlock,
      center: [round((a[0] + b[0]) / 2), round((a[1] + b[1]) / 2)],
      along,
      normal,
      span,
      ...(slide !== undefined && { slide }),
    });
  }
  return out.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

/** The hull outline, edge features and mounts determine the exterior leaves.
 * The rooms on either side only supply interior names and fittings. Keep the
 * temporary hull separate from the document used for boarding and EVA. */
export function exteriorDoorSpecs(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  const hull = { ...doc, rooms: [] };
  return keepDerived(hull)(() =>
    prefabDoorSpecs(hull, catalog).filter((spec) => spec.exterior),
  );
}

export interface AirlockCycleState {
  airlockId: string;
  direction: string;
  startedMicros: bigint | number;
  endsMicros: bigint | number;
}

/**
 * Outer-door target (0 closed .. 1 open) of the own airlock cycle at `nowMicros`: cycling OUT the
 * chamber depressurises first and the outer door opens for the last 40 % of the cycle and a moment
 * after; cycling IN it is open for the first 40 % (the spacewalker steps in), then seals.
 */
export function airlockOuterTarget(
  cycle: AirlockCycleState | null | undefined,
  nowMicros: number,
): number {
  if (!cycle) return 0;
  const start = Number(cycle.startedMicros);
  const end = Number(cycle.endsMicros);
  const length = Math.max(1, end - start);
  const t = (nowMicros - start) / length;
  if (cycle.direction === "in") return t >= -0.05 && t < 0.4 ? 1 : 0;
  return t >= 0.6 && nowMicros < end + 1.2e6 ? 1 : 0;
}

/** Ease `open` toward `target` at DOOR_TRAVEL_S per full stroke. */
export function stepDoor(open: number, target: number, dt: number) {
  const step = Math.max(0, dt) / DOOR_TRAVEL_S;
  return target > open
    ? Math.min(target, open + step)
    : Math.max(target, open - step);
}

/** Leaf-plane box of the exterior airlock component GLB (glTF frame, r004 `airlock_ext`). */
const AIRLOCK_LEAF_BOX = {
  x: 0.64,
  yMin: -1.11,
  yMax: 1.05,
  zMin: 0.05,
  zMax: 0.2,
};

/**
 * The exterior airlock GLB with its baked closed leaves (and their windows and kick rails) removed,
 * so the animated leaves of this module replace them. Other primitives (frame, recess, lights) and
 * other components are returned unchanged.
 */
export function withoutAirlockLeaves(geom: GlbGeometry): GlbGeometry {
  if (!/airlock\.exterior/.test(geom.url)) return geom;
  // The current release has explicit leaf joints, including trim and lights.
  // Keep geometric stripping only for historical untagged studies.
  const frames = geom.primitives.filter(
    (p) => !/~door[LR](?:\.|$)/.test(p.material),
  );
  if (frames.length !== geom.primitives.length)
    return {
      ...geom,
      primitives: frames,
      triangles: frames.reduce((total, p) => total + p.triangles, 0),
    };
  const box = AIRLOCK_LEAF_BOX;
  const primitives = geom.primitives.map((p) => {
    if (!/secondary|glass|metal/.test(p.material)) return p;
    const keep: number[] = [];
    for (let t = 0; t < p.indices.length; t += 3) {
      let x = 0,
        y = 0,
        z = 0;
      for (let k = 0; k < 3; k++) {
        const i = p.indices[t + k] * 3;
        x += p.positions[i] / 3;
        y += p.positions[i + 1] / 3;
        z += p.positions[i + 2] / 3;
      }
      const leaf =
        Math.abs(x) < box.x &&
        y > box.yMin &&
        y < box.yMax &&
        z > box.zMin &&
        z < box.zMax;
      if (!leaf) keep.push(p.indices[t], p.indices[t + 1], p.indices[t + 2]);
    }
    if (keep.length === p.indices.length) return p;
    return {
      ...p,
      indices: Uint32Array.from(keep),
      triangles: keep.length / 3,
    };
  });
  return {
    ...geom,
    primitives,
    triangles: primitives.reduce((n, p) => n + p.triangles, 0),
  };
}

export interface DoorUpdate {
  nowMs: number;
  dt: number;
  /** Own EVA airlock cycle, if any. */
  cycle?: AirlockCycleState | null;
  /** Characters on this deck (own and others), ship-local game frame. */
  actors: readonly { x: number; y: number }[];
  /** Other spacewalkers currently cycling (own-ship frame). */
  cyclingBodies?: readonly { x: number; y: number }[];
  /**
   * Doors actuated by ship logic (door id -> open), from `visible_ship_logic`: authoritative, so
   * they override every presentation rule above (wiki `Systems/Ship Logic`).
   */
  logic?: ReadonlyMap<string, boolean>;
  /** Rooms whose light warns of missing air. */
  alarm?: readonly string[];
  /** Apertures with a server-confirmed active atmospheric barrier. */
  fields?: ReadonlySet<string>;
}

/** Where a door is going, 0 closed to 1 open. */
export function doorTarget(spec: PrefabDoorSpec, input: DoorUpdate): number {
  const actuated = input.logic?.get(spec.id);
  if (actuated !== undefined) return actuated ? 1 : 0;
  const near = (bodies: readonly { x: number; y: number }[], metres: number) =>
    bodies.some(
      (b) => Math.hypot(b.x - spec.center[0], b.y - spec.center[1]) < metres,
    );
  if (spec.airlock)
    return near(input.cyclingBodies ?? [], REMOTE_CYCLE_RADIUS_M)
      ? 1
      : input.cycle?.airlockId === spec.id
        ? airlockOuterTarget(input.cycle, input.nowMs * 1000)
        : 0;
  return !spec.exterior && near(input.actors, DOOR_APPROACH_M) ? 1 : 0;
}

type View = "deck" | "flight";
interface Part {
  slot: ShipKitSlot;
  /** Leaf-local box: centre (u along the leaf from its hinge-side centre, v up) and size. */
  u: number;
  v: number;
  w: number;
  h: number;
  t: number;
}

// The current flight frame is wider than the interior pressure doorway.
function leafWidth(spec: PrefabDoorSpec, height: number) {
  return spec.airlock
    ? height === AIRLOCK_FLIGHT_HEIGHT_M
      ? 0.79
      : AIRLOCK_LEAF_M
    : interiorLeafM(spec.span) * (spec.slide === undefined ? 1 : 2);
}
/** Mirrored pressure doors on modern hulls. Relief runs through both
 * faces so the inner and outer seals move together in the same five batches. */
function pressureLeaf(w: number, height: number): Part[] {
  const parts: Part[] = [
    // Recessed graphite slab, centre seal and sill plate.
    {
      slot: "dark",
      u: 0,
      v: height / 2 - 0.01,
      w,
      h: height + 0.045,
      t: 0.172,
    },
    {
      slot: "metal",
      u: -w * 0.4,
      v: height / 2,
      w: w * 0.13,
      h: height * 0.96,
      t: 0.224,
    },
    {
      slot: "trim",
      u: w * 0.066,
      v: height * 0.075,
      w: w * 0.8,
      h: height * 0.09,
      t: 0.222,
    },
  ];
  // Three armoured courses, each with a raised rib and edge fasteners.
  for (const y of [0.265, 0.535, 0.805]) {
    parts.push(
      {
        slot: "primary",
        u: w * 0.067,
        v: height * y,
        w: w * 0.776,
        h: height * 0.243,
        t: 0.212,
      },
      {
        slot: "metal",
        u: w * 0.066,
        v: height * (y - 0.05),
        w: w * 0.55,
        h: 0.04,
        t: 0.222,
      },
      {
        slot: "dark",
        u: -w * 0.2,
        v: height * (y + 0.04),
        w: 0.035,
        h: 0.035,
        t: 0.226,
      },
      {
        slot: "dark",
        u: w * 0.33,
        v: height * (y + 0.04),
        w: 0.035,
        h: 0.035,
        t: 0.226,
      },
    );
  }
  // Locking dogs and paired amber tabs at the meeting edge.
  for (const y of [0.4, 0.67]) {
    parts.push(
      {
        slot: "dark",
        u: -w * 0.1,
        v: height * y,
        w: w * 0.26,
        h: height * 0.116,
        t: 0.232,
      },
      {
        slot: "trim",
        u: -w * 0.23,
        v: height * y,
        w: w * 0.51,
        h: height * 0.078,
        t: 0.246,
      },
      {
        slot: "metal",
        u: -w * 0.1,
        v: height * y,
        w: w * 0.105,
        h: height * 0.09,
        t: 0.268,
      },
      {
        slot: "emit_b",
        u: -w * 0.325,
        v: height * y,
        w: w * 0.19,
        h: height * 0.032,
        t: 0.258,
      },
    );
  }
  return parts;
}

function leafParts(
  spec: PrefabDoorSpec,
  height: number,
  referenceStyle = false,
): Part[] {
  if (referenceStyle) {
    const w = leafWidth(spec, height);
    return [
      { slot: "dark", u: 0, v: height / 2, w, h: height, t: LEAF_T },
      {
        slot: "primary",
        u: 0,
        v: height * 0.54,
        w: w * 0.82,
        h: height * 0.72,
        t: LEAF_T + 0.012,
      },
      {
        slot: "trim",
        u: 0,
        v: height * 0.08,
        w: w * 0.94,
        h: height * 0.09,
        t: LEAF_T + 0.018,
      },
      {
        slot: "metal",
        u: w * 0.3,
        v: height * 0.48,
        w: 0.04,
        h: 0.22,
        t: LEAF_T + 0.02,
      },
      {
        slot: "emit_b",
        u: -w * 0.22,
        v: height * (spec.slide === undefined ? 0.77 : 0.87),
        w: 0.055,
        h: 0.035,
        t: LEAF_T + 0.021,
      },
      // A single leaf has a window, from the same few materials.
      ...(spec.slide === undefined
        ? []
        : [
            {
              slot: "metal" as const,
              u: -w * 0.08,
              v: height * 0.67,
              w: w * 0.46,
              h: height * 0.3,
              t: LEAF_T + 0.018,
            },
            {
              slot: "dark" as const,
              u: -w * 0.08,
              v: height * 0.67,
              w: w * 0.38,
              h: height * 0.26,
              t: LEAF_T + 0.026,
            },
          ]),
    ];
  }
  if (spec.airlock)
    return [
      {
        slot: "secondary",
        u: 0,
        v: height / 2,
        w: leafWidth(spec, height),
        h: height,
        t: LEAF_T,
      },
      {
        slot: "glass",
        u: 0,
        v: height * 0.72,
        w: leafWidth(spec, height) * 0.55,
        h: height * 0.16,
        t: LEAF_T + 0.02,
      },
      {
        slot: "metal",
        u: 0,
        v: Math.min(0.78, height * 0.4),
        w: leafWidth(spec, height) * 0.8,
        h: 0.06,
        t: LEAF_T + 0.03,
      },
    ];
  const w = leafWidth(spec, height);
  const body: ShipKitSlot =
    spec.kind === "blast"
      ? "metal"
      : spec.kind === "airlock"
        ? "secondary"
        : "primary";
  const parts: Part[] = [
    { slot: body, u: 0, v: height / 2, w, h: height, t: LEAF_T },
  ];
  if (spec.kind === "sliding" || spec.kind === "standard")
    parts.push({
      slot: "secondary",
      u: 0,
      v: height * 0.62,
      w: w * 0.55,
      h: height * 0.3,
      t: LEAF_T + 0.02,
    });
  if (spec.kind === "blast" || spec.kind === "airlock")
    parts.push({
      slot: "trim",
      u: 0,
      v: height * 0.5,
      w: w * 0.9,
      h: 0.08,
      t: LEAF_T + 0.02,
    });
  return parts;
}

// Thin-instance buffer offsets change whenever another door slides into its
// wall pocket. Retain the transform of each part by door, independent of those
// offsets. Only the selected door reads them for its outline and portrait.
interface DoorPose {
  instance: Matrix;
  /** Of this one board, where the material leaves it open. */
  colour?: readonly number[];
}
const leafPoses = new WeakMap<Mesh, Map<string, DoorPose[]>>();
export function rememberDoorPose(
  mesh: Mesh,
  id: string,
  instance: Matrix,
  colour?: readonly number[],
) {
  const byDoor = leafPoses.get(mesh) ?? new Map<string, DoorPose[]>(),
    pose = { instance, colour };
  leafPoses.set(mesh, byDoor);
  const poses = byDoor.get(id);
  if (poses) poses.push(pose);
  else byDoor.set(id, [pose]);
}
export function doorInstancePoses(mesh: Mesh, id: string) {
  return leafPoses.get(mesh)?.get(id);
}

/** Leaf pair and animation state of one door. */
interface DoorState {
  spec: PrefabDoorSpec;
  poses: Matrix[];
  parts?: Part[];
  open: number;
  target: number;
}

export function createPrefabDoors(
  scene: Scene,
  parent: TransformNode,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  theme: ShipThemeId = doc.theme,
  referenceStyle = false,
  excludedDoors: ReadonlySet<string> = new Set(),
  exteriorOnly = false,
) {
  const specs = exteriorOnly
    ? exteriorDoorSpecs(doc, catalog)
    : prefabDoorSpecs(doc, catalog);
  const doors: DoorState[] = specs
    .filter((spec) => !excludedDoors.has(spec.id))
    .map((spec) => ({
      spec,
      poses: [],
      open: 0,
      target: 0,
    }));
  const meshes = new Map<ShipKitSlot, Mesh>();
  const meshFor = (slot: ShipKitSlot) => {
    let m = meshes.get(slot);
    if (!m) {
      m = CreateBox(`prefab-doors:${doc.id}:${slot}`, { size: 1 }, scene);
      m.parent = parent;
      m.material = slotMaterial(scene, theme, slot);
      m.isPickable = false;
      m.alwaysSelectAsActiveMesh = true;
      setMeshRole(m, "equipment");
      staysSolid(m);
      meshes.set(slot, m);
    }
    return m;
  };
  let view: View = "deck";
  let dirty = true;
  let shown: ((x: number, y: number) => boolean) | undefined;
  /** Leaf parts drawn in the current view (thin instances). */
  let instances = 0;
  const rebuild = () => {
    const matrices = new Map<ShipKitSlot, number[]>();
    for (const d of doors) {
      const { spec } = d;
      // Airlocks show in both views; other exterior doors and interior doors only in the cut-away.
      if (view === "flight" && !spec.airlock) continue;
      // Between two rooms a visitor is not shown, the door is not there to see either.
      if (shown && !spec.exterior && !shown(spec.center[0], spec.center[1]))
        continue;
      const height =
        view === "flight" && spec.airlock
          ? AIRLOCK_FLIGHT_HEIGHT_M
          : DOOR_DECK_HEIGHT_M;
      const offset = spec.airlock || spec.exterior ? AIRLOCK_LEAF_OFFSET_M : 0;
      const [ax, ay] = spec.along;
      // Babylon basis: X along the span, Y up, Z = X × Y (right-handed, positive determinant).
      const X = [ax, 0, -ay];
      const Z = [ay, 0, ax]; // X × (0, 1, 0)
      const cx = spec.center[0] + spec.normal[0] * offset;
      const cz = -(spec.center[1] + spec.normal[1] * offset);
      const pressure = referenceStyle && spec.airlock;
      // Extend under the jambs with no daylight at the meeting seal. Keep
      // the original narrow travel and glass on historical studies.
      const leafW = pressure
        ? Math.min(spec.span / 2, view === "flight" ? 0.82 : 0.69)
        : leafWidth(spec, height);
      // Geometry changes only on view switches. Reuse the parts throughout
      // every stroke, including while other doors move.
      const parts = (d.parts ??= pressure
        ? pressureLeaf(leafW, height)
        : leafParts(spec, height, referenceStyle));
      const travel = spec.exterior && !pressure ? leafW * 0.95 : leafW;
      const { slide } = spec;
      // Half of the way through: both leaves, or the only one.
      const half = slide === undefined ? leafW : leafW / 2;
      let poseIndex = 0;
      for (const side of slide === undefined ? [-1, 1] : [slide]) {
        const center =
          slide === undefined
            ? side * (leafW / 2 + (pressure ? 0 : 0.005) + d.open * travel)
            : slide * d.open * travel;
        const lift = slide === 0 ? d.open * height : 0;
        for (const p of parts) {
          let pose = d.poses[poseIndex++];
          if (!pose) {
            pose = Matrix.Zero();
            d.poses.push(pose);
            const mesh = meshFor(p.slot);
            // This slot also draws in outside light as the cutaway closes.
            if (spec.airlock) mesh.metadata.flightDoor = true;
            rememberDoorPose(mesh, spec.id, pose);
          }
          // The handle of a single leaf sits at the edge that leads.
          let u = center + (pressure ? side * p.u : slide === 1 ? -p.u : p.u);
          let width = p.w;
          if (!spec.exterior || pressure) {
            // The wall pocket starts at the inner face of each jamb. Intersect
            // each box separately so the panel, handle and lights translate at
            // full speed until concealed, even beside glazing or a short return.
            const left = Math.max(-half, u - p.w / 2);
            const right = Math.min(half, u + p.w / 2);
            width = right - left;
            if (width <= 1e-6 || p.v - p.h / 2 + lift >= height - 1e-6) {
              // Collapse fully concealed triangles at the jamb.
              Matrix.ScalingToRef(0, 0, 0, pose);
              pose.setTranslationFromFloats(cx, DOOR_FLOOR_M + p.v, cz);
              continue;
            }
            u = (left + right) / 2;
          }
          const x = cx + X[0] * u;
          const z = cz + X[2] * u;
          // One that lifts goes behind the head of its frame.
          const foot = p.v - p.h / 2 + lift;
          const high = lift ? Math.min(p.h, height - foot) : p.h;
          const y = DOOR_FLOOR_M + foot + high / 2;
          const list = matrices.get(p.slot) ?? [];
          matrices.set(p.slot, list);
          list.push(
            X[0] * width,
            X[1] * width,
            X[2] * width,
            0,
            0,
            high,
            0,
            0,
            Z[0] * p.t,
            Z[1] * p.t,
            Z[2] * p.t,
            0,
            x,
            y,
            z,
            1,
          );
          Matrix.FromArrayToRef(list, list.length - 16, pose);
        }
      }
    }
    for (const slot of new Set<ShipKitSlot>([
      ...meshes.keys(),
      ...matrices.keys(),
    ])) {
      const list = matrices.get(slot);
      const mesh = meshFor(slot);
      if (!list?.length) {
        mesh.thinInstanceCount = 0;
        mesh.setEnabled(false);
        continue;
      }
      mesh.setEnabled(true);
      mesh.thinInstanceSetBuffer("matrix", new Float32Array(list), 16, false);
    }
    instances = [...matrices.values()].reduce((n, l) => n + l.length / 16, 0);
    dirty = false;
  };
  rebuild();
  return {
    doors: () =>
      doors.map((d) => ({
        id: d.spec.id,
        open: d.open,
        airlock: d.spec.airlock,
      })),
    meshes: () => [...meshes.values()],
    instances: () => instances,
    setView(next: View) {
      if (next === view) return;
      view = next;
      for (const d of doors) d.parts = undefined;
      dirty = true;
      rebuild();
    },
    /** Which interior doors a visitor may see (ship-local metres); every door when absent. */
    setShown(next: typeof shown) {
      if (!next && !shown) return;
      shown = next;
      dirty = true;
      rebuild();
    },
    update(input: DoorUpdate) {
      for (const d of doors) {
        d.target = doorTarget(d.spec, input);
        const next = stepDoor(d.open, d.target, input.dt);
        if (next !== d.open) {
          d.open = next;
          dirty = true;
        }
      }
      if (dirty) rebuild();
    },
    dispose() {
      for (const m of meshes.values()) m.dispose();
      meshes.clear();
    },
  };
}
export type PrefabDoors = ReturnType<typeof createPrefabDoors>;
