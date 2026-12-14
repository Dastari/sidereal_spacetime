import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import {
  freightChannels,
  freightSwatches,
  freightPaintWeights,
} from "@sidereal/content/freight-paint";
import type { Finish } from "./atlas-paint";

export const freightMaterial = "Freight powder coat";
const keys = freightChannels.map((channel) => "Freight." + channel);

/** Atlas assignments refer to surface roles within the single Blender primitive. */
export function materialAssignments(name: string) {
  return name === freightMaterial ? keys : [name];
}

export function freightFinishKey(finish: Finish) {
  if (finish.original) return "";
  return freightSwatches((channel) => {
    const slot =
      finish.mapping["Freight." + channel] ??
      finish.mapping[freightMaterial] ??
      channel;
    return slot === "original" ? "" : finish.dye[slot];
  });
}

// Blender stores linear COLOR_0. Tint in the same display space as the Blender
// patina pass and the picker, then upload only the finished linear albedo.
const srgb = Float32Array.from({ length: 4097 }, (_, i) => {
  const c = i / 4096;
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
});
const linear = Float32Array.from({ length: 4097 }, (_, i) => {
  const c = i / 4096;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const edge = [235 / 255, 243 / 255, 1];

/** Consume the paint UV once, before the first draw. All thin instances of a
 * design on this deck use the same buffer. No per-frame work or extra materials. */
export function finishFreight(mesh: Mesh, key: string) {
  if (mesh.material?.name !== freightMaterial) return;
  const uv = mesh.getVerticesData("uv");
  if (!uv) return;
  const count = mesh.getTotalVertices();
  const dyes = key
    .split("/")
    .map((hex) =>
      /^#[0-9a-f]{6}$/i.test(hex)
        ? [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        : undefined,
    );
  if (dyes.some(Boolean)) {
    const colors = mesh.getVerticesData("color", false, true);
    const stride = mesh.getVertexBuffer("color")?.getSize();
    if (
      !colors ||
      !(stride === 3 || stride === 4) ||
      colors.length !== count * stride ||
      uv.length !== count * 2
    )
      throw Error("Malformed freight paint buffers");
    for (let v = 0; v < count; v++) {
      const u = uv[2 * v],
        id = Math.floor(u),
        role = id - 1;
      const dye = dyes[role];
      if (!dye) continue;
      const wear = u - id,
        shade = 1 - uv[2 * v + 1];
      const weight = freightPaintWeights[role];
      for (let c = 0; c < 3; c++) {
        const i = stride * v + c;
        const tint = (dye[c] * (1 - wear) + edge[c] * wear) * shade;
        const value =
          weight === 1
            ? tint
            : weight * tint + (1 - weight) * srgb[Math.round(colors[i] * 4096)];
        colors[i] = linear[Math.round(value * 4096)];
      }
    }
    mesh.setVerticesData("color", colors, false, stride);
  }
  // The freight material uses vertex colour only. The Atlas reloads a fresh
  // primitive on every finish change, including the original-material toggle.
  mesh.removeVerticesData("uv");
}
