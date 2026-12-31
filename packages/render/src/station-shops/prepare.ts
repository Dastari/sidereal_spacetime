import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { buildShadersAhead, framePassed } from "../mesh-readiness";
import { shaderSample } from "../shader-keeping";
import { createCompactMesh } from "../compact-geometry";
import { canReadPackedLight } from "../packed-light";
import { dress, type Finishes } from "./bake";

const NAME = "shop-paint-sample";

/** What the two paints are drawn with: goods alone and in copies, or a real rig for a moving person.
 * WebGPU has a pipeline for each layout, so the triangles of the goods are packed as the goods are. */
export function shopPaintSamples(
  scene: Scene,
  finishes: Finishes,
  skeleton?: Skeleton,
): Mesh[] {
  const triangle = new VertexData();
  triangle.positions = [0, 0, 0, 1, 0, 0, 0, 0, 1];
  triangle.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0];
  triangle.colors = new Array(12).fill(1);
  triangle.indices = [0, 1, 2];
  return [finishes.lit, finishes.glow].flatMap((finish) => {
    const metadata = (finish.metadata ??= {});
    if (typeof metadata === "object")
      (metadata as Record<string, unknown>).rests = true;
    return (skeleton ? [false] : [true, false]).map((copied) => {
      const mesh = skeleton
        ? shaderSample(scene, NAME, finish, {
            position: 3,
            normal: 3,
            color: 4,
            matricesIndices: 4,
            matricesWeights: 4,
          })
        : createCompactMesh(NAME, scene, triangle, {
            light: canReadPackedLight(finish) ? "pack" : undefined,
          });
      mesh.material = finish;
      mesh.setEnabled(false);
      dress(mesh);
      mesh._resyncLightSources();
      if (skeleton) mesh.skeleton = skeleton;
      if (copied) mesh.createInstance(NAME).setEnabled(false);
      return mesh;
    });
  });
}

/** The paints on a moving person. Only their shaders: the clothes have other layouts than this triangle. */
export async function preparePersonPaints(
  scene: Scene,
  finishes: Finishes,
  current: () => boolean,
  skeleton: Skeleton,
) {
  const samples = shopPaintSamples(scene, finishes, skeleton);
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
