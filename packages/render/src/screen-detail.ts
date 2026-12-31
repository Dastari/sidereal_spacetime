import { qualityOf } from "./quality-presets";
/**
 * Near or far version of a thing by its size on the screen, not by the place of
 * the player: the deck camera looks at a whole room from one height, so all of
 * it is equally small until the player zooms in.
 */
import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { pointsOf, replacePoints } from "./compact-geometry";
import { loadSimplifier, simplifyAttributeMesh } from "./mesh-simplify";

export { loadSimplifier };

/** Above this many dots for a metre the near version shows. The game starts at 45
 * on a screen of 1080 lines and ends at 270. */
export const NEAR_DOTS_PER_M = 80;
/** What is near stays near a little longer, so nothing flickers at the edge. */
const KEEP = 0.9;

export const showsNear = (dotsPerM: number, was = false) =>
  dotsPerM > NEAR_DOTS_PER_M * (was ? KEEP : 1);

/** Dots of the screen for a metre, this far from the camera. */
export function dotsPerMetre(scene: Scene, distanceM: number) {
  const camera = scene.activeCamera;
  if (!camera) return Infinity;
  return (
    (qualityOf(scene).models * scene.getEngine().getRenderHeight()) /
    (2 * Math.max(0.1, distanceM) * Math.tan(camera.fov / 2))
  );
}

type DetailWatch = {
  mesh: Mesh;
  change: (near: boolean) => void;
  shown: () => boolean;
  near: boolean | undefined;
  active: boolean;
};
type SceneDetailHub = {
  entries: DetailWatch[];
  iterating: boolean;
  needsCompact: boolean;
  observer: ReturnType<
    Scene["onBeforeActiveMeshesEvaluationObservable"]["add"]
  >;
};
const detailHubs = new WeakMap<Scene, SceneDetailHub>();

function sceneDetailHub(scene: Scene): SceneDetailHub {
  let hub = detailHubs.get(scene);
  if (hub) return hub;
  const entries: DetailWatch[] = [];
  const state: SceneDetailHub = {
    entries,
    iterating: false,
    needsCompact: false,
    observer: null as never,
  };
  state.observer = scene.onBeforeActiveMeshesEvaluationObservable.add(() => {
    const camera = scene.activeCamera;
    if (!camera || !entries.length) return;
    const eye = camera.globalPosition;
    const ex = eye.x,
      ey = eye.y,
      ez = eye.z;
    const scale =
      (qualityOf(scene).models * scene.getEngine().getRenderHeight()) /
      (2 * Math.tan(camera.fov / 2));
    state.iterating = true;
    try {
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i]!;
        if (!e.active || !e.shown()) continue;
        const { centerWorld, extendSizeWorld } =
          e.mesh.getBoundingInfo().boundingBox;
        const dx = Math.max(
          0,
          Math.abs(ex - centerWorld.x) - extendSizeWorld.x,
        );
        const dy = Math.max(
          0,
          Math.abs(ey - centerWorld.y) - extendSizeWorld.y,
        );
        const dz = Math.max(
          0,
          Math.abs(ez - centerWorld.z) - extendSizeWorld.z,
        );
        const away = Math.max(0.1, Math.hypot(dx, dy, dz));
        const now = showsNear(scale / away, e.near);
        if (now === e.near) continue;
        e.near = now;
        e.change(now);
      }
    } finally {
      state.iterating = false;
      if (state.needsCompact) {
        state.needsCompact = false;
        let w = 0;
        for (let i = 0; i < entries.length; i++) {
          const e = entries[i]!;
          if (e.active) entries[w++] = e;
        }
        entries.length = w;
      }
    }
  });
  hub = state;
  detailHubs.set(scene, hub);
  scene.onDisposeObservable.addOnce(() => {
    entries.length = 0;
    detailHubs.delete(scene);
  });
  return hub;
}

/** Asks before each picture; tells when the answer for the mesh changes. */
export function watchDetail(
  scene: Scene,
  mesh: Mesh,
  change: (near: boolean) => void,
  shown = () => mesh.isEnabled(),
) {
  const hub = sceneDetailHub(scene);
  const entry: DetailWatch = {
    mesh,
    change,
    shown,
    near: undefined,
    active: true,
  };
  hub.entries.push(entry);
  mesh.onDisposeObservable.addOnce(() => {
    entry.active = false;
    if (hub.iterating) {
      hub.needsCompact = true;
      return;
    }
    const idx = hub.entries.indexOf(entry);
    if (idx >= 0) {
      const last = hub.entries.pop()!;
      if (idx < hub.entries.length) hub.entries[idx] = last;
    }
  });
}

const nearParts = new WeakMap<Mesh, { vertices: number; indices: number }>();
/** How much of the buffers of a mesh is its near version, when a far one lies behind it. */
export const nearPartOf = (mesh: Mesh) => nearParts.get(mesh);

/**
 * Wires near/far submesh ranges on a mesh whose buffers already contain
 * `[near..., far...]`, avoiding an extra unpack + merge + repack + GPU upload.
 */
export function attachPrebuiltFarVersion(
  mesh: Mesh,
  nearVertices: number,
  nearIndices: number,
  minimum: Vector3,
  maximum: Vector3,
) {
  const total = mesh.getTotalVertices(),
    ranges = {
      near: [0, nearVertices, 0, nearIndices],
      far: [
        nearVertices,
        total - nearVertices,
        nearIndices,
        mesh.getTotalIndices() - nearIndices,
      ],
    } as const;
  const show = (which: "near" | "far") => {
    const part = mesh.subMeshes[0]!;
    [part.verticesStart, part.verticesCount, part.indexStart, part.indexCount] =
      ranges[which];
  };
  nearParts.set(mesh, { vertices: nearVertices, indices: nearIndices });
  // The size of the thing is that of its near version.
  mesh.buildBoundingInfo(minimum, maximum);
  show("near");
  watchDetail(mesh.getScene(), mesh, (close) => show(close ? "near" : "far"));
}

/** Adds the far version to a mesh of one part. Both lie in the same buffers and
 * only the range that is drawn changes, so copies, picking and paint stay one. */
export function addFarVersion(mesh: Mesh, far: VertexData) {
  const near = pointsOf(mesh),
    vertices = mesh.getTotalVertices(),
    indices = near.indices!.length,
    { minimum, maximum } = mesh.getBoundingInfo();
  replacePoints(mesh, near.merge(far, true));
  attachPrebuiltFarVersion(mesh, vertices, indices, minimum, maximum);
}

const plainer = new WeakMap<Mesh, VertexData>();
/** The far version of a thing that is joined with others into one mesh: that mesh shows it, see
 * `createInsetNativeBatches`. By itself the thing stays as it is. */
export const farOfJoined = (mesh: Mesh) => plainer.get(mesh);
/** Attaches a precomputed far version (e.g. from the people worker) for joining. */
export function attachFarForJoining(mesh: Mesh, far: VertexData) {
  if (far.indices && far.indices.length * 1.5 < mesh.getTotalIndices())
    plainer.set(mesh, far);
}
export async function makeFarForJoining(mesh: Mesh, triangles: number) {
  const far = await plainerVersion(pointsOf(mesh), triangles);
  // Less than a third saved is not worth a second version.
  if (far) attachFarForJoining(mesh, far);
}

/** A far version made on the spot, for things that are put together in the game.
 * Undefined where that is not possible; the near version then stays. */
export async function plainerVersion(data: VertexData, triangles: number) {
  const tool = await loadSimplifier(),
    { positions, normals, colors, indices } = data;
  if (!tool || !positions || !normals || !colors || !indices) return undefined;
  const wanted = Math.round(triangles) * 3;
  const simplified = simplifyAttributeMesh(
    tool,
    indices,
    positions,
    normals,
    colors,
    wanted,
  );
  if (!simplified) return undefined;
  const far = new VertexData();
  far.positions = simplified.positions;
  far.normals = simplified.normals;
  far.colors = simplified.colors;
  far.indices = simplified.indices;
  return far;
}
