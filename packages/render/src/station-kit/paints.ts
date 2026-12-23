/** Paint tables of the station kit: the colours, finish and lamps of a faction. */
import {
  STATION_PALETTE_COLUMNS as COLUMNS,
  STATION_PALETTE_ROWS as ROWS,
  STATION_SLOTS,
  type StationSlot,
} from "../station/geometry";
import file from "./paints.json";

export type StationKitFaction = keyof typeof file.factions;
/** Paints that are the same for every faction, by the names in the kit files. */
export type StationKitFixedPaint = keyof typeof file.fixed;
/**
 * One row: a faction as its ships and hull wear it, its public rooms (never
 * dark), its works rooms (darker plates, amber lamps), or a fixed paint.
 */
export type StationKitRow =
  | StationKitFaction
  | `${"public" | "works"}:${StationKitFaction}`
  | StationKitFixedPaint;
export type StationLampState = "normal" | "emergency" | "off";
/** The strength of a lamp whose texel is full: use it as emissive intensity. */
export const STATION_LAMP_GAIN = 3.2;
/** Rows of a station's paint table that every station has: the last ones. */
export const STATION_FIXED_PAINT_ROW = {
  interior: ROWS - 6,
  checker: ROWS - 5,
  tractor: ROWS - 4,
  medical: ROWS - 3,
  safety: ROWS - 2,
  fire: ROWS - 1,
} as const satisfies Record<StationKitFixedPaint, number>;
/** The paint of a faction of the world; undefined for one the kit lacks. */
export const stationKitFaction = (
  factionId: string | undefined,
): StationKitFaction | undefined =>
  factionId === "frontier"
    ? "industrial"
    : factionId === "choir"
      ? "crystalline"
      : factionId !== undefined && Object.hasOwn(file.factions, factionId)
        ? (factionId as StationKitFaction)
        : undefined;
/** Factions with a checker band on the inside of their walls. */
export const stationHasBand = (factionId: string | undefined) =>
  stationKitFaction(factionId) === "security";

/** One paint: the finish of each slot and its lamps, linear. */
export interface StationKitPaint {
  surface: Record<
    StationSlot,
    { color: number[]; roughness: number; metallic: number }
  >;
  lamps: Record<StationLampState, Partial<Record<StationSlot, number[]>>>;
}
/**
 * The brightest channel of a lamp on the screen. The kit's lamps are brighter
 * than white; cut off channel by channel an orange lamp would turn yellow.
 */
const LAMP_PEAK = 1.15;
/** Rooms behind glass, as shares of a lamp at its peak: large faces, so they
 * stay well under the lamps themselves. */
const ROOM_GLOW: Partial<Record<StationSlot, number>> = {
  emit_b_mid: 0.8,
  emit_b_low: 0.34,
};
/**
 * Metal shows what it mirrors. In the kit's pictures that is a studio; in the
 * game it is a dark sky and would leave it black, so here it is mostly painted.
 */
const METAL_SHARE = 0.4;
const byte = (linear: number) => {
  const v = Math.min(1, Math.max(0, linear));
  return Math.round(
    255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055),
  );
};

/**
 * Three textures of one texel for each paint: `albedo` and `emissive` in sRGB,
 * `finish` with roughness in green and metal in blue. Rows are factions or
 * fixed paints; changing `state` and writing `emissive` again dims a station.
 */
export function stationKitTables(
  rows: readonly (StationKitRow | StationKitPaint | undefined)[],
  state: StationLampState | ((row: number) => StationLampState) = "normal",
) {
  const size = COLUMNS * rows.length * 4,
    albedo = new Uint8Array(size).fill(255),
    emissive = new Uint8Array(size).fill(255),
    finish = new Uint8Array(size).fill(255);
  rows.forEach((name, row) => {
    const [plain, room] = (typeof name === "string" ? name : "safety")
        .split(":")
        .reverse() as [string, ("public" | "works")?],
      works = room === "works",
      // How much lighter or darker the paint is in rooms of this kind.
      light: { [slot in StationSlot]?: number } = {
        ...(works &&
          (file.lift as Record<string, { [slot in StationSlot]?: number }>)[
            plain
          ]),
        primary: room
          ? (file.plate[room] as Record<string, number>)[plain]
          : undefined,
      },
      paint =
        typeof name === "object"
          ? name
          : ({ ...file.fixed, ...file.factions }[
              plain as StationKitFaction | StationKitFixedPaint
            ] as unknown as StationKitPaint),
      lit = typeof state === "string" ? state : state(row),
      amber = (file.fixed.safety as unknown as StationKitPaint).lamps[lit],
      lamps = paint.lamps[lit];
    STATION_SLOTS.forEach((slot, column) => {
      const at = (row * COLUMNS + column) * 4,
        { color, roughness, metallic } = paint.surface[slot],
        lamp = (works && slot.startsWith("emit_b") ? amber : lamps)[slot] ?? [
          0, 0, 0,
        ],
        share = ROOM_GLOW[slot],
        peak = Math.max(...lamp),
        glow =
          (share ? LAMP_PEAK * share : Math.min(LAMP_PEAK, peak)) /
          Math.max(peak, 1e-6) /
          STATION_LAMP_GAIN;
      for (let k = 0; k < 3; k++) {
        albedo[at + k] = byte(color[k]! * (light[slot] ?? 1));
        emissive[at + k] = byte(lamp[k]! * glow);
      }
      finish[at + 1] = Math.round(roughness * 255);
      finish[at + 2] = Math.round(metallic * METAL_SHARE * 255);
    });
  });
  return { albedo, emissive, finish };
}
