import {
  createComponentPreview,
  prepareComponentPreview,
  selectionPose,
  type SelectedPiece,
} from "./component-preview";
import { createIndexedPicker } from "./combat-pick";
import { wholePieces, type TriangleSoup } from "./whole-pieces";
import { inHelmBatch } from "./prefab-ship/helm-detail-batches";
import {
  doorInstancePoses,
  DOOR_DECK_HEIGHT_M,
  DOOR_FLOOR_M,
  interiorLeafM,
  prefabDoorSpecs,
} from "./prefab-ship/doors";
import {
  readFurnishingOverrides,
  type FurnishingOverrides,
} from "@sidereal/content/wayfarer-furnishings";
/**
 * Presentation helpers for prefab ships (SHIP-INTERACTION): beam clipping against the same
 * compiled structure the server uses, the shot impact flash, and object picking/highlighting.
 *
 * Nothing here writes simulation state. The beam clip is a prediction of the authoritative
 * `castPrefabBeam` result (the impact flash itself is placed at the server-reported point);
 * picking only selects which already-visible object the details panel describes.
 *
 * Frames: prefab plan (+X fore, +Y port, +Z up) -> ship-root Babylon local
 * (X = -(py - oy), Y = pz, Z = -(px - ox)); ship-local game (x, y) -> Babylon (x, ·, -y).
 */
import type { Scene } from "@babylonjs/core/scene";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Ray } from "@babylonjs/core/Culling/ray";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { IndicesArray } from "@babylonjs/core/types";
import type { ObjectBounds } from "./object-on-screen";
import { createSight } from "./in-sight";
import { createSeenOutline } from "./seen-outline";
import {
  prefabOrigin,
  sharedShipPrefab,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { isWayfarerGameplay } from "@sidereal/content/wayfarer-authored-gameplay";
import {
  prefabShipObjects,
  type PrefabShipObject,
} from "@sidereal/sim/prefab-deck-objects";
import {
  FLOOR_TOP_M,
  castPrefabBeam,
  prefabBeamModel,
  withStanding,
  type BeamObject,
} from "@sidereal/sim/prefab-beam";
import { cargoBeamObjects } from "@sidereal/sim/cargo-containers";
import { createHitSurface, createWallQuery } from "./hit-surface";
import {
  castStationCursor,
  standingCursorBodies,
  type CursorBody,
} from "./station/cursor";
import { setMeshRole } from "./mesh-roles";

/** Selection ids handed to the client are namespaced so they never collide with native parts. */
export const PREFAB_OBJECT_PREFIX = "prefab:";

export interface PrefabShipBinding {
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
  furnishings?: FurnishingOverrides;
}
/** The trusted prefab binding of a construction document, or undefined. */
export function prefabBindingOf(
  documentJson: string | undefined,
  furnishingsJson?: string,
): PrefabShipBinding | undefined {
  if (!documentJson) return;
  try {
    const binding = (
      JSON.parse(documentJson) as {
        prefab?: { document?: unknown; catalog?: unknown };
      }
    ).prefab;
    if (!binding || typeof binding.catalog !== "string") return;
    return {
      doc: sharedShipPrefab(binding.document, binding.catalog),
      catalog: prefabComponentCatalogFor(binding.catalog),
      furnishings: readFurnishingOverrides(furnishingsJson),
    };
  } catch {
    return;
  }
}

/**
 * Beam clip for `createCombatAim`: the distance along a world-space beam at which the prefab
 * structure (or the deck floor) stops it, or undefined when nothing does within `range`.
 */
export function createPrefabBeamClip(
  shipRoot: TransformNode,
  binding: PrefabShipBinding,
  /** Cargo crates and production lines on the deck now; the same lists while nothing changed. */
  aboard: () => {
    cargo?: Parameters<typeof cargoBeamObjects>[0];
    lines?: readonly BeamObject[];
  } = () => ({}),
) {
  let last: ReturnType<typeof aboard> = {},
    things: readonly BeamObject[] | undefined;
  const standing = () => {
    const now = aboard();
    if (now.cargo !== last.cargo || now.lines !== last.lines) {
      last = now;
      things = [
        ...cargoBeamObjects(now.cargo ?? [], prefabOrigin(binding.doc)),
        ...(now.lines ?? []),
      ];
    }
    return things;
  };
  const model = withStanding(
    prefabBeamModel(binding.doc, binding.catalog, binding.furnishings),
    standing,
  );
  const inverse = new Matrix();
  const o = Vector3.Zero();
  const d = Vector3.Zero();
  const inner = prefabDoorSpecs(binding.doc, binding.catalog).filter(
    (d) => !d.exterior,
  );
  const clip = (
    origin: Vector3,
    direction: Vector3,
    range: number,
    travel?: readonly { id: string; open: number }[],
    brokenGlass?: ReadonlySet<string>,
  ) => {
    shipRoot.computeWorldMatrix(true).invertToRef(inverse);
    Vector3.TransformCoordinatesToRef(origin, inverse, o);
    Vector3.TransformNormalToRef(direction, inverse, d);
    d.normalize();
    let best = Infinity;
    const horizontal = Math.hypot(d.x, d.z);
    if (horizontal > 1e-6) {
      const hit = castPrefabBeam(
        model,
        [o.x, -o.z],
        Math.atan2(d.x, -d.z),
        range * horizontal,
        Math.max(0.05, o.y - FLOOR_TOP_M),
        d.y / horizontal,
        brokenGlass ? { brokenGlass } : undefined,
      );
      if (hit.kind !== "none") best = hit.distanceM / horizontal;
    }
    // The planar model treats interior doors as passages. Clip the visual
    // cue to their moving leaves, keeping the central aperture clear.
    if (travel)
      for (const door of inner) {
        const opening = travel.find((t) => t.id === door.id)?.open;
        if (opening === undefined) continue;
        const [nx, ny] = door.normal;
        const rate = d.x * nx - d.z * ny;
        if (Math.abs(rate) < 1e-6) continue;
        const x = o.x - door.center[0],
          y = -o.z - door.center[1];
        const t = -(x * nx + y * ny) / rate;
        if (t < 0 || t > range || t >= best) continue;
        const at =
            (x + t * d.x) * door.along[0] + (y - t * d.z) * door.along[1],
          along = Math.abs(at),
          half = interiorLeafM(door.span);
        if (along > door.span / 2) continue;
        // Two leaves part in the middle. A single one uncovers the way from the
        // edge that leads, or from the floor.
        if (
          door.slide === undefined
            ? along < opening * half
            : along < half &&
              (door.slide
                ? at * door.slide < (2 * opening - 1) * half
                : o.y + t * d.y < DOOR_FLOOR_M + opening * DOOR_DECK_HEIGHT_M)
        )
          continue;
        best = Math.max(0, t - 0.035 / Math.abs(rate));
      }
    if (d.y < -1e-6 && o.y >= FLOOR_TOP_M)
      best = Math.min(best, (o.y - FLOOR_TOP_M) / -d.y);
    return best <= range ? best : undefined;
  };
  let designs: Map<string, string | null> | undefined;
  let pointed: { lines?: readonly BeamObject[]; bodies: CursorBody[] } = {
    bodies: [],
  };
  return Object.assign(clip, {
    /** Distance along the cursor's ray to a production line. Crates and the ship are found by
     * their meshes. */
    cursor(origin: Vector3, direction: Vector3) {
      const { lines } = aboard();
      if (pointed.lines !== lines)
        pointed = { lines, bodies: standingCursorBodies(lines) };
      if (!pointed.bodies.length) return undefined;
      shipRoot.computeWorldMatrix(true).invertToRef(inverse);
      Vector3.TransformCoordinatesToRef(origin, inverse, o);
      Vector3.TransformNormalToRef(direction, inverse, d);
      return castStationCursor(
        pointed.bodies,
        [o.x, -o.z, o.y],
        [d.x, -d.z, d.y],
        [0, 0],
        [0, 0],
      );
    },
    wall: createWallQuery(model),
    /** Face and material an accepted shot stopped at, read off the same structure. */
    surface: createHitSurface(model, (id) => {
      designs ??= new Map(
        prefabShipObjects(binding.doc, binding.catalog).map((object) => [
          object.id,
          object.componentId ?? object.designId,
        ]),
      );
      return designs.get(id);
    }),
  });
}

const IMPACT_MAX_POOL = 8;
const IMPACT_SPARK_VELOCITIES: readonly Vector3[] = Array.from(
  { length: 6 },
  (_, i) => {
    const a = (i / 6) * Math.PI * 2;
    return new Vector3(
      Math.cos(a) * 1.6,
      0.8 + (i % 3) * 0.5,
      Math.sin(a) * 1.6,
    );
  },
);

/** Short emissive burst at the authoritative impact point (ship-local game metres). */
export function createImpactFlash(
  scene: Scene,
  shipRoot: TransformNode,
  clock: () => number = () => performance.now(),
) {
  let material: StandardMaterial | undefined;
  const pool: AbstractMesh[][] = [];
  const live: {
    meshes: AbstractMesh[];
    start: number;
    last: number;
  }[] = [];
  const recycle = (meshes: AbstractMesh[]) => {
    if (pool.length < IMPACT_MAX_POOL && meshes.every((m) => !m.isDisposed())) {
      for (let j = 0; j < meshes.length; j++) {
        const m = meshes[j];
        m.setEnabled(false);
        m.visibility = 0;
      }
      pool.push(meshes);
    } else {
      for (let j = 0; j < meshes.length; j++)
        if (!meshes[j].isDisposed()) meshes[j].dispose(false, false);
    }
  };
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (!live.length) return;
    const now = clock();
    for (let i = live.length - 1; i >= 0; i--) {
      const fx = live[i];
      const dt = Math.min((now - fx.last) / 1000, 0.1);
      fx.last = now;
      const k = (now - fx.start) / 350;
      const core = fx.meshes[0];
      core.scaling.setAll(0.12 + k * 0.35);
      core.visibility = Math.max(0, 1 - k);
      for (let j = 1; j < fx.meshes.length; j++) {
        const s = fx.meshes[j];
        const v = IMPACT_SPARK_VELOCITIES[j - 1];
        s.position.addInPlaceFromFloats(v.x * dt, v.y * dt, v.z * dt);
        s.visibility = Math.max(0, 1 - k);
      }
      if (k >= 1) {
        recycle(fx.meshes);
        live.splice(i, 1);
      }
    }
  });
  return {
    meshes: () => live.flatMap((f) => f.meshes),
    /** Play a flash at ship-local (x, y), `heightM` above the deck floor top. */
    play(x: number, y: number, heightM: number) {
      if (!material) {
        material = new StandardMaterial("prefab-impact-flash", scene);
        material.disableLighting = true;
        material.emissiveColor = new Color3(0.45, 1, 0.55);
        material.diffuseColor = Color3.Black();
      }
      const py = FLOOR_TOP_M + heightM;
      const pz = -y;
      let meshes: AbstractMesh[] | undefined;
      while (pool.length) {
        const candidate = pool.pop()!;
        if (candidate.every((m) => !m.isDisposed())) {
          meshes = candidate;
          break;
        }
      }
      if (meshes) {
        const core = meshes[0];
        core.parent = shipRoot;
        core.position.set(x, py, pz);
        core.scaling.setAll(0.12);
        core.visibility = 1;
        core.setEnabled(true);
        for (let j = 1; j < meshes.length; j++) {
          const s = meshes[j];
          s.parent = shipRoot;
          s.position.set(x, py, pz);
          s.visibility = 1;
          s.setEnabled(true);
        }
      } else {
        const template = live.find(
          (f) => !f.meshes[0].isDisposed() && !f.meshes[1].isDisposed(),
        )?.meshes;
        const core = template
          ? template[0].clone("prefab-impact-core", shipRoot, true)!
          : CreateSphere(
              "prefab-impact-core",
              { diameter: 1, segments: 6 },
              scene,
            );
        core.parent = shipRoot;
        core.position.set(x, py, pz);
        core.scaling.setAll(0.12);
        meshes = [core];
        for (let i = 0; i < 6; i++) {
          const spark = template?.[1]
            ? template[1].clone("prefab-impact-spark", shipRoot, true)!
            : i > 0
              ? meshes[1].clone("prefab-impact-spark", shipRoot, true)!
              : CreateBox("prefab-impact-spark", { size: 0.035 }, scene);
          spark.parent = shipRoot;
          spark.position.set(x, py, pz);
          meshes.push(spark);
        }
        for (let j = 0; j < meshes.length; j++) {
          const m = meshes[j];
          m.material = material;
          m.isPickable = false;
          m.visibility = 1;
          m.setEnabled(true);
          setMeshRole(m, "effect");
        }
      }
      const now = clock();
      live.push({ meshes, start: now, last: now });
      return meshes;
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      for (const fx of live) for (const m of fx.meshes) m.dispose(false, false);
      live.length = 0;
      for (const rig of pool) for (const m of rig) m.dispose(false, false);
      pool.length = 0;
      material?.dispose();
    },
  };
}

type Box = { min: Vector3; max: Vector3 };
/** Plan-metre object box -> ship-root Babylon local box. */
function localBox(o: PrefabShipObject, origin: [number, number]): Box {
  const [ox, oy] = origin;
  return {
    min: new Vector3(-(o.max[1] - oy), o.min[2], -(o.max[0] - ox)),
    max: new Vector3(-(o.min[1] - oy), o.max[2], -(o.min[0] - ox)),
  };
}
/** Slab test; returns the entry distance along a unit ray or undefined. */
function rayBox(o: Vector3, d: Vector3, b: Box): number | undefined {
  let t0 = 0;
  let t1 = Infinity;
  {
    const inv = 1 / d.x;
    let a = (b.min.x - o.x) * inv;
    let c = (b.max.x - o.x) * inv;
    if (a > c) {
      const tmp = a;
      a = c;
      c = tmp;
    }
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, c);
    if (t1 < t0) return undefined;
  }
  {
    const inv = 1 / d.y;
    let a = (b.min.y - o.y) * inv;
    let c = (b.max.y - o.y) * inv;
    if (a > c) {
      const tmp = a;
      a = c;
      c = tmp;
    }
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, c);
    if (t1 < t0) return undefined;
  }
  {
    const inv = 1 / d.z;
    let a = (b.min.z - o.z) * inv;
    let c = (b.max.z - o.z) * inv;
    if (a > c) {
      const tmp = a;
      a = c;
      c = tmp;
    }
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, c);
    if (t1 < t0) return undefined;
  }
  return t0;
}

/** Whether an object is drawn (and so pickable/outlinable) in the deck or flight view. */
function inView(o: PrefabShipObject, deck: boolean) {
  return o.view === "both" || (o.view === "deck") === deck;
}

/** Source roles of an outlined object: placed parts, or the door frame for doors. */
const PART_ROLES: ReadonlySet<string> = new Set(["equipment"]);
const DOOR_ROLES: ReadonlySet<string> = new Set(["wall"]);

/** Ship-root-local triangle soups of the rendered ship meshes, cached per mesh (static). */
const shipTriangleCache = new WeakMap<
  Mesh,
  { positions: Float32Array; indices: IndicesArray }
>();
const batches = new WeakMap<TriangleSoup, TriangleSoup[]>();
/** The triangles of each placed thing in a merged mesh by themselves: what only touches
 * another thing does not hang together with it. Floor plates are left out, with their bolts. */
function batchesOf(mesh: Mesh, all: TriangleSoup) {
  let own = batches.get(all);
  if (!own) {
    const ranges = mesh.metadata?.authoredStudy?.placementRanges as
      { role?: string; indexStart: number; indexCount: number }[] | undefined;
    own = ranges?.length
      ? ranges
          .filter((range) => range.role !== "floor")
          .map(({ indexStart, indexCount }) => ({
            positions: all.positions,
            indices: Array.prototype.slice.call(
              all.indices,
              indexStart,
              indexStart + indexCount,
            ) as number[],
          }))
      : [all];
    batches.set(all, own);
  }
  return own;
}
/** Accepted furniture edits preserve batch identities but replace their geometry. */
export function invalidatePrefabShipTriangles(meshes: readonly Mesh[]) {
  for (const mesh of meshes) shipTriangleCache.delete(mesh);
}
function shipTriangles(mesh: Mesh, shipRoot: TransformNode) {
  let hit = shipTriangleCache.get(mesh);
  if (hit) return hit;
  const source = mesh.getVerticesData(VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  if (!source || !indices) return undefined;
  const toRoot = mesh
    .computeWorldMatrix(true)
    .multiply(Matrix.Invert(shipRoot.computeWorldMatrix(true)));
  const positions = new Float32Array(source.length);
  const v = new Vector3();
  for (let i = 0; i < source.length; i += 3) {
    Vector3.TransformCoordinatesFromFloatsToRef(
      source[i],
      source[i + 1],
      source[i + 2],
      toRoot,
      v,
    );
    positions[i] = v.x;
    positions[i + 1] = v.y;
    positions[i + 2] = v.z;
  }
  hit = { positions, indices };
  shipTriangleCache.set(mesh, hit);
  return hit;
}

/**
 * Boxes of the other objects drawn in the same view that own triangles inside `box`: smaller
 * overlapping boxes (ties by id). A triangle belongs to the smallest object box containing it, so
 * an outline never spills onto a neighbour whose geometry sits inside a larger object's box.
 */
export function outlineExclusions(
  objects: readonly { id: string; box: Box }[],
  id: string,
): Box[] {
  const volume = (b: Box) =>
    (b.max.x - b.min.x) * (b.max.y - b.min.y) * (b.max.z - b.min.z);
  const own = objects.find((o) => o.id === id);
  if (!own) return [];
  const size = volume(own.box);
  return objects
    .filter(
      (o) =>
        o.id !== id &&
        (volume(o.box) < size || (volume(o.box) === size && o.id < id)) &&
        o.box.min.x < own.box.max.x &&
        o.box.max.x > own.box.min.x &&
        o.box.min.y < own.box.max.y &&
        o.box.max.y > own.box.min.y &&
        o.box.min.z < own.box.max.z &&
        o.box.max.z > own.box.min.z,
    )
    .map((o) => o.box);
}

// Render batches already identify their placement. Follow those ranges even
// when their moving barrels extend outside the original pick volume.
function placedParts(meshes: Mesh[], id: string, drawnAs = id) {
  const names = new Set([id, drawnAs]);
  if (id.startsWith("mount:")) {
    names.add("propulsion:" + id.slice(6));
    names.add("core:" + id.slice(6));
  }
  const result: SelectedPiece[] = [];
  for (const mesh of meshes) {
    const access = mesh.metadata?.authoredAccessDoor;
    const aperture =
      access && (id === "door:" + access.id || id === "mount:" + access.id);
    const ranges = mesh.metadata?.authoredStudy?.placementRanges as
      { object: string; indexStart: number; indexCount: number }[] | undefined;
    if (!aperture && !ranges?.some((r) => names.has(r.object))) continue;
    const indices = mesh.getIndices();
    if (!indices || !mesh.isVerticesDataPresent("position")) continue;
    if (
      aperture ||
      (ranges!.every((r) => names.has(r.object)) &&
        ranges!.reduce((n, r) => n + r.indexCount, 0) === indices.length)
    ) {
      result.push({ mesh, vertices: indices });
      continue;
    }
    const vertices: number[] = [];
    for (const range of ranges!) {
      if (!names.has(range.object)) continue;
      const end = range.indexStart + range.indexCount;
      for (let i = range.indexStart; i < end; i++) vertices.push(indices[i]);
    }
    if (vertices.length) result.push({ mesh, vertices });
  }
  return result;
}
const portraits = new WeakMap<
  Mesh,
  ReturnType<typeof createComponentPreview>
>();
/** Pictures are taken from the bow side: turns that bring another side there. */
const FRONT_TURNS = { fore: 0, port: 1, aft: 2, starboard: 3 };
/** One mesh that follows some triangles of others, for an outline and a picture. */
export function followingProxy(
  scene: Scene,
  shipRoot: TransformNode,
  parts: SelectedPiece[],
  name: string,
  /** The side its picture shows; the bow side when nothing says so. */
  front: PrefabShipObject["front"] = "fore",
  outline?: Mesh[],
) {
  // Whole meshes can already draw their own mask, including their movement.
  // Only a selection cut from a larger batch needs a separate vertex buffer.
  const direct =
    outline &&
    parts.every(
      (p) =>
        !p.instance &&
        !p.mesh.hasThinInstances &&
        !p.mesh.hasInstances &&
        p.vertices === p.mesh.getIndices(),
    );
  const pose = selectionPose(parts, shipRoot, !direct);
  const proxy = new Mesh(name, scene);
  if (direct) outline.push(...parts.map((p) => p.mesh));
  else {
    const data = new VertexData();
    data.positions = pose.positions;
    data.indices = new Uint32Array(pose.positions.length / 3);
    for (let i = 0; i < data.indices.length; i++) data.indices[i] = i;
    data.applyToMesh(proxy, true);
  }
  const portrait = createComponentPreview(scene, pose, FRONT_TURNS[front]);
  portraits.set(proxy, portrait);
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (pose.update())
      proxy.updateVerticesData("position", pose.positions, true);
    portrait.changed();
  });
  proxy.onDisposeObservable.addOnce(() => {
    portrait.dispose();
    scene.onBeforeRenderObservable.remove(observer);
  });
  return hiddenProxy(proxy, shipRoot);
}
/** Never drawn itself, only its outline. */
export function hiddenProxy(proxy: Mesh, shipRoot: TransformNode) {
  proxy.parent = shipRoot;
  proxy.layerMask = 0;
  proxy.isPickable = false;
  setMeshRole(proxy, "effect");
  return proxy;
}
export const proxyPortrait = (mesh: Mesh) => portraits.get(mesh);
/**
 * Match the exact placement first, with spatial extraction for legacy batches
 * and a box only for geometry-free stand-ins. Never drawn in the main pass.
 */
export function objectProxyMesh(
  scene: Scene,
  shipRoot: TransformNode,
  viewRoot: TransformNode | undefined,
  box: { min: Vector3; max: Vector3 },
  name: string,
  /** Source roles the object is cut from (batch `roleRanges`); all triangles when omitted. */
  roles?: ReadonlySet<string>,
  /** Boxes owned by other objects (see outlineExclusions): their triangles are left out. */
  exclude: readonly Box[] = [],
  placementId?: string,
  look: Pick<PrefabShipObject, "drawnAs" | "front"> = {},
  outline?: Mesh[],
) {
  // Batches merge every role per material, so the object is cut out by containment: every
  // vertex within the box (plus a small tolerance) and the centroid strictly inside it. Large
  // floor, wall and hull faces that merely cross the box are left out.
  const inset = 0.015;
  const slack = 0.03;
  const lo = box.min.add(new Vector3(inset, inset, inset));
  const hi = box.max.subtract(new Vector3(inset, inset, inset));
  const outer = (i: number, p: ArrayLike<number>) =>
    p[i] < box.min.x - slack ||
    p[i] > box.max.x + slack ||
    p[i + 1] < box.min.y - slack ||
    p[i + 1] > box.max.y + slack ||
    p[i + 2] < box.min.z - slack ||
    p[i + 2] > box.max.z + slack;
  const sources = [
    ...(viewRoot?.getChildMeshes(false) ?? []),
    // What hangs in a rack belongs to its picture and outline.
    ...shipRoot
      .getChildMeshes(false)
      .filter(({ name }) => name.startsWith("ship-racks:")),
  ].filter(
    (mesh): mesh is Mesh =>
      mesh instanceof Mesh &&
      mesh.isEnabled() &&
      mesh.isVisible &&
      (mesh.layerMask !== 0 || inHelmBatch(mesh)) &&
      // The single lamps are there themselves, with their colour.
      !mesh.metadata?.lampJoin &&
      !mesh.hasThinInstances,
  );
  const parts = placementId
    ? placedParts(sources, placementId, look.drawnAs)
    : [];
  // A wall beside a door is drawn as part of the deck: its pieces are found by their place.
  if (!parts.length && placementId?.startsWith("socket:")) {
    const edge = new Vector3(slack, slack, slack),
      // Its foot is under the floor.
      low = box.min.subtract(edge).subtractFromFloats(0, FLOOR_TOP_M, 0),
      high = box.max.add(edge);
    for (const mesh of sources) {
      const tris = shipTriangles(mesh, shipRoot);
      if (!tris) continue;
      const vertices: number[] = [];
      for (const batch of batchesOf(mesh, tris)) {
        const { positions: p, indices } = batch,
          middle = (t: number, axis: number) =>
            (p[indices[t * 3]! * 3 + axis]! +
              p[indices[t * 3 + 1]! * 3 + axis]! +
              p[indices[t * 3 + 2]! * 3 + axis]!) /
            3,
          within = (min: Vector3, max: Vector3) => (t: number) => {
            const x = middle(t, 0),
              y = middle(t, 1),
              z = middle(t, 2);
            return (
              x > min.x &&
              x < max.x &&
              y > min.y &&
              y < max.y &&
              z > min.z &&
              z < max.z
            );
          },
          mine = wholePieces(batch, within(low, high));
        if (!mine.length) continue;
        const others = new Set(
          exclude.flatMap((e) =>
            wholePieces(batch, within(e.min.subtract(edge), e.max.add(edge))),
          ),
        );
        for (const t of mine)
          if (!others.has(t))
            for (let i = t * 3; i < t * 3 + 3; i++) vertices.push(indices[i]!);
      }
      if (vertices.length) parts.push({ mesh, vertices });
    }
  }
  // Older batches have no matching placement record.
  if (!parts.length)
    for (const mesh of sources) {
      const vertices: number[] = [];
      const tris = shipTriangles(mesh, shipRoot);
      if (!tris) continue;
      const p = tris.positions;
      const ind = tris.indices;
      const ranges = (
        mesh.metadata?.roleRanges as
          { role: string; first: number; count: number }[] | undefined
      )
        ?.filter((r) => !roles || roles.has(r.role))
        .map((r) => [r.first, r.first + r.count] as const) ?? [
        [0, ind.length] as const,
      ];
      for (const [from, to] of ranges)
        for (let t = from; t < to; t += 3) {
          const a = ind[t] * 3,
            b = ind[t + 1] * 3,
            c = ind[t + 2] * 3;
          const x = (p[a] + p[b] + p[c]) / 3;
          const y = (p[a + 1] + p[b + 1] + p[c + 1]) / 3;
          const z = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
          if (
            x < lo.x ||
            x > hi.x ||
            y < lo.y ||
            y > hi.y ||
            z < lo.z ||
            z > hi.z
          )
            continue;
          if (outer(a, p) || outer(b, p) || outer(c, p)) continue;
          if (
            exclude.some(
              (e) =>
                x > e.min.x &&
                x < e.max.x &&
                y > e.min.y &&
                y < e.max.y &&
                z > e.min.z &&
                z < e.max.z,
            )
          )
            continue;
          vertices.push(ind[t], ind[t + 1], ind[t + 2]);
        }
      if (vertices.length) parts.push({ mesh, vertices });
    }
  if (placementId?.startsWith("door:") || placementId?.startsWith("mount:")) {
    const id = placementId.slice(placementId.indexOf(":") + 1);
    for (const mesh of viewRoot?.getChildMeshes(false) ?? []) {
      if (!(mesh instanceof Mesh)) continue;
      const poses = doorInstancePoses(mesh, id);
      if (!poses) continue;
      const vertices = Array.from(mesh.getIndices()!);
      for (const pose of poses) parts.push({ mesh, vertices, ...pose });
    }
  }
  if (parts.length)
    return followingProxy(scene, shipRoot, parts, name, look.front, outline);
  const proxy = CreateBox(
    name,
    {
      width: box.max.x - box.min.x,
      height: box.max.y - box.min.y,
      depth: box.max.z - box.min.z,
    },
    scene,
  );
  proxy.position.copyFrom(box.min.add(box.max).scale(0.5));
  return hiddenProxy(proxy, shipRoot);
}

/** What is drawn of an object may stand this much out of its box, metres. */
const BOX_EDGE_M = 0.12;
const holds = ({ min, max }: Box, at: Vector3) =>
  at.x > min.x - BOX_EDGE_M &&
  at.x < max.x + BOX_EDGE_M &&
  at.y > min.y - BOX_EDGE_M &&
  at.y < max.y + BOX_EDGE_M &&
  at.z > min.z - BOX_EDGE_M &&
  at.z < max.z + BOX_EDGE_M;

/**
 * Object picking of a prefab ship's placed objects in the current view (deck cut-away:
 * modules, furniture, doors, hull-side parts; flight: exterior parts). Only the selected object gets an outline.
 */
/** Names what the cursor is on for the HUD. The ship and its production lines
 * each look for their own things, so nobody wipes out what the other found. */
export function markPointed(
  canvas: HTMLCanvasElement,
  before: string | undefined,
  id: string | undefined,
) {
  if (!canvas.dataset) return;
  if (id || (canvas.dataset.prefabObject ?? "") === (before ?? ""))
    canvas.dataset.prefabObject = id ?? "";
}

/** Minimum interval between hover picks on pointer movement (~20 Hz). */
export const HOVER_PICK_INTERVAL_MS = 50;

export function createPrefabObjectPicker(
  scene: Scene,
  canvas: HTMLCanvasElement,
  shipRoot: TransformNode,
  binding: PrefabShipBinding,
  isDeckView: () => boolean,
  /** Ship-local place an object stands at: false while a visitor is not shown its room. */
  isShown: (x: number, y: number, door: boolean) => boolean = () => true,
  asks: {
    /** The tooltip would show an action of this object under the cursor. */
    offers?(id: string): boolean;
    /** The room of what was selected has just been hidden. */
    onLost?(): void;
    /** True while the user is actively turning the camera. */
    isCameraTurning?(): boolean;
    /** True while a higher-priority picker (e.g. a screen glass) owns the pointer. */
    yieldsHover?(): boolean;
    /** Clock in ms for hover throttling (defaults to performance.now). */
    now?(): number;
  } = {},
) {
  const origin = prefabOrigin(binding.doc);
  const objects = prefabShipObjects(
    binding.doc,
    binding.catalog,
    binding.furnishings,
  ).map((o) => ({
    object: o,
    prefixedId: PREFAB_OBJECT_PREFIX + o.id,
    box: localBox(o, origin),
  }));
  const identity = Matrix.Identity();
  const inverse = new Matrix();
  const pickRay = Ray.Zero();
  const nearest = createIndexedPicker(scene);
  const localOrigin = Vector3.Zero();
  const localDir = Vector3.Zero();
  // Build a proxy only for the selected object, never on pointer movement.
  prepareComponentPreview(scene);
  const silhouette = createSeenOutline(scene);
  const sight = createSight(scene);
  const viewRootName = `prefab-ship:${binding.doc.id}`;
  const selected = (() => {
    let mesh: Mesh | undefined;
    return {
      show(id: string | undefined) {
        silhouette.select([]);
        mesh?.dispose();
        mesh = undefined;
        const hit = objects.find((o) => o.prefixedId === id);
        if (!hit) return;
        const viewRoot = shipRoot
          .getChildTransformNodes(false)
          .find((n) => n.name === viewRootName);
        const deck = isDeckView() || isWayfarerGameplay(binding.doc);
        const direct: Mesh[] = [];
        mesh = objectProxyMesh(
          scene,
          shipRoot,
          viewRoot,
          hit.box,
          "prefab-object-selected",
          hit.object.id.startsWith("door:") ? DOOR_ROLES : PART_ROLES,
          outlineExclusions(
            objects
              .filter((o) => inView(o.object, deck))
              .map((o) => ({ id: o.object.id, box: o.box })),
            hit.object.id,
          ),
          hit.object.id,
          hit.object,
          direct,
        );
        silhouette.select([direct.length ? direct : [mesh]], true);
      },
      portrait(refresh: () => void) {
        return mesh && portraits.get(mesh)?.read(refresh);
      },
      dispose() {
        silhouette.select([]);
        mesh?.dispose();
      },
    };
  })();
  const shown = ({ object, box }: (typeof objects)[number]) =>
    isShown(
      (box.min.x + box.max.x) / 2,
      -(box.min.z + box.max.z) / 2,
      object.id.startsWith("door:"),
    );
  let hoverId: string | undefined;
  let selectedId: string | undefined;
  let selectedDeck: boolean | undefined;
  let cachedRect:
    { left: number; top: number; width: number; height: number } | undefined;
  let rectRenderW = -1;
  let rectRenderH = -1;
  const invalidateRect = () => {
    cachedRect = undefined;
  };
  const resizeObserver =
    typeof ResizeObserver === "function" &&
    typeof Element === "function" &&
    canvas instanceof Element
      ? new ResizeObserver(invalidateRect)
      : undefined;
  resizeObserver?.observe(canvas);
  const hasWindow =
    typeof window !== "undefined" &&
    typeof window.addEventListener === "function";
  if (hasWindow) {
    window.addEventListener("resize", invalidateRect, { passive: true });
    window.addEventListener("scroll", invalidateRect, { passive: true });
  }
  const readRect = (renderW: number, renderH: number) => {
    if (!cachedRect || rectRenderW !== renderW || rectRenderH !== renderH) {
      const r = canvas.getBoundingClientRect();
      cachedRect = {
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
      };
      rectRenderW = renderW;
      rectRenderH = renderH;
    }
    return cachedRect;
  };
  function pickAt(
    clientX: number,
    clientY: number,
    maxDistance = Infinity,
    precise = false,
  ): string | undefined {
    const camera = scene.activeCamera;
    if (!camera) return;
    const engine = scene.getEngine();
    const renderW = engine.getRenderWidth();
    const renderH = engine.getRenderHeight();
    const rect = readRect(renderW, renderH);
    const scaling = engine.getHardwareScalingLevel();
    scene.createPickingRayToRef(
      ((clientX - rect.left) / rect.width) * renderW * scaling,
      ((clientY - rect.top) / rect.height) * renderH * scaling,
      identity,
      pickRay,
      camera,
    );
    shipRoot
      .computeWorldMatrix(!shipRoot.isSynchronized())
      .invertToRef(inverse);
    Vector3.TransformCoordinatesToRef(pickRay.origin, inverse, localOrigin);
    Vector3.TransformNormalToRef(pickRay.direction, inverse, localDir);
    localDir.normalize();
    const deck = isDeckView() || isWayfarerGameplay(binding.doc);
    if (!deck && precise) {
      // Only inspect triangles on clicks. An articulated barrel can extend
      // far outside its socket bounds. Match the live, transformed face.
      const hit = nearest(
        pickRay,
        (mesh) =>
          !!mesh.metadata?.authoredStudy?.placementRanges &&
          mesh.isEnabled() &&
          mesh.isVisible &&
          mesh.visibility > 0 &&
          (mesh.layerMask !== 0 || inHelmBatch(mesh)) &&
          mesh.isDescendantOf(shipRoot),
        maxDistance,
      );
      if (hit.pickedMesh && hit.distance < maxDistance) {
        const index = hit.faceId * 3;
        const range =
          hit.pickedMesh.metadata.authoredStudy.placementRanges.find(
            (r: { indexStart: number; indexCount: number }) =>
              index >= r.indexStart && index < r.indexStart + r.indexCount,
          );
        const id = range?.object?.replace(/^(propulsion|core):/, "mount:");
        const match = objects.find(
          (o) => o.object.id === id && inView(o.object, false),
        );
        if (match) return match.prefixedId;
      }
    }
    // Misses need no walk over the drawn meshes. For a possible hit the
    // first solid surface still decides, including walls and cutaways.
    let place: Vector3 | undefined;
    let bestT = maxDistance;
    let bestIndex = -1;
    for (let i = 0; i < objects.length; i++) {
      const entry = objects[i];
      if (!inView(entry.object, deck)) continue;
      const t = rayBox(localOrigin, localDir, entry.box);
      if (t === undefined || !(t < bestT)) continue;
      if (deck && !shown(entry)) continue;
      if (!place) {
        pickRay.direction.normalize();
        const surface = sight(pickRay.origin, pickRay.direction);
        if (!surface.mesh) return undefined;
        place = localOrigin.add(localDir.scale(surface.at));
      }
      if (!holds(entry.box, place)) continue;
      bestT = t;
      bestIndex = i;
    }
    return bestIndex >= 0 ? objects[bestIndex].prefixedId : undefined;
  }
  const hover = (id: string | undefined) => {
    if (id === hoverId) return;
    const before = hoverId;
    hoverId = id;
    // Hovered object id for assistive tooling and browser reviews (presentation only). The
    // HUD owns the canvas cursor and shows its themed "interact" pointer while this is set.
    markPointed(canvas, before, id);
  };
  const clock = asks.now ?? (() => performance.now());
  let lastHoverPickMs = -Infinity;
  let lastPickView: Float32Array | undefined;
  let lastCamera: unknown;
  let lastPointer: { x: number; y: number } | undefined;
  let underPointer: string | undefined;
  let pointerDirty = false;
  let rmbTurning = false;
  let wasTurning = false;
  const move = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    lastPointer = { x: event.clientX, y: event.clientY };
    // Pause hover picking and clear hover while turning with the right mouse button.
    if ((event.buttons & 2) !== 0) {
      rmbTurning = true;
      pointerDirty = false;
      hover(undefined);
      return;
    }
    rmbTurning = false;
    pointerDirty = true;
  };
  const up = (event: PointerEvent) => {
    if (event.button === 2 || (event.buttons & 2) === 0) rmbTurning = false;
  };
  const leave = () => {
    rmbTurning = false;
    lastPointer = undefined;
    pointerDirty = false;
    hover(undefined);
  };
  const viewChanged = (camera: {
    getViewMatrix(): { m: { readonly [index: number]: number } };
  }) => {
    const m = camera.getViewMatrix().m;
    if (lastCamera !== camera || !lastPickView) return true;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(lastPickView[i] - m[i]) > 1e-5) return true;
    }
    return false;
  };
  const snapshotView = (camera: {
    getViewMatrix(): { m: { readonly [index: number]: number } };
  }) => {
    const m = camera.getViewMatrix().m;
    lastCamera = camera;
    if (!lastPickView) lastPickView = new Float32Array(16);
    for (let i = 0; i < 16; i++) lastPickView[i] = m[i];
  };
  /** Hover picks run at most ~20 Hz (including when the camera moves under a
   * resting cursor) and pause while turning the camera with the mouse button;
   * clicks always pick immediately. */
  const frame = scene.onBeforeRenderObservable.add(() => {
    silhouette.update();
    const turning = rmbTurning || !!asks.isCameraTurning?.();
    if (turning) {
      hover(undefined);
      pointerDirty = false;
      wasTurning = true;
      return;
    }
    if (wasTurning) {
      wasTurning = false;
      if (lastPointer) pointerDirty = true;
    }
    if (asks.yieldsHover?.()) {
      hover(undefined);
      return;
    }
    if (!lastPointer) return;
    const camera = scene.activeCamera;
    if (!camera) return;
    if (!pointerDirty && !viewChanged(camera)) {
      // Changing device or raising a weapon may change the offer without moving the mouse.
      hover(
        underPointer && (asks.offers?.(underPointer) ?? true)
          ? underPointer
          : undefined,
      );
      return;
    }
    const nowMs = clock();
    if (nowMs - lastHoverPickMs < HOVER_PICK_INTERVAL_MS) return;
    lastHoverPickMs = nowMs;
    pointerDirty = false;
    snapshotView(camera);
    const id = pickAt(lastPointer.x, lastPointer.y);
    underPointer = id;
    hover(id && (asks.offers?.(id) ?? true) ? id : undefined);
  });
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointerleave", leave);
  canvas.addEventListener("pointercancel", leave);
  return {
    outlinePreview: silhouette.preview,
    pick: (event: { clientX: number; clientY: number }, maxDistance?: number) =>
      pickAt(event.clientX, event.clientY, maxDistance, true),
    select(id: string | undefined) {
      if (id === selectedId && (!id || isDeckView() === selectedDeck)) return;
      selectedDeck = isDeckView();
      const hit = objects.find((o) => o.prefixedId === id);
      if (hit && selectedDeck && !shown(hit)) id = undefined;
      selectedId = id?.startsWith(PREFAB_OBJECT_PREFIX) ? id : undefined;
      selected.show(selectedId);
    },
    /** Drop the outline of an object whose room has just been hidden. */
    refreshSelection() {
      const hit = objects.find((o) => o.prefixedId === selectedId);
      if (!hit || !selectedDeck || shown(hit)) return;
      selectedId = undefined;
      selected.show(undefined);
      asks.onLost?.();
    },
    preview(id: string, refresh: () => void) {
      return id === selectedId ? selected.portrait(refresh) : undefined;
    },
    /** Its box in the frame of the ship, in scene axes. */
    bounds(id: string): ObjectBounds | undefined {
      const box = objects.find((o) => o.prefixedId === id)?.box;
      return (
        box && {
          min: [box.min.x, box.min.y, box.min.z],
          max: [box.max.x, box.max.y, box.max.z],
        }
      );
    },
    /** For review harnesses: screen-independent selection by plan object id. */
    objectIds: () => objects.map((o) => o.prefixedId),
    dispose() {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("pointercancel", leave);
      resizeObserver?.disconnect();
      if (hasWindow) {
        window.removeEventListener("resize", invalidateRect);
        window.removeEventListener("scroll", invalidateRect);
      }
      scene.onBeforeRenderObservable.remove(frame);
      selected.dispose();
      silhouette.dispose();
    },
  };
}
export type PrefabObjectPicker = ReturnType<typeof createPrefabObjectPicker>;
