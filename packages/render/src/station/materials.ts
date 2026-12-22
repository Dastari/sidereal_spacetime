/** One paint table for a whole station, so a room is one draw per mesh. */
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan, StationRoom } from "@sidereal/content/station-plan";
import {
  STATION_FIXED_PAINT_ROW,
  STATION_LAMP_GAIN,
  stationKitFaction,
  stationKitTables,
  type StationKitFaction,
  type StationKitRow,
} from "../station-kit/paints";
import { stationIsWorks } from "./layout";
import {
  STATION_PALETTE_COLUMNS as COLUMNS,
  STATION_PAINT_SET_ROW,
  STATION_PALETTE_ROWS as ROWS,
  STATION_SLOTS,
  type StationSlot,
} from "./geometry";

const GLOWING = new Set<StationSlot>([
  "emit_a",
  "emit_b",
  "emit_a_mid",
  "emit_a_low",
  "emit_b_mid",
  "emit_b_low",
]);
/** Lamps of rows without a kit paint, against the gain of the kit (sRGB). */
const PLAIN_LAMP = 0.77;
type Paint = readonly [r: number, g: number, b: number];
/** Colours 0..255 for the slots it changes. Glowing slots are lamp colours. */
export type StationPaintSet = Partial<Record<StationSlot, Paint>>;
const read = (hex: string, part = 1): Paint => [
  parseInt(hex.slice(1, 3), 16) * part,
  parseInt(hex.slice(3, 5), 16) * part,
  parseInt(hex.slice(5, 7), 16) * part,
];
const paints = (district: string): Record<StationSlot, Paint> => ({
  primary: read("#c3c6cd"),
  secondary: read("#30343d"),
  accent: read(district),
  trim: read("#8a90a0"),
  metal: read("#4b515d"),
  dark: read("#11141a"),
  emit_a: read(district),
  emit_b: read("#ff9d3a"),
  glass: read("#7fd0ff"),
  emit_a_mid: read(district, 0.4),
  emit_a_low: read(district, 0.1),
  emit_b_mid: read("#ff9d3a", 0.4),
  emit_b_low: read("#ff9d3a", 0.15),
});
/** Row of the outside: hull, roofs and docks. */
export const STATION_OUTSIDE_ROW = STATION_PAINT_SET_ROW - 1;
/** Row of the paint table for a district. */
export const stationPaletteRow = (plan: StationPlan, district: string) =>
  Math.max(
    0,
    plan.districts.findIndex(({ id }) => id === district),
  );
/**
 * Rooms run by another faction than the station. Each pair of faction and
 * district has a row of its own after the districts, to be lit with the rest of
 * its district or alone. A faction without a paint wears the station's.
 */
function roomPaints(plan: StationPlan) {
  const out: { district: string; faction: StationKitFaction }[] = [];
  for (const { district, factionId } of plan.rooms) {
    const faction = stationKitFaction(factionId);
    if (
      faction &&
      plan.districts.length + out.length < STATION_OUTSIDE_ROW &&
      !out.some((p) => p.district === district && p.faction === faction)
    )
      out.push({ district, faction });
  }
  return out;
}
/** Row of the paint table for the inside of a room. */
export function stationRoomRow(
  plan: StationPlan,
  { district, factionId }: Pick<StationRoom, "district" | "factionId">,
) {
  const faction = stationKitFaction(factionId),
    own = faction
      ? roomPaints(plan).findIndex(
          (p) => p.district === district && p.faction === faction,
        )
      : -1;
  return own < 0
    ? stationPaletteRow(plan, district)
    : plan.districts.length + own;
}
const kitRow = (faction: StationKitFaction, district: string): StationKitRow =>
  stationIsWorks(district) ? `works:${faction}` : `public:${faction}`;

export function createStationMaterials(
  scene: Scene,
  plan: StationPlan,
  /** Fixed paints, in rows from `STATION_PAINT_SET_ROW`. */
  sets: readonly StationPaintSet[] = [],
  /** Whose colours the walls, stripes and light lines wear. */
  factionId?: string,
) {
  const albedo = new Uint8Array(COLUMNS * ROWS * 4),
    emissive = new Uint8Array(COLUMNS * ROWS * 4),
    finish = new Uint8Array(COLUMNS * ROWS * 4);
  for (let row = 0; row < ROWS; row++) {
    const colors = {
      ...paints(plan.districts[row]?.color ?? "#c9d6e8"),
      ...sets[row - STATION_PAINT_SET_ROW],
    };
    STATION_SLOTS.forEach((slot, column) => {
      const rgb = colors[slot],
        texel = (row * COLUMNS + column) * 4;
      albedo.set([...(GLOWING.has(slot) ? [8, 8, 8] : rgb), 255], texel);
      emissive.set(
        [
          ...(GLOWING.has(slot) ? rgb.map((v) => v * PLAIN_LAMP) : [0, 0, 0]),
          255,
        ],
        texel,
      );
      finish.set([255, 0.62 * 255, 0.12 * 255, 255], texel);
    });
  }
  /** Rows painted by the kit; districts keep a row each, to be lit alone. */
  const wear = (paint: StationKitRow, row: number) => {
    const tables = stationKitTables([paint]),
      at = row * COLUMNS * 4;
    albedo.set(tables.albedo, at);
    emissive.set(tables.emissive, at);
    finish.set(tables.finish, at);
  };
  const faction = stationKitFaction(factionId);
  if (faction)
    for (let row = 0; row < STATION_PAINT_SET_ROW; row++) {
      const district = plan.districts[row]?.id;
      wear(district === undefined ? faction : kitRow(faction, district), row);
    }
  roomPaints(plan).forEach(({ district, faction }, i) =>
    wear(kitRow(faction, district), plan.districts.length + i),
  );
  for (const [paint, row] of Object.entries(STATION_FIXED_PAINT_ROW))
    wear(paint as StationKitRow, row);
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
    lamps = table(emissive, "station-lamps"),
    surface = table(finish, "station-finish");
  const solid = new PBRMaterial("station-solid", scene);
  solid.albedoTexture = colors;
  solid.emissiveTexture = lamps;
  solid.emissiveColor = Color3.White();
  solid.emissiveIntensity = STATION_LAMP_GAIN;
  solid.metallicTexture = surface;
  solid.useRoughnessFromMetallicTextureAlpha = false;
  solid.useRoughnessFromMetallicTextureGreen = true;
  solid.useMetallnessFromMetallicTextureBlue = true;
  solid.metallic = 1;
  solid.roughness = 1;
  // Seen through: windows, glass doors and the curtains of the bays.
  const clear = new PBRMaterial("station-clear", scene);
  clear.albedoTexture = colors;
  clear.emissiveTexture = lamps;
  clear.emissiveColor = Color3.White();
  clear.emissiveIntensity = 1.25;
  clear.metallic = 0;
  clear.roughness = 0.15;
  clear.alpha = 0.22;
  clear.backFaceCulling = false;
  return {
    solid,
    clear,
    /** The colour a lamp throws, linear, its strongest part 1. */
    lampColor(slot: StationSlot, row: number): [number, number, number] {
      const at = (row * COLUMNS + STATION_SLOTS.indexOf(slot)) * 4,
        [r, g, b] = [0, 1, 2].map((k) => (emissive[at + k]! / 255) ** 2.2),
        top = Math.max(r!, g!, b!, 1e-3);
      return [r! / top, g! / top, b! / top];
    },
    dispose() {
      solid.dispose();
      clear.dispose();
      colors.dispose();
      lamps.dispose();
      surface.dispose();
    },
  };
}
export type StationMaterials = ReturnType<typeof createStationMaterials>;
