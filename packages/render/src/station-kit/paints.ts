/** Paint tables of the station kit: the colours, finish and lamps of a faction. */
import {
  STATION_PALETTE_COLUMNS as COLUMNS,
  STATION_PALETTE_ROWS as ROWS,
  STATION_SLOTS,
  type StationSlot,
} from "../station/geometry-core";
import { ENERGY_COLOR } from "@sidereal/content/energy-color";
import file from "./paints.json";

const linear = (v: number) =>
  v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;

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
    Exclude<StationSlot, "emit_c">,
    { color: number[]; roughness: number; metallic: number }
  >;
  lamps: Record<StationLampState, Partial<Record<StationSlot, number[]>>>;
  /** Lamps on a battery of their own: they burn on when the power of a room sags. */
  steady?: boolean;
  /** Screens that lose their picture now and then (`failingPicture`). */
  picture?: boolean;
}
/** The light of plasma, linear: the same on a gun as in its shots, whatever the
 * faction, so the tables of the kit do not hold it. It fills large faces and
 * must stay magenta, so it is weaker than a lamp. */
const PLASMA = [1, 3, 5].map(
  (at) =>
    0.85 * linear(parseInt(ENERGY_COLOR.plasma.slice(at, at + 2), 16) / 255),
);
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

const ALL_PAINTS = { ...file.fixed, ...file.factions } as unknown as Record<
  StationKitFaction | StationKitFixedPaint,
  StationKitPaint
>;
type SingleRowTable = {
  albedo: Uint8Array;
  emissive: Uint8Array;
  finish: Uint8Array;
};
const rowCacheByName = new Map<string, SingleRowTable>();
const rowCacheByObj = new WeakMap<
  StationKitPaint,
  Map<StationLampState, SingleRowTable>
>();

function singleRowTable(
  name: StationKitRow | StationKitPaint | undefined,
  lit: StationLampState,
): SingleRowTable {
  if (typeof name === "string") {
    const cacheKey = `${name}|${lit}`;
    const hit = rowCacheByName.get(cacheKey);
    if (hit) return hit;
    const made = buildSingleRow(name, lit);
    rowCacheByName.set(cacheKey, made);
    return made;
  }
  if (name && typeof name === "object") {
    let byState = rowCacheByObj.get(name);
    let hit = byState?.get(lit);
    if (hit) return hit;
    hit = buildSingleRow(name, lit);
    if (!byState) rowCacheByObj.set(name, (byState = new Map()));
    byState.set(lit, hit);
    return hit;
  }
  const cacheKey = `|${lit}`;
  const hit = rowCacheByName.get(cacheKey);
  if (hit) return hit;
  const made = buildSingleRow(undefined, lit);
  rowCacheByName.set(cacheKey, made);
  return made;
}

function buildSingleRow(
  name: StationKitRow | StationKitPaint | undefined,
  lit: StationLampState,
): SingleRowTable {
  const size = COLUMNS * 4,
    albedo = new Uint8Array(size).fill(255),
    emissive = new Uint8Array(size).fill(255),
    finish = new Uint8Array(size).fill(255);
  const [plain, room] = (typeof name === "string" ? name : "safety")
      .split(":")
      .reverse() as [string, ("public" | "works")?],
    works = room === "works",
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
        : ALL_PAINTS[plain as StationKitFaction | StationKitFixedPaint],
    amber = (file.fixed.safety as unknown as StationKitPaint).lamps[lit],
    lamps = paint.lamps[lit];
  STATION_SLOTS.forEach((slot, column) => {
    const at = column * 4,
      { color, roughness, metallic } =
        paint.surface[slot === "emit_c" ? "emit_a" : slot],
      lamp = (slot === "emit_c"
        ? lit !== "off" && PLASMA
        : (works && slot.startsWith("emit_b") ? amber : lamps)[slot]) || [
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
  return { albedo, emissive, finish };
}

/**
 * Three textures of one texel for each paint: `albedo` and `emissive` in sRGB,
 * `finish` with roughness in green and metal in blue. Rows are factions or
 * fixed paints; changing `state` and writing `emissive` again dims a station.
 */
export function stationKitTables(
  rows: readonly (StationKitRow | StationKitPaint | undefined)[],
  state: StationLampState | ((row: number) => StationLampState) = "normal",
) {
  if (rows.length === 1) {
    const lit = typeof state === "string" ? state : state(0);
    return singleRowTable(rows[0], lit);
  }
  const stride = COLUMNS * 4,
    size = stride * rows.length,
    albedo = new Uint8Array(size).fill(255),
    emissive = new Uint8Array(size).fill(255),
    finish = new Uint8Array(size).fill(255);
  rows.forEach((name, row) => {
    const lit = typeof state === "string" ? state : state(row);
    const single = singleRowTable(name, lit);
    const at = row * stride;
    albedo.set(single.albedo, at);
    emissive.set(single.emissive, at);
    finish.set(single.finish, at);
  });
  return { albedo, emissive, finish };
}
