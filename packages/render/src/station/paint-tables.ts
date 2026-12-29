/**
 * Shared pure paint tables for stations: albedo, emissive and finish byte tables
 * plus linear paint/lamp color lookups. Zero Babylon/GPU dependencies so both
 * `materials.ts` on the main thread and the exterior worker produce identical colours.
 */
import { ENERGY_COLOR } from "@sidereal/content/weapon-feel";
import type {
  MoodLamp,
  StationPlan,
  StationRoom,
} from "@sidereal/content/station-plan";
import { stationCircuits } from "@sidereal/sim/station-failing-power";
import { stationSections } from "@sidereal/sim/station-sections";
import {
  STATION_FIXED_PAINT_ROW,
  stationKitFaction,
  stationKitTables,
  type StationKitFaction,
  type StationKitPaint,
  type StationKitRow,
} from "../station-kit/paints";
import { stationIsWorks } from "./layout";
import {
  STATION_PALETTE_COLUMNS as COLUMNS,
  STATION_PAINT_SET_ROW,
  STATION_PALETTE_ROWS as ROWS,
  STATION_SLOTS,
  STATION_TABLE_BLOCKS,
  STATION_TABLE_ROWS,
  type StationSlot,
} from "./geometry";

export const GLOWING_SLOTS = new Set<StationSlot>([
  "emit_a",
  "emit_b",
  "emit_a_mid",
  "emit_a_low",
  "emit_b_mid",
  "emit_b_low",
  "emit_c",
]);

/** Lamps of rows without a kit paint, against the gain of the kit (sRGB). */
const PLAIN_LAMP = 0.77;

/** Light lines of rooms with a mood, and how bright they burn: old lamps. */
const MOOD_LINE: Record<MoodLamp, string> = {
  red: "#ff3a20",
  teal: "#35e6c8",
  green: "#b4ff78",
  cold: "#dcefff",
  amber: "#ffa436",
  violet: "#ff48b4",
};
const MOOD_LAMP = 0.5;

type Paint = readonly [r: number, g: number, b: number];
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
  emit_c: read(ENERGY_COLOR.plasma),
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
export function roomPaints(plan: StationPlan) {
  const out: {
    district: string;
    faction: StationKitFaction;
    lamp?: MoodLamp;
  }[] = [];
  for (const { district, factionId, mood } of plan.rooms) {
    const faction = stationKitFaction(factionId);
    if (
      faction &&
      plan.districts.length + out.length < STATION_OUTSIDE_ROW &&
      !out.some(
        (p) =>
          p.district === district &&
          p.faction === faction &&
          p.lamp === mood?.lamp,
      )
    )
      out.push({ district, faction, lamp: mood?.lamp });
  }
  return out;
}

/** Paints of the parts of the hull that come from other builders. */
const wingPaints = (plan: StationPlan) => [
  ...new Set(plan.wings.flatMap((w) => stationKitFaction(w.factionId) ?? [])),
];

/** Row of the paint table for the outside of a wing. */
export function stationWingRow(plan: StationPlan, wing: string) {
  const faction = stationKitFaction(
      plan.wings.find(({ id }) => id === wing)?.factionId,
    ),
    own = faction ? wingPaints(plan).indexOf(faction) : -1,
    row = plan.districts.length + roomPaints(plan).length + own;
  return own < 0 || row >= STATION_OUTSIDE_ROW ? STATION_OUTSIDE_ROW : row;
}

/** Block of the paint table for a power section; 0 for one that has none. */
export function sectionBlock(plan: StationPlan, section?: string) {
  const at = [...(stationSections(plan)?.sections.keys() ?? [])].findIndex(
    (id) => id === section,
  );
  return at + 1 < STATION_TABLE_BLOCKS ? at + 1 : 0;
}

/** Blocks after those of the sections, for lamp circuits that sag by themselves. */
export function circuitBlocks(plan: StationPlan) {
  const from = (stationSections(plan)?.sections.size ?? 0) + 1;
  return new Map(
    stationCircuits(plan)
      .circuits.slice(0, Math.max(0, STATION_TABLE_BLOCKS - from))
      .map((circuit, i) => [circuit.id, { circuit, block: from + i }]),
  );
}

/** Row of the paint table for the inside of a room, in the block of its power
 * section. */
export function stationRoomRow(
  plan: StationPlan,
  {
    id,
    district,
    factionId,
    mood,
  }: Pick<StationRoom, "district" | "factionId" | "mood"> & { id?: string },
) {
  const wire =
      id === undefined ? undefined : stationCircuits(plan).ofRoom.get(id),
    block =
      ROWS *
      ((wire && circuitBlocks(plan).get(wire)?.block) ||
        sectionBlock(
          plan,
          id === undefined ? id : stationSections(plan)?.ofRoom.get(id),
        ));
  const faction = stationKitFaction(factionId),
    own = faction
      ? roomPaints(plan).findIndex(
          (p) =>
            p.district === district &&
            p.faction === faction &&
            p.lamp === mood?.lamp,
        )
      : -1;
  return (
    block +
    (own < 0 ? stationPaletteRow(plan, district) : plan.districts.length + own)
  );
}

const kitRow = (faction: StationKitFaction, district: string): StationKitRow =>
  stationIsWorks(district) ? `works:${faction}` : `public:${faction}`;

export const STATION_TABLE_BLOCK_BYTES = COLUMNS * ROWS * 4;

// Paint opacity is unused. Mark potential lamp reads once per lighting state.
// Sag and screen damage can only dim a lit texel.
export function markStationLamps(paints: Uint8Array, lamps: Uint8Array) {
  for (let i = 0; i < STATION_TABLE_BLOCK_BYTES; i += 4)
    paints[i + 3] = lamps[i] || lamps[i + 1] || lamps[i + 2] ? 255 : 0;
}

export function buildStationPaintTables(
  plan: StationPlan,
  sets: readonly StationKitPaint[] = [],
  factionId?: string,
) {
  const BLOCK = STATION_TABLE_BLOCK_BYTES;
  const albedo = new Uint8Array(COLUMNS * STATION_TABLE_ROWS * 4),
    emissive = new Uint8Array(COLUMNS * STATION_TABLE_ROWS * 4),
    finish = new Uint8Array(COLUMNS * STATION_TABLE_ROWS * 4);
  for (let row = 0; row < ROWS; row++) {
    const colors = paints(plan.districts[row]?.color ?? "#c9d6e8");
    STATION_SLOTS.forEach((slot, column) => {
      const rgb = colors[slot],
        texel = (row * COLUMNS + column) * 4;
      albedo.set([...(GLOWING_SLOTS.has(slot) ? [8, 8, 8] : rgb), 255], texel);
      emissive.set(
        [
          ...(GLOWING_SLOTS.has(slot)
            ? rgb.map((v) => v * PLAIN_LAMP)
            : [0, 0, 0]),
          255,
        ],
        texel,
      );
      finish.set([255, 0.62 * 255, 0.12 * 255, 255], texel);
    });
  }
  /** Rows painted by the kit; districts keep a row each, to be lit alone. */
  const worn = new Map<number, StationKitRow | StationKitPaint>();
  const wear = (paint: StationKitRow | StationKitPaint, row: number) => {
    worn.set(row, paint);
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
  sets.forEach((paint, i) => wear(paint, STATION_PAINT_SET_ROW + i));
  roomPaints(plan).forEach(({ district, faction, lamp }, i) => {
    const row = plan.districts.length + i;
    wear(kitRow(faction, district), row);
    // The light lines of such a room have the colour of what somebody screwed in.
    if (lamp)
      STATION_SLOTS.forEach((slot, column) => {
        const part = slot.endsWith("_mid")
          ? 0.4
          : slot.endsWith("_low")
            ? 0.2
            : 1;
        if (GLOWING_SLOTS.has(slot) && slot !== "emit_c")
          emissive.set(
            read(MOOD_LINE[lamp], MOOD_LAMP * part),
            (row * COLUMNS + column) * 4,
          );
      });
  });
  for (const { id, factionId } of plan.wings) {
    const row = stationWingRow(plan, id);
    if (row !== STATION_OUTSIDE_ROW) wear(stationKitFaction(factionId)!, row);
  }
  for (const [paint, row] of Object.entries(STATION_FIXED_PAINT_ROW))
    wear(paint as StationKitRow, row);
  markStationLamps(albedo, emissive);
  for (let block = 1; block < STATION_TABLE_BLOCKS; block++)
    for (const data of [albedo, emissive, finish])
      data.copyWithin(block * BLOCK, 0, BLOCK);
  const paintBlock = albedo.slice(0, BLOCK),
    glowBlock = emissive.slice(0, BLOCK);
  return {
    albedo,
    emissive,
    finish,
    worn,
    paintBlock,
    glowBlock,
    /** How a surface looks in plain light, linear; lamps as bright as they are. */
    paint(slot: number, row: number): [number, number, number] {
      const at = ((row % ROWS) * COLUMNS + slot) * 4,
        lin = (v: number) => (v / 255) ** 2.2;
      return [0, 1, 2].map(
        (k) => lin(paintBlock[at + k]!) + lin(glowBlock[at + k]!),
      ) as [number, number, number];
    },
    /** The colour a lamp throws, linear, its strongest part 1. */
    lampColor(slot: StationSlot, row: number): [number, number, number] {
      const at = ((row % ROWS) * COLUMNS + STATION_SLOTS.indexOf(slot)) * 4,
        [r, g, b] = [0, 1, 2].map((k) => (glowBlock[at + k]! / 255) ** 2.2),
        top = Math.max(r!, g!, b!, 1e-3);
      return [r! / top, g! / top, b! / top];
    },
  };
}
