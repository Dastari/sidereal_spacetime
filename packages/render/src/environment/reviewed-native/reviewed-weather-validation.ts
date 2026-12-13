import {
  MODERN_NATIVE_PLANET_LIMITS,
  validateModernNativeMaterial,
  validateModernNativePayloadBytes,
  type ModernNativeMaterial,
} from "../modern-native-planet-schema";
import type { ReviewedComposerInput } from "./reviewed-composer-input";
export type ReviewedWeatherKit = ReviewedComposerInput & {
  readonly layout: string;
  readonly materials: readonly ModernNativeMaterial[];
};
function isFloatBuffer(
  value: unknown,
): value is readonly number[] | Float64Array {
  return Array.isArray(value) || value instanceof Float64Array;
}
function isUintBuffer(
  value: unknown,
): value is readonly number[] | Uint32Array {
  return Array.isArray(value) || value instanceof Uint32Array;
}
function allFinite(values: readonly number[] | Float64Array): boolean {
  for (let j = 0; j < values.length; j++)
    if (!Number.isFinite(values[j])) return false;
  return true;
}
function allBoundedUints(
  values: readonly number[] | Uint32Array,
  limit: number,
): boolean {
  if (values instanceof Uint32Array) {
    for (let j = 0; j < values.length; j++)
      if (values[j] >= limit) return false;
    return true;
  }
  for (let j = 0; j < values.length; j++) {
    const x = values[j];
    if (!Number.isSafeInteger(x) || x < 0 || x >= limit) return false;
  }
  return true;
}
/** Cloud r002 intentionally has geometry-only channels; toxic fog requires native UV/normals. */
export function validateReviewedWeather(
  value: unknown,
  bytes: number,
): ReviewedWeatherKit {
  validateModernNativePayloadBytes(bytes);
  const kit = value as ReviewedWeatherKit;
  if (
    !kit ||
    kit.schema !== "sidereal.native-planet-kit.v1" ||
    !["cloud-banks", "toxic-fog-banks"].includes(kit.layout)
  )
    throw new Error("Invalid reviewed weather layout");
  if (
    !Array.isArray(kit.materials) ||
    !kit.materials.length ||
    kit.materials.length > MODERN_NATIVE_PLANET_LIMITS.materials
  )
    throw new Error("Invalid weather materials");
  kit.materials.forEach(validateModernNativeMaterial);
  if (
    !Array.isArray(kit.variants) ||
    !kit.variants.length ||
    kit.variants.length > MODERN_NATIVE_PLANET_LIMITS.variants
  )
    throw new Error("Invalid weather variants");
  let vertices = 0,
    triangles = 0;
  const names = new Set<string>();
  for (const v of kit.variants) {
    if (!v || typeof v.name !== "string" || names.has(v.name))
      throw new Error("Invalid weather variant identity");
    names.add(v.name);
    const {
      positions: p,
      indices: i,
      triangleMaterials: m,
      normals: n,
      uvs: u,
    } = v;
    if (
      !isFloatBuffer(p) ||
      !p.length ||
      p.length % 3 ||
      !isUintBuffer(i) ||
      !i.length ||
      i.length % 3 ||
      !isUintBuffer(m) ||
      m.length !== i.length / 3
    )
      throw new Error("Invalid weather geometry");
    vertices += p.length / 3;
    triangles += i.length / 3;
    if (
      vertices > MODERN_NATIVE_PLANET_LIMITS.vertices ||
      triangles > MODERN_NATIVE_PLANET_LIMITS.triangles
    )
      throw new Error("Weather geometry budget");
    if (
      !allFinite(p) ||
      !allBoundedUints(i, p.length / 3) ||
      !allBoundedUints(m, kit.materials.length)
    )
      throw new Error("Invalid weather attributes");
    if (
      (n !== undefined &&
        (!isFloatBuffer(n) || n.length !== p.length || !allFinite(n))) ||
      (u !== undefined &&
        (!isFloatBuffer(u) || u.length !== (p.length / 3) * 2 || !allFinite(u)))
    )
      throw new Error("Invalid weather optical attributes");
    if (n)
      for (let j = 0; j < n.length; j += 3)
        if (n[j] === 0 && n[j + 1] === 0 && n[j + 2] === 0)
          throw new Error("Zero weather normal");
    if (kit.layout === "toxic-fog-banks" && (!n || !u))
      throw new Error("Fog requires authored optical attributes");
  }
  return kit;
}
