import type { Scene } from "@babylonjs/core/scene";
import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  starLook,
  type StarSort,
  type StarTraits,
} from "@sidereal/content/stars";
import { enqueueWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { createReviewedUploadLifetime } from "./reviewed-native/upload-lifetime";
import { createBlackHole, LENS_REACH } from "./stellar-black-hole";
import {
  BEAM_LENGTH,
  createNeutronStar,
  NEUTRON_REACH,
} from "./stellar-neutron";
import type { StarSky } from "./stellar-parts";
import { CORONA_REACH, createSun } from "./stellar-sun";

/** How far each kind is seen from its middle, in radii: what lies outside the picture is not drawn. */
export const STAR_ENVELOPE: Record<StarSort, number> = {
  sun: CORONA_REACH,
  "black-hole": LENS_REACH,
  neutron: NEUTRON_REACH,
  pulsar: BEAM_LENGTH,
};
/** The one light of a system comes from its star and has the star's colour. How strong it is belongs to
 * the scene. Both places are already relative to the drawn origin. */
export function orientStellarLight(
  light: DirectionalLight,
  star: Vector3,
  target: Vector3,
  appearance?: string,
  traits?: StarTraits,
) {
  const direction = target.subtract(star);
  if (direction.lengthSquared() > 1e-8)
    light.direction.copyFrom(direction.normalize());
  const look = starLook(appearance, traits);
  if (look) Color3.FromArrayToRef(look.light, 0, light.diffuse);
}
/** A star, compiled before it is shown. The root is disabled until its owner enables it. */
export async function createStarRuntime(
  scene: Scene,
  options: {
    bodyId: string;
    appearance: string;
    traits?: StarTraits;
    radius: number;
    seed: number;
    signal: AbortSignal;
    /** For what bends the sky behind it. */
    sky?: StarSky;
  },
) {
  const { bodyId, radius, signal } = options,
    // Two stars with the same number still have a face of their own.
    seed = [...bodyId].reduce(
      (n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) | 0,
      options.seed,
    ),
    look = starLook(options.appearance, options.traits);
  if (!look) throw Error(`No star looks like ${options.appearance}`);
  const root = new TransformNode(`star:${bodyId}`, scene),
    lifetime = createReviewedUploadLifetime(),
    part = (
      look.sort === "sun"
        ? createSun
        : look.sort === "black-hole"
          ? createBlackHole
          : createNeutronStar
    )(scene, `star:${bodyId}`, look, { radius, seed, sky: options.sky }),
    eye = new Vector3();
  root.metadata = { role: "environment", bodyId, celestialKind: "star" };
  root.setEnabled(false);
  root.scaling.setAll(radius);
  part.root.parent = root;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener("abort", dispose);
    scene.onDisposeObservable.remove(ended);
    lifetime.dispose();
    root.dispose(false, false);
    for (const material of part.materials) material.dispose();
  };
  const ended = scene.onDisposeObservable.add(dispose);
  signal.addEventListener("abort", dispose, { once: true });
  /** `turned`: the clock of what turns, which stands still for a player who wants a calm picture. */
  const update = (
    time: number,
    camera: Vector3,
    projected: number,
    turned = time,
  ) => {
    if (disposed) return;
    camera.subtractToRef(root.position, eye).scaleInPlace(1 / radius);
    part.update(time, eye, projected, turned);
  };
  try {
    if (signal.aborted) throw Error("Star load cancelled");
    for (const mesh of part.meshes) {
      mesh.parent ??= root;
      mesh.isPickable = false;
      const partId = `${bodyId}:${mesh.name.split(":").pop()}`;
      mesh.metadata = {
        role: mesh.material!.needAlphaBlending() ? "effect" : "environment",
        ...{ bodyId, celestialKind: "star", partId },
        trianglePlacementRanges: [
          {
            ...{ firstTriangle: 0, partId },
            triangleCount: mesh.getTotalIndices() / 3,
          },
        ],
      };
    }
    update(0, new Vector3(0, radius * 6, 0), 200);
    for (const mesh of part.meshes) {
      await lifetime.wait(mesh.material!.forceCompilationAsync(mesh));
      enqueueWebGPUPipelinePrewarm(scene, mesh, "planet-arrival");
    }
    if (disposed || signal.aborted) throw Error("Star load cancelled");
    return { root, look, meshes: part.meshes, update, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
