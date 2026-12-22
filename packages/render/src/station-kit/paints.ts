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
/** One row: a faction, the same faction under amber lamps, or a fixed paint. */
export type StationKitRow =
  StationKitFaction | `works:${StationKitFaction}` | StationKitFixedPaint;
export type StationLampState = "normal" | "emergency" | "off";
/** The strength of a lamp whose texel is full: use it as emissive intensity. */
export const STATION_LAMP_GAIN = 3.2;
/** Rows of a station's paint table that every station has: the last ones. */
export const STATION_FIXED_PAINT_ROW = {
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

/** One paint: the finish of each slot and its lamps, linear. */
export interface StationKitPaint {
  surface: Record<
    StationSlot,
    { color: number[]; roughness: number; metallic: number }
  >;
  lamps: Record<StationLampState, Partial<Record<StationSlot, number[]>>>;
}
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
    const works = typeof name === "string" && name.startsWith("works:"),
      paint =
        typeof name === "object"
          ? name
          : ({ ...file.fixed, ...file.factions }[
              (works ? name.slice(6) : (name ?? "safety")) as
                StationKitFaction | StationKitFixedPaint
            ] as unknown as StationKitPaint),
      lit = typeof state === "string" ? state : state(row),
      amber = (file.fixed.safety as unknown as StationKitPaint).lamps[lit],
      lamps = paint.lamps[lit];
    STATION_SLOTS.forEach((slot, column) => {
      const at = (row * COLUMNS + column) * 4,
        { color, roughness, metallic } = paint.surface[slot],
        lamp = (works && slot.startsWith("emit_b") ? amber : lamps)[slot] ?? [
          0, 0, 0,
        ];
      for (let k = 0; k < 3; k++) {
        albedo[at + k] = byte(color[k]!);
        emissive[at + k] = byte(lamp[k]! / STATION_LAMP_GAIN);
      }
      finish[at + 1] = Math.round(roughness * 255);
      finish[at + 2] = Math.round(metallic * 255);
    });
  });
  return { albedo, emissive, finish };
}
