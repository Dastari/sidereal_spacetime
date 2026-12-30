/**
 * What a fight leaves on the outside of a ship (#422): torn holes in the hull and burnt stumps where
 * outside parts were. Every ship shows its own from the row that the server sends to all who see it.
 *
 * Ships share one hole mesh, three torn frames and one burnt casing with vertex shading.
 * Each wound looks once for the surface it lies on. No hull has to be built again.
 */
import type { Scene } from "@babylonjs/core/scene";
import "@babylonjs/core/Meshes/instancedMesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { placeMount, volumeGeometry } from "@sidereal/content/ship-prefab";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { hullSurfaceAt, prefabEvaModel, type P2 } from "@sidereal/sim/eva";
import {
  planRectToShip,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";
import { airRooms, roomsOpenToSpace } from "@sidereal/sim/hull-air";
import {
  readShipWounds,
  type ShipWounds as Wounds,
} from "@sidereal/sim/ship-wounds";
import { canAppear } from "../appear-fade";
import { setMeshRole } from "../mesh-roles";
import { shipFx, type PartKind, type Spot } from "../ship-breaks";
import { HULL_SKIN_M, hullPaint, type Struck } from "../struck-surface";
import { workOn } from "../frame-share";
import { buildWhenQuiet } from "../shader-keeping";
import {
  backgroundPrepRemainingMs,
  chargeBackgroundPrep,
  isFirstMinute,
  isStationWorkActive,
} from "../station/build-budget";
import { openRooms, type OpenRooms } from "./design-rooms";
import { paintAhead } from "./paint-ahead";
import {
  addBar,
  noise,
  Shape,
  SOOT,
  CLEAR,
  BLACK,
  EMBER,
  HOT,
  STEEL,
  STEEL_LIT,
  FRAME,
  type BarOf,
  type Paint,
} from "./torn-metal";
import { boxCut, cutPiece, surfaceMeshes } from "./cut-piece";
import { locate } from "./hole-surface";
import { roomInput } from "./room-plate";
import { structureWork, type Job, advance } from "../structure/work";

import {
  HOLE_CORNERS,
  holeEdge,
  lookInto,
  openRoomSample,
  shipMachines,
  type PlacedHole,
} from "./open-room";
import { createWreckPieces, TORN_OUTLINE } from "./wreck-pieces";
import { wreckFloor } from "./wreck-floor";
import { wreckBones } from "./wreck-bones";
import { createWreckHull } from "./wreck-hull";
import { tearsOf, type Tear } from "./wreck-tears";

/** Middle to edge of the torn metal, metres. Four holes side by side make a gash of a metre. */
const HOLE_RADIUS_M = 0.4;
/** Small pieces that come off a part when it breaks. */
const FLYING = 7,
  FLIGHT_MS = 2600;

/** A plate that lies on the roof. */
const UPWARDS = Quaternion.RotationAxis(Vector3.Right(), -Math.PI / 2);
/** Lies in the x-y plane and looks along +z, out of the hull. */
function holeShape() {
  const s = new Shape(),
    n = HOLE_CORNERS,
    R = HOLE_RADIUS_M;
  const edge = (i: number) => holeEdge(i, R);
  const ring = (scale: (i: number) => number, z: number, c: Paint) =>
    Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2,
        r = scale(i);
      return s.point(Math.cos(a) * r, Math.sin(a) * r, z, c);
    });
  const strip = (inner: number[], outer: number[]) => {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      s.tri(inner[i]!, outer[i]!, outer[j]!);
      s.tri(inner[i]!, outer[j]!, inner[j]!);
    }
  };
  // Soot that fades out, bent back so that it follows a rounded shoulder and the bumps of the hull.
  strip(
    ring((i) => edge(i) * 0.9, 0, SOOT),
    ring((i) => R * (1.6 + 0.8 * noise(i + 40)), -0.14, CLEAR),
  );
  const middle = s.point(0, 0, 0.012, BLACK),
    dark = ring((i) => edge(i) * 0.97, 0.012, BLACK);
  for (let i = 0; i < n; i++) s.tri(middle, dark[i]!, dark[(i + 1) % n]!);
  /** A torn beam of the frame, across the hole. */
  const beam = (
    [ax, ay]: P2,
    [bx, by]: P2,
    width: number,
    c: Paint,
    z: number,
  ) => {
    const l = Math.hypot(bx - ax, by - ay),
      ox = (-(by - ay) / l) * width,
      oy = ((bx - ax) / l) * width,
      a = s.point(ax * R - ox, ay * R - oy, z, c),
      b = s.point(ax * R + ox, ay * R + oy, z, c),
      d = s.point(bx * R + ox * 0.6, by * R + oy * 0.6, z, c),
      e = s.point(bx * R - ox * 1.3, by * R - oy * 1.3, z, c);
    s.tri(a, b, d);
    s.tri(a, d, e);
  };
  beam([-0.72, -0.2], [-0.12, -0.02], 0.035, FRAME, 0.014);
  beam([0.7, 0.24], [0.26, 0.12], 0.035, FRAME, 0.014);
  beam([0.2, -0.75], [0.12, -0.3], 0.025, FRAME, 0.014);
  beam([-0.22, 0.76], [-0.1, 0.42], 0.025, FRAME, 0.014);
  beam([-0.16, -0.06], [-0.07, -0.01], 0.03, EMBER, 0.016);
  beam([0.31, 0.15], [0.23, 0.11], 0.03, EMBER, 0.016);
  // Metal that still glows, here and there along the edge.
  for (let i = 0; i < n; i++) {
    if (noise(i + 130) < 0.5) continue;
    const at = (k: number, far: number, c: Paint) => {
      const angle = (k / n) * Math.PI * 2,
        r = edge(k) * far;
      return s.point(Math.cos(angle) * r, Math.sin(angle) * r, 0.018, c);
    };
    const a = at(i, 0.99, EMBER),
      b = at(i + 1, 0.99, EMBER),
      c = at(i + 1, 0.92, HOT),
      d = at(i, 0.92, HOT);
    s.tri(a, b, c);
    s.tri(a, c, d);
  }
  // Broad strips of hull bent outwards between the tears, folded along the middle. Few and short:
  // holes lie side by side, and what sticks out of one must not fill the next.
  for (let i = 0; i < n; i += 3) {
    const a = (i / n) * Math.PI * 2,
      b = ((i + 2.4) / n) * Math.PI * 2,
      mid = (a + b) / 2,
      r = edge(i + 1) * 0.97,
      out = r + R * (0.12 + 0.16 * noise(i + 90)),
      lift = 0.05 + 0.07 * noise(i + 70),
      lit = noise(i + 20) > 0.4 ? STEEL_LIT : FRAME;
    const at = (angle: number, far: number, z: number, c: Paint) =>
      s.point(Math.cos(angle) * far, Math.sin(angle) * far, z, c);
    const root = at(mid, r, 0.05, STEEL),
      tipA = at(mid - 0.09, out, lift, lit),
      tipB = at(mid + 0.12, out * 0.94, lift, FRAME);
    s.tri(at(a, r * 0.98, 0.022, STEEL), root, tipA);
    s.tri(root, tipB, tipA);
    s.tri(root, at(b, r * 0.98, 0.022, STEEL), tipB);
  }
  return s;
}

/** What is left of a part that is gone: its burnt base and the broken posts of its frame, in one metre. */
function frameShape(shape: number) {
  const s = new Shape(),
    bar = (...of: BarOf) => addBar(s, ...of);
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  // The base plate, and a smaller broken one on it.
  bar(v(-0.5, 0.06, 0), v(0.5, 0.06, 0), 0.5, 0.06, 0.13);
  bar(v(-0.3, 0.17, -0.06), v(0.26, 0.15, 0.04), 0.27, 0.06, 0.07, true);
  // The two ends of a torn rail meet their own posts. The loose end
  // bends inwards, away from the plates surrounding the socket.
  const post = (x: number, z: number, h: number) => {
    const top = v(x * 0.86, h, z * 0.94);
    bar(v(x, 0.08, z), top, 0.045, 0.045, 0.34, true);
    return top;
  };
  const a = post(-0.39, -0.39, shape === 1 ? 0.32 : 0.91);
  const b = post(0.39, -0.39, shape === 2 ? 0.8 : 0.41);
  const c = post(0.39, 0.39, shape === 0 ? 0.68 : 0.29);
  if (shape === 0) {
    bar(a, v(0.06, 0.47, -0.31), 0.035, 0.045, 0.26, true);
    bar(c, v(-0.23, 0.22, 0.26), 0.03, 0.035, 0.24, true);
    bar(v(-0.44, 0.1, 0.07), v(-0.29, 0.62, 0.1), 0.18, 0.02, 0.42, true);
  } else if (shape === 1) {
    const d = post(-0.39, 0.39, 0.84);
    bar(d, v(-0.23, 0.45, -0.04), 0.04, 0.045, 0.3, true);
    bar(v(-0.08, 0.1, 0.31), v(0.08, 0.76, 0.13), 0.18, 0.035, 0.42, true);
    bar(b, v(0.15, 0.29, -0.14), 0.08, 0.04, 0.34, true);
  } else {
    bar(a, b, 0.05, 0.04, 0.3);
    bar(v(0, 0.85, -0.36), v(0.08, 0.25, -0.04), 0.09, 0.035, 0.42, true);
    bar(v(-0.34, 0.1, 0.26), v(-0.17, 0.46, 0.16), 0.14, 0.02, 0.38, true);
  }
  return s;
}

/** A burnt casing of one metre in every direction, for a part that cannot be taken out of its model. */
function stumpShape() {
  const s = new Shape(),
    sides = 14,
    levels = [
      [0, 1],
      [0.45, 0.94],
      [0.8, 0.72],
      [0.94, 0.38],
    ] as const;
  const at = levels.map(([h, r], level) =>
    Array.from({ length: sides }, (_, i) => {
      const a = (i / sides) * Math.PI * 2,
        // Nearer to a box than to a dome.
        square =
          1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) ** 0.75,
        far = 0.5 * r * square * (0.86 + 0.2 * noise(i + level * 31)),
        up = h * (level ? 0.72 + 0.5 * noise(i * 3 + level * 17) : 1);
      return new Vector3(Math.cos(a) * far, up, Math.sin(a) * far);
    }),
  );
  const light = new Vector3(0.35, 0.85, 0.4).normalize();
  const face = (a: Vector3, b: Vector3, c: Vector3, hot: boolean) => {
    const normal = Vector3.Cross(b.subtract(a), c.subtract(a)).normalize(),
      lit = 0.35 + 0.65 * Math.abs(Vector3.Dot(normal, light)),
      k = 0.035 + 0.2 * lit * lit * lit,
      shade: Paint = [k * 1.05, k, k * 1.02, 1];
    const [i, j, l] = [a, b, c].map((p, n) =>
      s.point(p.x, p.y, p.z, hot && n === 2 ? EMBER : shade),
    );
    s.tri(i!, j!, l!);
  };
  for (let level = 0; level + 1 < at.length; level++)
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides,
        low = at[level]!,
        high = at[level + 1]!,
        hot = noise(i * 7 + level * 5) > 0.93;
      face(low[i]!, low[j]!, high[i]!, hot);
      face(low[j]!, high[j]!, high[i]!, false);
    }
  const top = new Vector3(0.06, 0.62, -0.05),
    last = at.at(-1)!;
  for (let i = 0; i < sides; i++)
    face(last[i]!, last[(i + 1) % sides]!, top, i % 6 === 0);
  return s;
}

/** What is under the armour of a piece of hull that broke off: black decking between bent ribs, with metal
 * that still glows along the tear. Its armour is cut from the ship and lies on it. */
function slabShape() {
  const s = new Shape(),
    n = TORN_OUTLINE.length,
    at = (i: number, far: number, y: number, c: Paint) => {
      const [x, z] = TORN_OUTLINE[((i % n) + n) % n]!;
      return s.point(x * far, y, z * far, c);
    },
    quad = (a: number, b: number, c: number, d: number) => {
      s.tri(a, b, c);
      s.tri(a, c, d);
    };
  for (let i = 0; i < n; i++) {
    const hot = noise(i + 7) > 0.45,
      deep = (k: number) => -0.62 - 0.3 * noise((k % n) + 60);
    // The torn edge, and the decking under it.
    quad(
      ...([at(i, 1, 0, STEEL_LIT), at(i + 1, 1, 0, FRAME)] as const),
      ...([
        at(i + 1, 0.96, deep(i + 1), hot ? EMBER : FRAME),
        at(i, 0.97, deep(i), hot ? HOT : STEEL),
      ] as const),
    );
    s.tri(
      ...([s.point(0, -0.4, 0, BLACK), at(i, 0.97, deep(i), STEEL)] as const),
      at(i + 1, 0.96, deep(i + 1), BLACK),
    );
    // On top, where the armour is not all there.
    s.tri(
      ...([s.point(0, -0.02, 0, STEEL), at(i, 1, 0, FRAME)] as const),
      at(i + 1, 1, 0, STEEL),
    );
    // Bent ends of the frames that stick out.
    if (noise(i + 21) < 0.35) continue;
    const [x, z] = TORN_OUTLINE[i]!,
      l = Math.hypot(x, z),
      out = 1.12 + 0.2 * noise(i + 33),
      [ox, oz] = [(-z / l) * 0.07, (x / l) * 0.07],
      y = -0.3 - 0.4 * noise(i + 44);
    quad(
      s.point(x * 0.9 - ox, -0.3, z * 0.9 - oz, STEEL_LIT),
      s.point(x * 0.9 + ox, -0.3, z * 0.9 + oz, FRAME),
      s.point(x * out + ox * 0.5, y, z * out + oz * 0.5, EMBER),
      s.point(x * out - ox * 0.7, y, z * out - oz * 0.7, FRAME),
    );
  }
  // Ribs across the underside.
  for (const x of [-0.55, -0.05, 0.48])
    for (const [ax, bx, y, c] of [
      [x - 0.06, x + 0.06, -1, STEEL_LIT],
      [x - 0.06, x - 0.06, -0.5, STEEL],
      [x + 0.06, x + 0.06, -0.5, FRAME],
    ] as const)
      quad(
        s.point(ax, -1, -0.68, c),
        s.point(bx, y, -0.68, c),
        s.point(bx, y, 0.72, c),
        s.point(ax, -1, 0.72, c),
      );
  return s;
}

interface Sources {
  hole: Mesh;
  stump: Mesh;
  frames: Mesh[];
  slab: Mesh;
  metal: StandardMaterial;
}
/** What the holes of a wreck lay open, and its deck, by design. */
interface WreckParts {
  bones?: Mesh;
  floor?: { soot: Mesh; metal: Mesh; sparks: P2[] };
}
const wreckParts = new WeakMap<Scene, WeakMap<object, WreckParts>>();
function wreckPartsOf(scene: Scene, doc: object) {
  const all = wreckParts.get(scene) ?? new WeakMap<object, WreckParts>();
  wreckParts.set(scene, all);
  const found = all.get(doc) ?? {};
  all.set(doc, found);
  return found;
}
const shared = new WeakMap<Scene, Sources>();
function sourcesOf(scene: Scene): Sources {
  let found = shared.get(scene);
  if (found && !found.hole.isDisposed()) return found;
  const paint = (name: string, blended: boolean) => {
    const material = new StandardMaterial(name, scene);
    material.disableLighting = true;
    material.emissiveColor = Color3.White();
    material.backFaceCulling = false;
    material.metadata = { blended };
    if (blended) {
      // It lies on the hull: never fight with the panel under it.
      material.zOffset = -2;
      material.disableDepthWrite = true;
    }
    return material;
  };
  const metal = paint("ship-frame", false);
  found = {
    hole: holeShape().mesh("ship-hole", scene, paint("ship-hole", true)),
    stump: stumpShape().mesh("ship-stump", scene, paint("ship-stump", false)),
    frames: [0, 1, 2].map((shape) =>
      frameShape(shape).mesh("ship-frame-" + shape, scene, metal),
    ),
    slab: slabShape().mesh("ship-slab", scene, paint("ship-slab", false)),
    metal,
  };
  shared.set(scene, found);
  return found;
}

const prepared = new WeakSet<Scene>();
/** The first hole of a game shows in the middle of a fight: its shaders are built before, in a quiet moment. */
export function prepareShipWounds(scene: Scene) {
  if (prepared.has(scene)) return;
  prepared.add(scene);
  let first: Mesh[] | undefined;
  buildWhenQuiet(scene, () => {
    if (!first) {
      const { hole, stump, frames, slab } = sourcesOf(scene);
      // All that is shown of them is copies, which have a shader of their own.
      first = [hole, stump, frames[0]!, slab];
      for (const mesh of first) mesh.createInstance("first").setEnabled(false);
      first.push(openRoomSample(scene));
    }
    return first;
  });
}

const partKind = (component = ""): PartKind =>
  /cannon|gun|defense|turret|missile|torpedo|magazine/.test(component)
    ? "gun"
    : /drive|thrust|fuel|rcs/.test(component)
      ? "engine"
      : /shield|laser/.test(component)
        ? "shield"
        : "other";
/** Time for a wreck in one picture when its last blast is over, or was never seen. */
const QUIET_SHARE_MS = 4;
/** Milliseconds from one look for paint without a shader to the next. */
const LOOK_MS = 1500;
/** Holes this near to each other are one for the air. */
const ONE_LEAK_M = 1.6;
interface Torn {
  readonly at: P2;
  /** Half its length and half its width, metres. */
  readonly half: P2;
  readonly angle: number;
}
const inShip = ([x, y]: readonly number[], h: number) =>
  new Vector3(x!, h, -y!);

/** The way out of the hull at a place on its edge. */
export function hullOutward(
  hull: Parameters<typeof hullSurfaceAt>[0],
  [x, y]: P2,
): P2 {
  const ways: { d: number; n: P2 }[] = [];
  for (const { outline } of hull.hull)
    outline.outer.forEach((a, i) => {
      const b = outline.outer[(i + 1) % outline.outer.length]!,
        ex = b[0] - a[0],
        ey = b[1] - a[1],
        l = Math.hypot(ex, ey);
      if (l < 1e-6) return;
      const t = Math.max(
        0,
        Math.min(1, ((x - a[0]) * ex + (y - a[1]) * ey) / (l * l)),
      );
      const d = Math.hypot(a[0] + ex * t - x, a[1] + ey * t - y);
      ways.push({ d, n: [ey / l, -ex / l] }, { d, n: [-ey / l, ex / l] });
    });
  ways.sort((a, b) => a.d - b.d);
  const free = ways.find(
    ({ n }) =>
      hullSurfaceAt(hull, [x + n[0] * 0.4, y + n[1] * 0.4]) === undefined,
  );
  if (free) return [free.n[0] + 0, free.n[1] + 0];
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}

/** A shorter list of existing holes has no incoming projectile. Compare the
 * public row before decoding it so a salvo still does the work only once.
 * All other fields (mounts, power, loss and health bands) must be identical. */
function closesHoles(before: string, after: string) {
  if (after.length >= before.length) return false;
  const oldEnd = before.indexOf("|"),
    end = after.indexOf("|");
  if (oldEnd <= 0) return false;
  if (!after) return oldEnd === before.length - 1;
  if (end < 0 || before.slice(oldEnd) !== after.slice(end)) return false;
  if (end === 0) return true;
  const known = new Set(before.slice(0, oldEnd).split(" "));
  return after
    .slice(0, end)
    .split(" ")
    .every((place) => known.has(place));
}

export interface ShipWoundLayer {
  /** What shows now. A row waits here until the shot that did it has landed. */
  shown(): Wounds;
  /** The row of the ship. Says if the picture changed since the last call; call it every frame. */
  set(wounds: string, now?: number): boolean;
  /** Which hull is shown now. The simple one of a far ship lies elsewhere than the full one (#1458). */
  setHull(shown: string): void;
  setView(view: "deck" | "flight"): void;
  setEnabled(enabled: boolean): void;
  dispose(): void;
}

export function createShipWoundLayer(
  scene: Scene,
  root: TransformNode,
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  options: {
    view?: "deck" | "flight";
    exteriorOnly?: boolean;
    /** Returns only the losses that need a replacement frame. */
    outside?: (lost: readonly string[]) => readonly string[];
    /** While `draw` runs, the ship is as one sees it from outside. */
    closed?: (draw: () => void) => void;
    /** Leaves lost parts out of the ship, where its model can do that. */
    hide?: (mountIds: readonly string[]) => boolean;
  } = {},
): ShipWoundLayer {
  let view = options.view ?? "flight",
    enabled = true,
    changed = false,
    shown = "",
    wanted: string | undefined,
    heard: string | undefined;
  /** Where the holes lie on each hull that was shown. */
  const spots = new Map<
    string,
    {
      at: Vector3;
      turn: Quaternion;
      /** The same on the roof beside it. */ bite?: {
        at: Vector3;
        turn: Quaternion;
      };
    }
  >();
  let wounds: Wounds = { holes: [], lost: [] };
  const hull = prefabEvaModel(doc, catalog);
  const node = new TransformNode("ship-wounds", scene);
  node.parent = root;
  const fx = shipFx(scene),
    struck: Struck = {
      ...{ kind: "hull", root, paint: hullPaint(doc) },
      top: Math.max(...hull.hull.map((h) => h.roofM)) + HULL_SKIN_M,
    };
  const spotAt = ([x, y]: P2, height?: number): Spot => {
    const [outX, outY] = hullOutward(hull, [x, y]),
      roof = hullSurfaceAt(hull, [x, y]);
    return {
      ...{ root, x, z: -y, outX, outZ: -outY },
      y: height ?? (roof === undefined ? struck.top : roof + HULL_SKIN_M),
    };
  };
  /** Places all over the hull, each in turn on the other side; the first is its middle. */
  const over = new Map<number, Spot[]>();
  function allOver(count: number, salt: number) {
    const known = over.get(salt);
    if (known) return known;
    const spots = [spotAt([0, 0])];
    over.set(salt, spots);
    for (let i = salt; i < salt + 90 && spots.length < count; i++) {
      const far = hull.radiusM * (0.2 + 0.75 * noise(i + 3)),
        angle = (spots.length % 2 ? 0 : Math.PI) + (noise(i + 61) - 0.5) * 2.4,
        at: P2 = [Math.sin(angle) * far * 0.6, Math.cos(angle) * far];
      if (hullSurfaceAt(hull, at) !== undefined) spots.push(spotAt(at));
    }
    return spots;
  }
  const burntPlaces = () => allOver(11, 200),
    lastBlasts = () => allOver(7, 0);
  const soot = {},
    wreck = (now: number) => fx.scars(burntPlaces(), hull.radiusM, now, soot);
  let torn: readonly Torn[] | undefined;
  const tornPlaces = () => (torn ??= findTorn());
  /** What stands on the hull, as seen from above. */
  const fittings = () =>
    prefabShipObjects(doc, catalog)
      .filter(({ attach }) => attach === "top" || attach === "face")
      .map((o) => {
        const [a, , c] = planRectToShip(doc, [
          ...([o.min[0], o.min[1], o.max[0], o.max[1]] as const),
        ]) as [P2, P2, P2, P2];
        return {
          gun: partKind(o.componentId ?? "") === "gun",
          moves: /sensor|dish|radar|cannon|gun|defense|turret/.test(
            o.componentId ?? "",
          ),
          x: (a[0] + c[0]) / 2,
          y: (a[1] + c[1]) / 2,
          wide: Math.abs(a[0] - c[0]) / 2,
          long: Math.abs(a[1] - c[1]) / 2,
        };
      })
      // The hull holds round its outer doors: they are the way into the wreck, and would hang in the air.
      .concat(
        hull.entries.map(({ hatch: [x, y] }) => ({
          ...{ gun: true, moves: true, x, y, wide: 0.9, long: 0.9 },
        })),
      );
  let holes: readonly Tear[] | undefined;
  const tears = () => {
    if (holes) return holes;
    const moving = fittings().filter(({ moves }) => moves);
    return (holes = tearsOf(
      hull,
      tornPlaces(),
      (x, y, reach) =>
        !moving.some(
          (p) =>
            Math.abs(p.x - x) < p.wide + reach &&
            Math.abs(p.y - y) < p.long + reach,
        ),
    ));
  };
  /** The hull of a wreck, and what it lays open. */
  const wreckHull = createWreckHull(root, node, tears, hull);
  let rooms: OpenRooms | undefined;
  let bones: InstancedMesh | undefined,
    boneWork: Iterator<void> | undefined,
    breaksAt = 0,
    /** Broken in the picture as well: nothing whole is shown of it any more. */
    broken = false;
  const metalPaint = () =>
    hullPaint(doc).map((hex): Paint => {
      const part = (k: number) => (((hex >> k) & 255) / 255) ** 2.2 * 0.6;
      return [part(16), part(8), part(0), 1];
    });
  function* layBones(): Generator<void, void> {
    const known = wreckPartsOf(scene, doc);
    if (!known.bones || known.bones.isDisposed()) {
      const shape = yield* wreckBones(
        ...([hull, tears(), metalPaint()] as const),
        (rooms ??= yield* openRooms(doc, catalog)),
      );
      known.bones = shape.mesh(
        ...(["ship-bones", scene, sourcesOf(scene).metal] as const),
      );
      yield;
    }
    bones = instance(known.bones, `${node.name}:bones`);
    bones.setEnabled(false);
  }
  /** What lies on the deck of a wreck. */
  let litter: InstancedMesh[] | undefined;
  function* layLitter(now: number): Generator<void, void> {
    const known = wreckPartsOf(scene, doc);
    if (!known.floor || known.floor.metal.isDisposed()) {
      const { soot, metal, sparks } = yield* wreckFloor(
          ...([doc, catalog, tears(), metalPaint()] as const),
        ),
        { hole, metal: steel } = sourcesOf(scene);
      known.floor = {
        soot: soot.mesh(
          ...([
            "ship-floor-soot",
            scene,
            hole.material as StandardMaterial,
          ] as const),
        ),
        metal: metal.mesh(...(["ship-floor-metal", scene, steel] as const)),
        sparks,
      };
      yield;
    }
    const { soot, metal, sparks } = known.floor;
    litter = [soot, metal].map((source) =>
      instance(source, `${node.name}:litter`),
    );
    for (const at of sparks) fx.sparks(spotAt(at, 0.25), 0.8, now, litter[1]!);
  }
  function wholeAgain() {
    wreckHull.hide();
    bones?.dispose();
    for (const mesh of litter ?? []) {
      fx.end(mesh);
      mesh.dispose();
    }
    bones = boneWork = litter = undefined;
    broken = false;
  }
  /** Tears the hull while the last blasts go, and shows it from the moment that the core went. */
  function breakUp(now: number) {
    if (!wounds.ended) return wholeAgain();
    if (view === "deck") {
      if (litter) return;
      boneWork ??= layLitter(now);
      workOn(scene, boneWork);
      changed = true;
      return;
    }
    if (!wreckHull.can()) return;
    // Whoever comes later never sees it whole or half way: parts show as soon as they are torn.
    const quiet = now > breaksAt + 4000,
      share = quiet ? QUIET_SHARE_MS : undefined;
    if (!bones) {
      boneWork ??= layBones();
      if (workOn(scene, boneWork, share)) {
        // Kept when it failed, so that nothing tries again in every picture.
        if (!bones) return;
        boneWork = undefined;
      }
    }
    const work =
      bones && (wreckHull.work() ?? (broken ? wreckHull.join() : undefined));
    if (work) workOn(scene, work, share);
    if (!broken) {
      if (
        !quiet &&
        (now < breaksAt || !bones || wreckHull.work() || !wreckHull.built())
      )
        return;
      broken = true;
      gaps = [];
      plan(new Set(), now);
      fx.end(soot);
      changed = true;
    }
    if (bones && !bones.isEnabled(false)) {
      bones.setEnabled(true);
      changed = true;
    }
    if (wreckHull.show()) changed = true;
  }
  /** All that takes long and does not wait for the first hit. */
  const ahead = (function* (): Generator<void, void> {
    prefabShipObjects(doc, catalog);
    yield;
    tornPlaces();
    yield;
    tears();
    yield;
    burntPlaces();
    yield;
    lastBlasts();
    yield;
    rooms = yield* openRooms(doc, catalog);
  })();
  let ready = false;
  /** Places where large pieces of the hull break off when it is lost: always the same ones, clear of all
   * that stands on the hull and apart from each other. */
  function findTorn() {
    const R = hull.radiusM,
      count = R < 9 ? 4 : R < 20 ? 6 : 9,
      full = Math.min(4.1, Math.max(1.05, R * 0.19)),
      parts = fittings(),
      torn: Torn[] = [];
    for (let i = 0; i < 300 && torn.length < count; i++) {
      // First where the armour is plain. A large ship is full of fittings: then only its guns stay clear.
      const plain = i < 100,
        size = full * (i < 200 ? 1 : 0.6),
        half: P2 = [
          size * (0.75 + 0.4 * noise(i + 301)),
          size * (0.5 + 0.3 * noise(i + 317)),
        ],
        far = R * (0.12 + 0.8 * noise(i + 331)),
        way = noise(i + 347) * Math.PI * 2,
        at: P2 = [Math.sin(way) * far * 0.7, Math.cos(way) * far],
        near = (x: number, y: number, wide: number, long: number) =>
          Math.abs(at[0] - x) < wide && Math.abs(at[1] - y) < long;
      if (
        hullSurfaceAt(hull, at) === undefined ||
        torn.some(
          (o) =>
            Math.hypot(o.at[0] - at[0], o.at[1] - at[1]) <
            (o.half[0] + half[0]) * 0.85,
        ) ||
        parts.some(
          ({ gun, x, y, wide, long }) =>
            (gun || plain) && near(x, y, wide + half[0], long + half[0]),
        )
      )
        continue;
      // It breaks along its seams, which run along and across the ship.
      torn.push({
        ...{ at, half },
        angle:
          (noise(i + 359) > 0.5 ? Math.PI / 2 : 0) +
          (noise(i + 367) - 0.5) * 0.25,
      });
    }
    return torn;
  }
  /** The places that are open already. */
  let gaps: readonly Torn[] = [];
  function lostShip(now: number) {
    const spots = lastBlasts(),
      core = now + 260 * spots.length + 500,
      R = hull.radiusM;
    fx.shipLost(root, spots, R, struck, now, node);
    wreck(core + 200);
    breaksAt = core;
    gaps = [];
    tornPlaces().forEach((torn, i) => {
      const { at, half, angle } = torn,
        away = inShip(at, 0).normalize();
      pieces.hull(
        inShip(at, (hullSurfaceAt(hull, at) ?? 2.4) + 0.12),
        ...([half[0], half[1], angle] as const),
        {
          speed: away
            .scale(1.3 + 2.1 * noise(i + 401))
            .add(
              new Vector3(
                1.4 * (noise(i + 409) - 0.5),
                0.12 + 0.3 * noise(i + 419),
                1.4 * (noise(i + 421) - 0.5),
              ),
            ),
          spin: new Vector3(
            noise(i + 431) - 0.5,
            noise(i + 433) - 0.5,
            noise(i + 439) - 0.5,
          ).scale(2.6 / half[0] ** 0.5),
          lastsMs: 9000 + 5000 * noise(i + 443),
        },
        // Two go with the first blasts, the rest with the core.
        i < 2 ? now + 620 + 700 * i : core + 60 * (i - 2),
        ...([0.5 + 0.22 * half[0]] as const),
        () => {
          if (bones?.isEnabled(false)) return;
          gaps = [...gaps, torn];
          plan(new Set(), now);
        },
      );
    });
  }
  const placed = new Map<string, InstancedMesh>();
  const instance = (source: Mesh, name: string) => {
    const mesh = source.createInstance(name);
    mesh.parent = node;
    mesh.isPickable = false;
    mesh.rotationQuaternion = Quaternion.Identity();
    setMeshRole(mesh, options.exteriorOnly ? "remote" : "equipment");
    return mesh;
  };
  const role = options.exteriorOnly ? "remote" : "equipment";
  const pieces = createWreckPieces(...([root, node, fx, role] as const), () =>
    instance(sourcesOf(scene).slab, `${node.name}:piece`),
  );
  /** The shaders of a ship that breaks are built while it is whole: those of its hull while somebody walks
   * aboard, and not when that one goes out or looks from above. Its detail levels come and go. */
  const shaders = paintAhead(scene);
  let looked = -Infinity,
    pause = LOOK_MS;
  function readyShaders(now: number, urgent = false) {
    if (now - looked > pause) {
      looked = now;
      const ask = () =>
        shaders.ask(
          // The whole hull before its pieces.
          wreckHull.wears(role).sort((a, b) => +b.coloured - +a.coloured),
        );
      if (view === "flight") ask();
      else {
        // Its outside changes seldom while somebody is aboard.
        pause *= 2;
        options.closed?.(ask);
      }
    }
    shaders.step(urgent);
  }
  function putHole(id: string, spot: { at: Vector3; turn: Quaternion }) {
    let mesh = placed.get(id);
    if (!mesh) {
      mesh = instance(sourcesOf(scene).hole, `${node.name}:${id}`);
      placed.set(id, mesh);
    }
    mesh.position.copyFrom(spot.at);
    mesh.rotationQuaternion!.copyFrom(spot.turn);
    return mesh;
  }
  /** Looks at the surface in the middle and around it, in small steps. */
  function* placeHole(id: string, x: number, y: number, torn?: Torn): Job {
    const n = hullOutward(hull, [x, y]),
      out = inShip(n, 0),
      roof = hullSurfaceAt(hull, [x, y]) ?? 2.4,
      seed = noise(x * 3.1 + y * 7.7),
      flight = view === "flight",
      // Down on the shoulder of the hull from outside, so that it shows from above and from the side;
      // aboard on the inner face of the wall.
      along = flight
        ? torn
          ? Vector3.Down()
          : out
              .scale(-1)
              .add(new Vector3(0, -0.8, 0))
              .normalize()
        : out,
      from = flight
        ? inShip([x, y], roof - 0.25).subtract(along.scale(4))
        : inShip([x - n[0] * 1.4, y - n[1] * 1.4], 1.1 + 0.4 * seed),
      reach = flight ? 7 : 2.6,
      side = inShip([-n[1], n[0]], 0);
    const radius = torn ? torn.half[1] * 0.7 : HOLE_RADIUS_M * 0.6,
      end = from.add(along.scale(reach)),
      middle = Vector3.Center(from, end),
      half = (axis: "x" | "y" | "z") =>
        Math.abs(end[axis] - from[axis]) / 2 + radius + 0.05,
      cut = boxCut(
        middle,
        half("x"),
        half("z"),
        middle.y - half("y"),
        middle.y + half("y"),
      );
    const probe = {
      meshes: yield* surfaceMeshes(root, node, cut),
      planes: cut.planes,
      from: from.asArray(),
      along: along.asArray(),
      side: side.asArray(),
      out: out.asArray(),
      radius,
      flight,
      torn: !!torn,
      roof,
      fallback: inShip([x, y], roof).asArray(),
    };
    const answer = yield* structureWork(scene, { kind: "surface", probe });
    const found = answer ? answer.spot : yield* locate(probe);
    if (!found) return;
    const spot = {
      at: Vector3.FromArray(found.at),
      normal: Vector3.FromArray(found.normal),
    };
    const edge = found.edge && Vector3.FromArray(found.edge);
    const turn = new Quaternion();
    Quaternion.FromUnitVectorsToRef(Vector3.Forward(), spot.normal, turn);
    turn.multiplyInPlace(
      Quaternion.RotationAxis(Vector3.Forward(), seed * Math.PI * 2),
    );
    const lies = {
      at: spot.at.add(spot.normal.scale(0.02)),
      turn,
      // Not on a gun that stands there.
      ...(edge &&
        Math.abs(edge.y - roof) < 0.6 && {
          bite: {
            at: edge,
            turn: UPWARDS.multiply(
              Quaternion.RotationAxis(Vector3.Forward(), seed * Math.PI * 4),
            ),
          },
        }),
    };
    spots.set(`${shown}|${id}`, lies);
    const mesh = putHole(id, lies);
    if (torn) mesh.scaling.setAll(torn.half[1] / HOLE_RADIUS_M);
    else mesh.scaling.setAll(0.85 + 0.45 * seed);
  }
  function placeStump(id: string, mountId: string, news: boolean, now: number) {
    const part = prefabShipObjects(doc, catalog).find(
      (o) => o.id === `mount:${mountId}`,
    );
    if (!part || view !== "flight") return;
    // A long barrel shifts the damage envelope forward of its socket.
    // The burnt frame stays on the tile even when the barrel is gone.
    const mount = doc.mounts.find((m) => m.id === mountId);
    const socket =
      mount?.tile && options.hide
        ? placeMount(
            mount,
            catalog.get(mount.component),
            doc.volumes.map(volumeGeometry),
            doc,
          )
        : undefined;
    const [a, , c] = planRectToShip(
      doc,
      socket?.rect ?? [part.min[0], part.min[1], part.max[0], part.max[1]],
    ) as [P2, P2, P2, P2];
    const middle: P2 = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2],
      low = socket ? socket.anchorZ / 16 : part.min[2],
      // What is left where the part is really gone, or else a shell around it.
      height = socket ? 0.3 : (part.max[2] - low) * (options.hide ? 0.6 : 1.08),
      grow = options.hide ? 0.9 : 1.08;
    // A refit or a different order of hits must not change the other sockets.
    let seed = 2166136261;
    for (const ch of doc.id + "/" + mountId)
      seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
    const turn = options.hide ? (seed >>> 8) % 4 : 0;
    const { frames, stump } = sourcesOf(scene);
    const mesh = instance(
      options.hide ? frames[seed % frames.length]! : stump,
      `${node.name}:${id}`,
    );
    mesh.position = inShip(middle, low);
    mesh.rotationQuaternion = Quaternion.RotationAxis(
      Vector3.Up(),
      (turn * Math.PI) / 2,
    );
    // A quarter turn swaps the axes of a rectangular fitting.
    const x = turn % 2,
      y = 1 - x;
    mesh.scaling.set(
      Math.abs(c[x]! - a[x]!) * grow,
      Math.max(0.3, height),
      Math.abs(c[y]! - a[y]!) * grow,
    );
    placed.set(id, mesh);
    const size = Math.max(Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1])),
      spot = spotAt(middle, low + height * 0.7);
    // They end with its stump, when it is mended.
    fx.sparks(spot, size, now + (news ? 9000 : 0), mesh);
    if (!news) return;
    fx.partLost(
      ...([partKind(part.componentId ?? ""), spot, size] as const),
      ...([struck, now, mesh] as const),
    );
    const away = inShip(hullOutward(hull, middle), 0);
    // The part itself, as it stood there, before the ship leaves it out.
    if (options.hide) {
      // All of the part, not only its socket: a barrel reaches far over it.
      const [p, , q] = planRectToShip(doc, [
          part.min[0],
          part.min[1],
          part.max[0],
          part.max[1],
        ]) as [P2, P2, P2, P2],
        [bottom, top] = [part.min[2], part.max[2]];
      pieces.part(
        boxCut(
          inShip([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], (bottom + top) / 2),
          Math.abs(q[0] - p[0]) / 2 + 0.5,
          Math.abs(q[1] - p[1]) / 2 + 0.5,
          bottom + 0.1,
          bottom + (top - bottom) * 1.32,
        ),
        {
          speed: away
            .scale(2.2 + 1.4 * noise(middle[1] + 3))
            .add(new Vector3(0, 0.35, 0)),
          spin: new Vector3(
            1.5 * (noise(middle[0] + 5) - 0.5),
            2.4 * (noise(middle[0] + 9) - 0.5),
            1.5 * (noise(middle[1] + 13) - 0.5),
          ),
          lastsMs: 7000 + 3000 * noise(middle[0] + 17),
        },
        0.35 + size * 0.14,
      );
    }
    for (let i = 0; i < FLYING; i++) {
      const piece = instance(sourcesOf(scene).stump, `${node.name}:piece`),
        size = 0.18 + 0.4 * noise(i + middle[0]);
      piece.scaling.set(size, size * 0.35, size * (0.6 + noise(i + 5)));
      piece.position = inShip(middle, low + height / 2);
      pieces.add(
        piece,
        {
          lastsMs: FLIGHT_MS * (0.7 + 0.6 * noise(i + 53)),
          speed: away
            .scale(2 + 4 * noise(i + 11))
            .add(
              new Vector3(
                3 * (noise(i + 23) - 0.5),
                1 + 2.4 * noise(i + 31),
                3 * (noise(i + 37) - 0.5),
              ),
            ),
          spin: new Vector3(noise(i + 41), noise(i + 43), noise(i + 47)).scale(
            9,
          ),
        },
        now,
      );
    }
  }
  const idOf = {
    hole: (h: P2) => `hole:${h[0]},${h[1]}`,
    lost: (id: string) => `lost:${id}`,
    gap: ({ at }: Torn) => `gap:${at[0]},${at[1]}`,
  };
  /** A few steps in each picture, so that a salvo never holds it up. */
  const queue = new Map<string, Job>();
  function plan(news: ReadonlySet<string>, now: number, moved = false) {
    const keep = new Set([
      ...wounds.holes.map(idOf.hole),
      ...wounds.lost.map(idOf.lost),
      ...gaps.map(idOf.gap),
    ]);
    for (const [id, mesh] of placed)
      if (!keep.has(id)) {
        fx.end(mesh);
        mesh.dispose();
        placed.delete(id);
        changed = true;
      }
    // An unrelated hit must not restart a slow surface search. A repair,
    // different hull or view must never install an earlier answer.
    for (const id of queue.keys()) if (moved || !keep.has(id)) queue.delete(id);

    for (const lost of wounds.lost) {
      const id = idOf.lost(lost);
      if (!placed.has(id)) placeStump(id, lost, news.has(id), now);
    }
    for (const [id, [x, y], torn] of [
      ...wounds.holes.map((at) => [idOf.hole([...at]), at] as const),
      ...gaps.map((gap) => [idOf.gap(gap), gap.at, gap] as const),
    ]) {
      const known = moved && placed.has(id) && spots.get(`${shown}|${id}`);
      if (known) putHole(id, known);
      else if ((moved || !placed.has(id)) && !queue.has(id))
        queue.set(id, placeHole(id, x, y, torn));
    }
  }
  /** The rooms that stand open to space, and those that are being made. */
  let opened = new Map<string, AbstractMesh[]>(),
    opening: AbstractMesh[] = [],
    openedFor = "",
    openWork: Job | undefined;
  const away = (meshes: readonly AbstractMesh[]) => {
    // The torn rims are copies: what they are made of stays.
    for (const mesh of meshes)
      mesh.dispose(false, !(mesh instanceof InstancedMesh));
  };
  function shutRooms() {
    for (const meshes of opened.values()) away(meshes);
    away(opening);
    opened.clear();
    opening = [];
    openedFor = "";
    openWork = undefined;
  }
  /** What the holes that lie there show; from far the ship has another hull, and nobody could see in. */
  function* openUp(): Job {
    // New holes came before the last ones were done.
    away(opening);
    opening = [];
    const next = new Map<string, AbstractMesh[]>();
    const machines = shipMachines(doc, catalog);
    yield;
    const rooms = airRooms(doc, (deck) => deck === 0);
    yield;
    for (const { room, holes } of roomsOpenToSpace(rooms, wounds.holes)) {
      // A plate joins neighbouring holes, so the smallest replaceable
      // surface is one room. Reuse every other room and its torn rims.
      const key = JSON.stringify([shown, room.id, !!wounds.dark, holes]);
      const same = opened.get(key);
      if (same) {
        next.set(key, same);
        continue;
      }
      const start = opening.length;
      const lie = holes.flatMap(([x, y]): PlacedHole[] => {
        const id = idOf.hole([x, y]),
          spot = spots.get(`${shown}|${id}`);
        if (!spot || !placed.has(id)) return [];
        const radius = HOLE_RADIUS_M * placed.get(id)!.scaling.x,
          { bite } = spot;
        if (!bite) return [{ ...spot, radius }];
        const torn = instance(sourcesOf(scene).hole, `${node.name}:bite`);
        torn.position.copyFrom(bite.at);
        torn.rotationQuaternion!.copyFrom(bite.turn);
        torn.scaling.setAll(radius / HOLE_RADIUS_M);
        torn.setEnabled(false);
        opening.push(torn);
        return [
          { ...spot, radius },
          // Over the plate on the shoulder where both would show.
          { ...bite, at: bite.at.add(new Vector3(0, 0.15, 0)), radius },
        ];
      });
      yield;
      if (lie.length) {
        const plate = yield* structureWork(scene, {
          kind: "room",
          room: roomInput(room, lie),
        });
        const mesh = lookInto(
          ...([scene, node, doc, room, machines, lie] as const),
          !wounds.dark,
          plate?.plate,
        );
        mesh.setEnabled(false);
        setMeshRole(mesh, options.exteriorOnly ? "remote" : "equipment");
        opening.push(mesh);
        next.set(key, opening.slice(start));
      }
      yield;
    }
    for (const mesh of opening) mesh.setEnabled(true);
    for (const [key, meshes] of opened) if (!next.has(key)) away(meshes);
    opened = next;
    opening = [];
    changed = true;
  }
  function stepRooms() {
    const near = view === "flight" && (shown === "" || shown === "full"),
      wants =
        near && !wounds.ended && wounds.holes.length
          ? [shown, !!wounds.dark, wounds.holes.join(" ")].join("|")
          : "";
    if (!wants) {
      if (openedFor) {
        shutRooms();
        changed = true;
      }
      return;
    }
    if (wants !== openedFor) {
      openedFor = wants;
      openWork = openUp();
    }
    if (openWork && advance(scene, openWork)) openWork = undefined;
  }
  const show = () => node.setEnabled(enabled);
  const clear = () => {
    fx.end(node);
    fx.end(soot);
    wholeAgain();
    shutRooms();
    for (const mesh of placed.values()) {
      fx.end(mesh);
      mesh.dispose();
    }
    placed.clear();
    queue.clear();
    pieces.clear();
  };

  return {
    shown: () => wounds,
    set(text, now = performance.now()) {
      // The shot that did it is told of in the same moment and may still be on its way.
      const repaired =
        text !== heard &&
        !options.exteriorOnly &&
        wanted !== undefined &&
        closesHoles(wanted, text);
      if (text !== heard) {
        heard = text;
        if (fx.fighting && wanted !== undefined && !repaired) return false;
      }
      if (
        text !== wanted &&
        (repaired || wanted === undefined || now >= fx.landsAt(root))
      ) {
        const first = wanted === undefined;
        const before = new Set(wounds.lost),
          open = new Set(wounds.holes.map(idOf.hole)),
          ended = wounds.ended;
        wanted = text;
        const next = readShipWounds(text);
        // On the local ship an identified machine can keep its own torn
        // casing. Remote hulls still use the public, shared wreckage model.
        wounds = options.outside
          ? { ...next, lost: options.outside(next.lost) }
          : next;
        gaps = !wounds.ended
          ? []
          : view === "flight" && !ended && first
            ? tornPlaces()
            : gaps;
        if (wounds.ended !== ended) queue.clear();
        if (wounds.ended || !wounds.holes.length) shutRooms();
        // What was broken before the ship came into view does not break again.
        plan(
          new Set(
            first
              ? []
              : wounds.lost.filter((id) => !before.has(id)).map(idOf.lost),
          ),
          now,
        );
        if (view === "flight" && !first) {
          const leaks: P2[] = [];
          for (const hole of wounds.holes)
            if (
              !open.has(idOf.hole(hole)) &&
              !leaks.some(
                ([x, y]) => Math.hypot(x - hole[0], y - hole[1]) < ONE_LEAK_M,
              )
            )
              leaks.push([...hole]);
          for (const [i, leak] of leaks.slice(0, 4).entries()) {
            const spot = spotAt(leak);
            fx.breach(spot, struck, now, node);
            if (i > 1) continue;
            // The plate that was there.
            const salt = noise(leak[0] * 7 + leak[1]);
            pieces.hull(
              inShip(leak, spot.y - HULL_SKIN_M + 0.12),
              ...([0.62 + 0.3 * salt, 0.45, salt * 3] as const),
              {
                speed: new Vector3(spot.outX, 0.1, spot.outZ).scale(3 + salt),
                spin: new Vector3(1.6 - salt, 2 * salt, 2.2 * salt - 1),
                lastsMs: 5000,
              },
              ...([now, 0] as const),
            );
          }
          if (wounds.ended && !ended) lostShip(now);
          // Saved after all.
          else if (ended && !wounds.ended) {
            fx.end(node);
            fx.end(soot);
            pieces.clear();
          }
        } else if (view === "flight" && wounds.ended) wreck(now);
        if (options.hide?.(wounds.lost)) changed = true;
        changed = true;
      }
      if (enabled && queue.size) {
        for (const [id, job] of queue) {
          if (!advance(scene, job)) break;
          queue.delete(id);
        }
        changed = true;
      } else if (enabled) stepRooms();
      if (pieces.step(now)) changed = true;
      const damaged =
        wounds.holes.length > 0 || wounds.lost.length > 0 || wounds.ended;
      if (enabled && !ready) {
        if (damaged) {
          // Visible damage never waits behind station exterior builds.
          ready = workOn(scene, ahead);
        } else if (!isStationWorkActive(scene)) {
          const share = backgroundPrepRemainingMs(scene);
          if (share > 0) {
            const started = performance.now();
            ready = workOn(scene, ahead, share);
            chargeBackgroundPrep(scene, started);
          }
        }
      } else if (
        enabled &&
        !wounds.ended &&
        (damaged || (!isStationWorkActive(scene) && !isFirstMinute(scene)))
      ) {
        readyShaders(now, damaged);
      }
      if (enabled) breakUp(now);
      const result = changed;
      changed = false;
      return result;
    },
    setHull(next) {
      if (next === shown) return;
      shown = next;
      if (!placed.size && !queue.size) return;
      // The old place is seen until the new one is found.
      plan(new Set(), 0, true);
      changed = true;
    },
    setView(next) {
      if (next === view) return;
      view = next;
      looked = -Infinity;
      pause = LOOK_MS;
      spots.clear();
      clear();
      gaps = view === "flight" && wounds.ended ? tornPlaces() : [];
      plan(new Set(), 0);
      if (view === "flight" && wounds.ended) wreck(0);
      changed = true;
    },
    setEnabled(next) {
      if (next === enabled) return;
      enabled = next;
      show();
    },
    dispose() {
      clear();
      shaders.dispose();
      node.dispose();
    },
  };
}
