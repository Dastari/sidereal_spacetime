/** One paint table for a whole station, so a room is one draw per mesh. */
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  STATION_PALETTE_COLUMNS as COLUMNS,
  STATION_PALETTE_ROWS as ROWS,
  STATION_SLOTS,
  type StationSlot,
} from "./geometry";

const GLOWING = new Set<StationSlot>(["emit_a", "emit_b"]);
const paints = (district: string): Record<StationSlot, string> => ({
  primary: "#c3c6cd",
  secondary: "#30343d",
  accent: district,
  trim: "#8a90a0",
  metal: "#4b515d",
  dark: "#11141a",
  emit_a: district,
  emit_b: "#ff9d3a",
  glass: "#7fd0ff",
});
/** How a row of the table is lit: all of it, without the machines and signs, or
 * by emergency lamps only. */
export type StationLighting = "mains" | "low" | "emergency";
const EMERGENCY = {
  /** What is left of a painted surface. */
  paint: 0.2,
  /** Door frames and edges of the floor show the way out. */
  emit_a: [120, 58, 14],
  emit_b: [255, 120, 28],
} as const;
/** Row of the paint table for a district. The last row is the outside. */
export const stationPaletteRow = (plan: StationPlan, district: string) =>
  Math.max(
    0,
    plan.districts.findIndex(({ id }) => id === district),
  );

export function createStationMaterials(scene: Scene, plan: StationPlan) {
  const albedo = new Uint8Array(COLUMNS * ROWS * 4),
    emissive = new Uint8Array(COLUMNS * ROWS * 4);
  for (let row = 0; row < ROWS; row++) {
    const colors = paints(plan.districts[row]?.color ?? "#c9d6e8");
    STATION_SLOTS.forEach((slot, column) => {
      const hex = colors[slot],
        rgb = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)),
        texel = (row * COLUMNS + column) * 4;
      albedo.set([...(GLOWING.has(slot) ? [8, 8, 8] : rgb), 255], texel);
      emissive.set([...(GLOWING.has(slot) ? rgb : [0, 0, 0]), 255], texel);
    });
  }
  const table = (data: Uint8Array, name: string) => {
    const texture = RawTexture.CreateRGBATexture(
      data,
      COLUMNS,
      ROWS,
      scene,
      false,
      false,
      Texture.NEAREST_SAMPLINGMODE,
    );
    texture.name = name;
    texture.coordinatesIndex = 1;
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    return texture;
  };
  const colors = table(albedo, "station-paint"),
    lamps = table(emissive, "station-lamps");
  const solid = new PBRMaterial("station-solid", scene);
  solid.albedoTexture = colors;
  solid.emissiveTexture = lamps;
  solid.emissiveColor = Color3.White();
  solid.emissiveIntensity = 1.8;
  solid.metallic = 0.12;
  solid.roughness = 0.62;
  // Seen through: windows, glass doors and the curtains of the bays.
  const clear = new PBRMaterial("station-clear", scene);
  clear.albedoTexture = colors;
  clear.emissiveTexture = lamps;
  clear.emissiveColor = Color3.White();
  clear.emissiveIntensity = 0.7;
  clear.metallic = 0;
  clear.roughness = 0.15;
  clear.alpha = 0.22;
  clear.backFaceCulling = false;
  const paint = albedo.slice(),
    glow = emissive.slice();
  return {
    solid,
    clear,
    /** Light one row differently. Cheap: two textures of 16 by 16. */
    light(row: number, how: StationLighting) {
      STATION_SLOTS.forEach((slot, column) => {
        const texel = (row * COLUMNS + column) * 4;
        for (let i = 0; i < 3; i++) {
          albedo[texel + i] =
            paint[texel + i]! * (how === "emergency" ? EMERGENCY.paint : 1);
          emissive[texel + i] =
            how === "emergency" && (slot === "emit_a" || slot === "emit_b")
              ? EMERGENCY[slot][i]!
              : glow[texel + i]! *
                (how === "low" && slot === "emit_a" ? 0.4 : 1);
        }
      });
      colors.update(albedo);
      lamps.update(emissive);
    },
    dispose() {
      solid.dispose();
      clear.dispose();
      colors.dispose();
      lamps.dispose();
    },
  };
}
export type StationMaterials = ReturnType<typeof createStationMaterials>;
