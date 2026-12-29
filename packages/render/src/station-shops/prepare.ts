import type { Scene } from "@babylonjs/core/scene";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { buildShadersAhead, framePassed } from "../mesh-readiness";
import { shaderSample } from "../shader-keeping";
import { dress, type Finishes } from "./bake";

/** The same two paints cover the things on the shelves and the people.
 * Goods draw alone or in copies. A moving person has a real rig instead.
 * Only ask for effects: these triangles do not have the final vertex layout. */
export async function prepareShopPaints(
  scene: Scene,
  finishes: Finishes,
  current: () => boolean,
  skeleton?: Skeleton,
) {
  for (const finish of [finishes.lit, finishes.glow]) {
    const metadata = (finish.metadata ??= {});
    if (typeof metadata === "object")
      (metadata as Record<string, unknown>).rests = true;
  }
  const samples = [];
  for (const finish of [finishes.lit, finishes.glow]) {
    for (const copied of skeleton ? [false] : [true, false]) {
      const mesh = shaderSample(scene, "shop-paint-sample", finish, {
        position: 3,
        normal: 3,
        color: 4,
        ...(skeleton ? { matricesIndices: 4, matricesWeights: 4 } : {}),
      });
      dress(mesh);
      mesh._resyncLightSources();
      if (skeleton) mesh.skeleton = skeleton;
      if (copied) mesh.createInstance(mesh.name).setEnabled(false);
      samples.push(mesh);
    }
  }
  try {
    await buildShadersAhead(
      samples,
      () => framePassed(scene),
      current,
      false,
      false,
      "background",
    );
  } finally {
    for (const mesh of samples) mesh.dispose();
  }
}
