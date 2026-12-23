import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { CrewItemDefinition } from "@sidereal/content/crew-items";
import { ENERGY_COLOR, SHOCK_COLOR } from "@sidereal/content/weapon-feel";

// Enamel shells, satin insets and luminous family colours. The same swatch
// supplies the display rack, both handheld LODs and their transient effects.
function finish(
  family: "projectile" | "scatter" | "laser" | "plasma" | "arc",
  shell: string,
  inset: string,
  accent: string,
  light: string,
  stripes: number,
) {
  return { family, shell, inset, accent, light, stripes };
}

const styles = new Map([
  [
    "pistol",
    finish("projectile", "#e0ddd0", "#37475c", "#ec6242", "#ffad55", 1),
  ],
  ["smg", finish("projectile", "#659697", "#26334a", "#ffbb56", "#ffb34c", 2)],
  [
    "compact-carbine",
    finish("projectile", "#ccd8db", "#253649", "#eb6137", "#ffa844", 2),
  ],
  [
    "rifle",
    finish("projectile", "#9fb6c6", "#28384f", "#f88b38", "#ffbb6b", 3),
  ],
  [
    "heavy-gun",
    finish("projectile", "#e0a34c", "#293342", "#ed643b", "#ff8738", 3),
  ],
  ["shotgun", finish("scatter", "#de643c", "#36263b", "#ffcd76", "#ff653c", 3)],
  [
    "beam-rifle",
    finish("laser", "#d4f0f1", "#145772", "#18a9c9", ENERGY_COLOR.laser, 1),
  ],
  [
    "rail-rifle",
    finish("plasma", "#b2a6ea", "#322251", "#a956f1", ENERGY_COLOR.plasma, 2),
  ],
  ["stun-gun", finish("arc", "#2f4a6e", "#434b56", "#e2b32a", SHOCK_COLOR, 0)],
]);

export function handheldStyle(item: CrewItemDefinition) {
  return styles.get(item.id);
}

export function handheldPalette(
  item: CrewItemDefinition,
  authored?: Readonly<Record<string, string>>,
) {
  const style = handheldStyle(item);
  // The stun gun's model brings its own colours; its style only lights the effects.
  return style && style.family !== "arc"
    ? {
        ...authored,
        suit_primary: style.shell,
        suit_secondary: style.inset,
        dark: "#192231",
        metal: "#8399b1",
        accent: style.accent,
        emit: style.light,
        emit_b: "#ebfbff",
        glass: style.light,
      }
    : authored;
}

// Wrap a graphic band around the original untextured enamel. Generate a single
// mipmapped strip at load time, retaining baked vertex shading and all sockets.
export function styleHandheld(
  container: AssetContainer,
  item: CrewItemDefinition,
) {
  const style = handheldStyle(item);
  if (!style || style.family === "arc") return;
  let strip: RawTexture | undefined;
  for (const mesh of container.meshes) {
    const material = mesh.material;
    if (!(material instanceof PBRMaterial)) continue;
    if (material.name.startsWith("slot:emit_"))
      material.emissiveIntensity = 1.45;
    if (material.name.startsWith("slot:secondary@")) {
      material.roughness = 0.43;
      material.metallic = 0.24;
    }
    if (
      !material.name.startsWith("slot:primary@") ||
      mesh.isVerticesDataPresent(VertexBuffer.UVKind)
    )
      continue;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) continue;
    const { minimum, maximum } = mesh.getBoundingInfo().boundingBox;
    const span = maximum.z - minimum.z;
    if (span < 0.12) continue;
    const uv = new Float32Array((positions.length / 3) * 2);
    for (let i = 0; i < positions.length / 3; i++) {
      uv[2 * i] =
        (maximum.z -
          positions[i * 3 + 2] +
          0.25 * (positions[i * 3 + 1] - maximum.y)) /
        span;
      uv[2 * i + 1] = 0.5;
    }
    mesh.setVerticesData(VertexBuffer.UVKind, uv);
    if (!strip) {
      const pixels = new Uint8Array(128 * 4).fill(255);
      // The long energy shells have a gap between the two enamel panels.
      const band =
        style.family === "laser" || style.family === "plasma" ? 40 : 80;
      for (let i = 0; i < style.stripes; i++) {
        const left = band - 10 * i;
        for (let x = left; x < left + (i ? 4 : 9); x++)
          pixels.set([32, 44, 64, 255], 4 * x);
      }
      for (let x = band + 12; x < band + 16; x++)
        pixels.set([255, 183, 89, 255], 4 * x);
      strip = RawTexture.CreateRGBATexture(
        pixels,
        128,
        1,
        mesh.getScene(),
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE,
      );
      strip.name = "handheld enamel bands";
      strip.wrapU = Texture.CLAMP_ADDRESSMODE;
      strip.gammaSpace = true;
      container.textures.push(strip);
    }
    material.albedoTexture = strip;
    material.roughness = 0.29;
    material.metallic = 0.08;
  }
}
