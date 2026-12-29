import { setCompactColors } from "../compact-geometry";
import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";

const gameplay = new WeakSet<Scene>();
export function configureShipBatches(scene: Scene, params?: URLSearchParams) {
  if (params?.get("shipBatch") !== "off") gameplay.add(scene);
}
export const shipBatchesEnabled = (scene: Scene) => gameplay.has(scene);

export interface PaintSpan {
  start: number;
  name: string;
  colour: readonly number[];
  /** The model it belongs to. */
  piece?: string;
  /** Row of the shared finish table (ship-finishes.ts). */
  finish?: number;
}

/** The row travels in the fourth channel of the vertex colour. 1 is the material's own finish. */
export const finishAlpha = (row = 0) => 1 - row / 16;

/** Opaque, unlit by itself and without a picture of its own. */
export const plainSurface = (material: PBRMaterial) =>
  !(
    material.alpha !== 1 ||
    material.needAlphaBlending() ||
    material.needAlphaTesting() ||
    material.emissiveColor.r ||
    material.emissiveColor.g ||
    material.emissiveColor.b ||
    material
      .getActiveTextures()
      .some(
        (t) =>
          t !== material.getScene().environmentTexture &&
          t !== material.reflectionTexture,
      ) ||
    material.subSurface.isRefractionEnabled
  );

/** Accept only known opaque paint, with identical surface response. Coated
 * pieces receive the same orbital finish after assembly. Keep their UVs. */
export function paintFamily(
  material: PBRMaterial,
  coated: boolean,
  /** This surface is painted by its name and its model (ship-component-paint.ts). */
  named = false,
) {
  const slot = material.name.replace(/~[^~]+$/, "");
  const known =
    /^(primary|secondary|trim|deck|deck_dark|wall_dark|dark|accent)$/.test(
      slot,
    );
  if ((!known && !named) || !plainSurface(material)) return;
  const finish = coated && known && slot !== "dark";
  return JSON.stringify([
    "paint",
    coated,
    finish,
    material.backFaceCulling,
    material.twoSidedLighting,
    material.transparencyMode,
    material.alphaMode,
    material.unlit,
    material.environmentIntensity,
    material.directIntensity,
    // The settings of a coat that is off make no difference.
    material.clearCoat.isEnabled && [
      material.clearCoat.intensity,
      material.clearCoat.roughness,
    ],
    finish ? null : material.metallic,
    finish ? null : material.roughness,
  ]);
}

/** Vertex ranges are disjoint because each placed primitive is appended in
 * order. Theme updates never modify shared source materials or picking IDs. */
export function tintShipPaint(
  mesh: Mesh,
  colour: (name: string, piece?: string) => readonly number[] | undefined,
) {
  const surface = mesh.metadata?.surface as
    { ship: { tint(m: Mesh, c: typeof colour): void } } | undefined;
  if (surface) {
    surface.ship.tint(mesh, colour);
    return true;
  }
  const spans = mesh.metadata?.paintSpans as PaintSpan[] | undefined;
  if (!spans) return false;
  const count = mesh.getTotalVertices(),
    values = new Float32Array(4 * count);
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i],
      end = spans[i + 1]?.start ?? count;
    const [r, g, b] = colour(span.name, span.piece) ?? span.colour;
    for (let j = span.start * 4; j < end * 4; j += 4) {
      values[j] = r;
      values[j + 1] = g;
      values[j + 2] = b;
      values[j + 3] = finishAlpha(span.finish);
    }
  }
  setCompactColors(mesh, values);
  return true;
}
