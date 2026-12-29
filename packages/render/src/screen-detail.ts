import { qualityOf } from "./quality-presets";
/**
 * Near or far version of a thing by its size on the screen, not by the place of
 * the player: the deck camera looks at a whole room from one height, so all of
 * it is equally small until the player zooms in.
 */
import type { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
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

/** Asks before each picture; tells when the answer for the mesh changes. */
export function watchDetail(
  scene: Scene,
  mesh: Mesh,
  change: (near: boolean) => void,
  shown = () => mesh.isEnabled(),
) {
  let near: boolean | undefined;
  const middle = new Vector3();
  const watch = scene.onBeforeActiveMeshesEvaluationObservable.add(() => {
    if (!shown() || !scene.activeCamera) return;
    const { centerWorld, extendSizeWorld } = mesh.getBoundingInfo().boundingBox,
      eye = scene.activeCamera.globalPosition;
    // To the nearest place of its box, for one mesh can be a whole room.
    middle.copyFrom(eye).subtractInPlace(centerWorld);
    const away = Math.hypot(
      ...(["x", "y", "z"] as const).map((k) =>
        Math.max(0, Math.abs(middle[k]) - extendSizeWorld[k]),
      ),
    );
    const now = showsNear(dotsPerMetre(scene, away), near);
    if (now === near) return;
    near = now;
    change(now);
  });
  mesh.onDisposeObservable.addOnce(() => {
    scene.onBeforeActiveMeshesEvaluationObservable.remove(watch);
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
export async function makeFarForJoining(mesh: Mesh, triangles: number) {
  const far = await plainerVersion(pointsOf(mesh), triangles);
  // Less than a third saved is not worth a second version.
  if (far && far.indices!.length * 1.5 < mesh.getTotalIndices())
    plainer.set(mesh, far);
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
