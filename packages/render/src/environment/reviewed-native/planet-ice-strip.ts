import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";

export const fullIceCopyScenes = new WeakSet<Scene>();
export const ICE_SIZE = 1024;
export type IceStrip = { x: number; width: number };

// Babylon PBR samples log2(size * alphaG) - 4. For these plain materials
// roughness² + 0.0005 plus 0.75 * the difference of two unit normals
// is below 2. Even with specular AA the coarsest mip is level 7.
// Allow both filter taps and their downsampled footprint, rounding and
// the sub-texel movement tolerated by the refresh test.
const APRON = 1.5 * (1 << 7) + 2;

/** Bound horizontal refraction coordinates, not the pixels covered by the
 * shard. An unknown reader, a projection across the eye or a possible
 * texture wrap needs the full picture (undefined). Only skip a warm
 * refresh when every known reader misses the view. */
export function iceStrip(
  camera: Camera,
  readers: readonly AbstractMesh[],
): IceStrip | "offscreen" | undefined {
  const m = camera.getTransformationMatrix().m;
  const planes = camera.getScene().frustumPlanes;
  let outside = readers.length > 0,
    left = ICE_SIZE,
    right = 0;
  for (const mesh of readers) {
    const material = mesh.material as PBRMaterial;
    const sub = material.subSurface;
    const radius = mesh.metadata?.planetShadowRadius;
    if (
      mesh.metadata?.style !== "ice" ||
      !(radius > 0) ||
      mesh.hasInstances ||
      mesh.hasThinInstances ||
      mesh.skeleton ||
      mesh.morphTargetManager ||
      !sub?.useThicknessAsDepth ||
      sub.thicknessTexture ||
      sub.minimumThickness !== 0 ||
      !(sub.maximumThickness >= 0) ||
      material.metallicTexture ||
      material.roughness === null ||
      !(material.roughness >= 0 && material.roughness <= 0.5)
    )
      return;
    // Native bodies rotate about their origin with uniform scale. The
    // refracted unit ray can travel at most the scaled glTF thickness.
    const origin = mesh.getAbsolutePosition();
    const { x, y, z } = origin;
    const scale = mesh.absoluteScaling;
    const r =
      (radius + sub.maximumThickness) *
      Math.max(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z));
    // Babylon tests a looser sphere around the box. In the margin it
    // can schedule a copy even with all the actual vertices off screen.
    if (outside && !planes?.some((plane) => plane.dotCoordinate(origin) < -r))
      outside = false;
    const center = x * m[0] + y * m[4] + z * m[8] + m[12];
    const depth = x * m[3] + y * m[7] + z * m[11] + m[15];
    const dx = r * Math.hypot(m[0], m[4], m[8]);
    const dw = r * Math.hypot(m[3], m[7], m[11]);
    if (!(depth > dw)) return;
    const lo = (center - dx) / (center - dx < 0 ? depth - dw : depth + dw);
    const hi = (center + dx) / (center + dx > 0 ? depth - dw : depth + dw);
    left = Math.min(left, Math.floor(((1 + lo) * ICE_SIZE) / 2) - APRON);
    right = Math.max(right, Math.ceil(((1 + hi) * ICE_SIZE) / 2) + APRON);
  }
  if (outside) return "offscreen";
  if (left >= 0 && right <= ICE_SIZE && right > left)
    return { x: left, width: right - left };
}
