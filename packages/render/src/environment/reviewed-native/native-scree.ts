import type { ReviewedComposerInput } from "./reviewed-composer-input";

/**
 * Redirect triangles wholly inside a planet's opaque core to small outcrops.
 * A triangle whose three vertices lie inside the inscribed ball stays there
 * by convexity, even on a curved chart. Keep straddling faces, UV seams,
 * normals and material assignments untouched. The input kit is shared across
 * levels and diagnostic renders and must remain immutable.
 */
export function exposedRelief(
  kit: ReviewedComposerInput,
  buriedBelow: (name: string) => number | undefined,
): ReviewedComposerInput {
  return {
    ...kit,
    variants: kit.variants.map((mesh) => {
      const limit = buriedBelow(mesh.name);
      if (limit === undefined) return mesh;
      const indices: number[] = [];
      const triangleMaterials: number[] = [];
      const p = mesh.positions;
      const src = mesh.indices;
      for (let i = 0; i < src.length; i += 3) {
        const a = src[i],
          b = src[i + 1],
          c = src[i + 2];
        if (
          p[3 * a + 2] <= limit &&
          p[3 * b + 2] <= limit &&
          p[3 * c + 2] <= limit
        )
          continue;
        indices.push(a, b, c);
        triangleMaterials.push(mesh.triangleMaterials[i / 3]);
      }
      return { ...mesh, indices, triangleMaterials };
    }),
  };
}
