/** The one material of a drone kit: a strip with one colour for each paint slot. */
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import type { ShipTheme } from "@sidereal/content/ship-themes";
import { PatternPaint } from "../surface-pattern";
import { droneCoat, FACTION_SLOTS } from "./faction-paint";
import { PAINT_SLOTS, type PaintSlot } from "./model";

export const DRONE_PAINT: Record<
  Exclude<PaintSlot, "accent" | "emit_b">,
  string
> = {
  primary: "#d9d7d0",
  secondary: "#3b4150",
  trim: "#565d6d",
  metal: "#9aa3b5",
  dark: "#12151d",
  emit_a: "#ff8a1e",
};

export function dronePaint(
  scene: Scene,
  name: string,
  accent: string,
  theme: ShipTheme | undefined,
) {
  const albedo = new Uint8Array(PAINT_SLOTS.length * 4),
    lamp = new Uint8Array(PAINT_SLOTS.length * 4);
  PAINT_SLOTS.forEach((slot, i) => {
    const c = Color3.FromHexString(
      slot === "accent"
        ? accent
        : slot === "emit_b"
          ? "#000000"
          : DRONE_PAINT[slot],
    );
    const own = FACTION_SLOTS.find((s) => s === slot);
    if (theme && own)
      Color3.FromArray(droneCoat(theme, own)).toGammaSpaceToRef(c);
    const bytes = [c.r, c.g, c.b].map((v) => Math.round(v * 255));
    albedo.set([...bytes, 255], i * 4);
    if (slot === "emit_a") lamp.set([...bytes, 255], i * 4);
  });
  const strip = (data: Uint8Array) =>
    RawTexture.CreateRGBATexture(
      data,
      PAINT_SLOTS.length,
      1,
      scene,
      false,
      false,
      Texture.NEAREST_SAMPLINGMODE,
    );
  const material = new PBRMaterial(name, scene);
  material.albedoTexture = strip(albedo);
  material.emissiveTexture = strip(lamp);
  material.emissiveColor = Color3.White();
  material.emissiveIntensity = 0.9;
  material.metallic = 0.05;
  material.roughness = 0.5;
  if (theme?.pattern) new PatternPaint(material, theme.pattern);
  return { material, albedo };
}
