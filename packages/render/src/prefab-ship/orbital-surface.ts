import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";

// Select a stable atlas offset from the physical socket, independent of array order.
// Long or curved panels can cross several cells. The atlas wraps at its perimeter.
export function panelUV(
  uvs: readonly number[],
  matrix: readonly (readonly number[])[],
) {
  const hash =
    Math.imul(Math.round(matrix[0][3] * 16), 73856093) ^
    Math.imul(Math.round(matrix[1][3] * 16), 19349663) ^
    Math.imul(Math.round(matrix[2][3] * 16), 83492791);
  const index = (hash ^ (hash >>> 12)) & 15;
  const x = index & 3,
    y = index >>> 2;
  return uvs.map((v, i) => ((i % 2 ? y : x) + (v - 0.5) * 0.9375 + 0.5) * 0.25);
}

const pools = new WeakMap<Scene, WeakMap<Uint8Array, RawTexture[]>>();
/** One immutable mip chain per channel per local revision. Scene owns the textures. */
export function orbitalSurface(scene: Scene, maps: Uint8Array) {
  const stride = 512 * 512 * 4;
  if (maps.length !== stride * 3) throw Error("Invalid coating atlas");
  let pool = pools.get(scene);
  if (!pool) pools.set(scene, (pool = new WeakMap()));
  let textures = pool.get(maps);
  if (!textures) {
    textures = ["pigment", "occlusion-roughness-metal", "normal-height"].map(
      (name, i) => {
        const t = RawTexture.CreateRGBATexture(
          maps.subarray(i * stride, (i + 1) * stride),
          512,
          512,
          scene,
          true,
          false,
          Texture.TRILINEAR_SAMPLINGMODE,
        );
        t.name = "Orbital/" + name;
        t.gammaSpace = false;
        t.anisotropicFilteringLevel = 4;
        return t;
      },
    );
    pool.set(maps, textures);
  }
  const [paint, orm, relief] = textures;
  return (mesh: Mesh, m: PBRMaterial) => {
    if (
      !mesh.isVerticesDataPresent("uv") ||
      m.albedoTexture ||
      m.bumpTexture ||
      m.metallicTexture ||
      ![
        "primary",
        "secondary",
        "deck",
        "trim",
        "accent",
        "wall_dark",
        "deck_dark",
      ].includes(m.name)
    )
      return;
    m.albedoTexture = paint;
    m.metallicTexture = orm;
    m.useAmbientOcclusionFromMetallicTextureRed = true;
    m.useRoughnessFromMetallicTextureAlpha = false;
    m.useRoughnessFromMetallicTextureGreen = true;
    m.useMetallnessFromMetallicTextureBlue = true;
    m.metallic = 1;
    m.roughness = 1;
    m.bumpTexture = relief;
    m.useParallax = true;
    m.parallaxScaleBias = 0.009;
  };
}
