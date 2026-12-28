/** One paint table for a whole station, so a room is one draw per mesh. */
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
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
  STATION_LAMP_GAIN,
  stationKitFaction,
  stationKitTables,
  type StationKitPaint,
  type StationKitFaction,
  type StationKitRow,
} from "../station-kit/paints";
import { readsPackedLight } from "../packed-light";
import { StationLamps } from "./lamp-sampling";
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

const GLOWING = new Set<StationSlot>([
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
/** The light lines of both colours, and their parts that shine less. The rest of `emit_b` is rooms
 * behind glass: those stay as they are. */
const ALARM_COLUMNS = [
  [STATION_SLOTS.indexOf("emit_a"), 1],
  [STATION_SLOTS.indexOf("emit_a_mid"), 0.4],
  [STATION_SLOTS.indexOf("emit_a_low"), 0.12],
  [STATION_SLOTS.indexOf("emit_b"), 1],
] as const;
/** What still shines in its own colour during an alarm keeps this part of its light. */
const ALARM_OTHER_LAMPS = 0.45;
/** What an alarm leaves of the plain light on walls, floors and furniture (sRGB), so that the red
 * is what one sees. */
const ALARM_PAINT = [0.8, 0.7, 0.72] as const;
/** Red light that a surface throws back at the top of a swell, as a part of its own paint. */
const ALARM_WASH = [0.4, 0.05, 0.05] as const;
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
/** How a row of the table is lit: all of it, without the machines and signs, or
 * by emergency lamps only. */
export type StationLighting = "mains" | "low" | "emergency";
/** Of rows without a kit paint; the kit brings its own emergency lamps. */
const EMERGENCY = {
  /** What is left of a painted surface: warm, and still enough to walk by. */
  paint: [0.44, 0.35, 0.28],
  /** Door frames and edges of the floor show the way out. */
  emit_a: [120, 58, 14],
  emit_b: [255, 120, 28],
  /** The stripe along the walls lights up and leads to the doors. */
  accent: [150, 70, 16],
} as const;
/** The light lines during an alarm. Red, because amber is what a power cut looks like. */
export const STATION_ALARM_LAMP = [255, 30, 18] as const;
/** `in`: how far the lines have turned from their own colour; `level`: how bright they burn. */
export interface StationAlarmTone {
  in: number;
  level: number;
}
/** Machines and signs are off; the lamps burn at half. */
const LOW_LAMPS = 0.73;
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
function sectionBlock(plan: StationPlan, section?: string) {
  const at = [...(stationSections(plan)?.sections.keys() ?? [])].findIndex(
    (id) => id === section,
  );
  return at + 1 < STATION_TABLE_BLOCKS ? at + 1 : 0;
}
/** The part of the light outside that comes from lamps; the sun shines on. */
const OUTSIDE_LAMPS = 0.35;
/** Blocks after those of the sections, for lamp circuits that sag by themselves. */
function circuitBlocks(plan: StationPlan) {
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

export function createStationMaterials(
  scene: Scene,
  plan: StationPlan,
  /** Fixed paints, in rows from `STATION_PAINT_SET_ROW`. */
  sets: readonly StationKitPaint[] = [],
  /** Whose colours the walls, stripes and light lines wear. */
  factionId?: string,
) {
  const BLOCK = COLUMNS * ROWS * 4;
  const albedo = new Uint8Array(COLUMNS * STATION_TABLE_ROWS * 4),
    emissive = new Uint8Array(COLUMNS * STATION_TABLE_ROWS * 4),
    finish = new Uint8Array(COLUMNS * STATION_TABLE_ROWS * 4);
  for (let row = 0; row < ROWS; row++) {
    const colors = paints(plan.districts[row]?.color ?? "#c9d6e8");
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
        if (GLOWING.has(slot) && slot !== "emit_c")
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
  // Paint opacity is unused. Mark potential lamp reads once per lighting state.
  // Sag and screen damage can only dim a lit texel.
  function markLamps(paints: Uint8Array, lamps: Uint8Array) {
    for (let i = 0; i < BLOCK; i += 4)
      paints[i + 3] = lamps[i] || lamps[i + 1] || lamps[i + 2] ? 255 : 0;
  }
  markLamps(albedo, emissive);
  for (let block = 1; block < STATION_TABLE_BLOCKS; block++)
    for (const data of [albedo, emissive, finish])
      data.copyWithin(block * BLOCK, 0, BLOCK);
  const table = (data: Uint8Array, name: string) => {
    const texture = RawTexture.CreateRGBATexture(
      data,
      COLUMNS,
      STATION_TABLE_ROWS,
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
  const solid = readsPackedLight(new PBRMaterial("station-solid", scene));
  new StationLamps(solid);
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
  const clear = readsPackedLight(new PBRMaterial("station-clear", scene));
  new StationLamps(clear);
  clear.albedoTexture = colors;
  clear.emissiveTexture = lamps;
  clear.emissiveColor = Color3.White();
  clear.emissiveIntensity = 1.25;
  clear.metallic = 0;
  clear.roughness = 0.15;
  clear.alpha = 0.22;
  clear.backFaceCulling = false;
  // Laid over the floor, as dark as its corners say.
  const shade = new StandardMaterial("station-shade", scene);
  shade.disableLighting = true;
  shade.diffuseColor = shade.specularColor = Color3.Black();
  shade.disableDepthWrite = true;
  shade.backFaceCulling = false;
  shade.transparencyMode = StandardMaterial.MATERIAL_ALPHABLEND;
  for (const made of [clear, shade])
    made.metadata = { ...made.metadata, rests: true };
  const paint = albedo.slice(0, BLOCK),
    glow = emissive.slice(0, BLOCK);
  /** One block, lit in one way; made when it is first asked for. */
  const blocks = new Map<
    StationLighting,
    { albedo: Uint8Array; emissive: Uint8Array }
  >([["mains", { albedo: paint, emissive: glow }]]);
  function blockOf(how: StationLighting) {
    let block = blocks.get(how);
    if (block) return block;
    blocks.set(
      how,
      (block = { albedo: paint.slice(), emissive: glow.slice() }),
    );
    for (let row = 0; row < ROWS; row++) {
      const kit = worn.get(row),
        kitLamps =
          kit && how === "emergency"
            ? stationKitTables([kit], "emergency").emissive
            : undefined;
      STATION_SLOTS.forEach((slot, column) => {
        const texel = (row * COLUMNS + column) * 4,
          lamp = slot.startsWith("emit_a")
            ? "emit_a"
            : slot.startsWith("emit_b")
              ? "emit_b"
              : slot === "accent" && how === "emergency"
                ? "accent"
                : undefined,
          part = slot.endsWith("_mid") ? 0.4 : slot.endsWith("_low") ? 0.12 : 1;
        for (let i = 0; i < 3; i++) {
          if (how === "emergency")
            block!.albedo[texel + i] = paint[texel + i]! * EMERGENCY.paint[i]!;
          block!.emissive[texel + i] = kitLamps
            ? kitLamps[column * 4 + i]!
            : how === "emergency" && lamp
              ? EMERGENCY[lamp][i]! * part
              : glow[texel + i]! * (how === "low" && lamp ? LOW_LAMPS : 1);
        }
      });
    }
    markLamps(block.albedo, block.emissive);
    return block;
  }
  const lit = new Map<string, StationLighting>();
  const wires = circuitBlocks(plan);
  /** Every block that a switchboard feeds. */
  const blocksOf = (section: string) => [
    sectionBlock(plan, section),
    ...[...wires.values()]
      .filter(({ circuit }) => circuit.section === section)
      .map(({ block }) => block),
  ];
  /** What a block gives of its light, where the power fails, and rows that burn on. */
  const sagged = new Map<number, number>(),
    steady = new Set(
      [...worn].flatMap(([row, kit]) =>
        typeof kit !== "string" && kit.steady ? [row] : [],
      ),
    ),
    screens = [...worn].flatMap(([row, kit]) =>
      typeof kit !== "string" && kit.picture ? [row] : [],
    );
  let picture = 1;
  let sag:
    | { albedo: Uint8Array<ArrayBuffer>; emissive: Uint8Array<ArrayBuffer> }
    | undefined;
  /** Counts every change of the tables. */
  let revision = 0;
  /** The tables as they are, or less bright where the power sags. */
  function send(paints = true) {
    revision++;
    if (!sag) {
      if (paints) colors.update(albedo);
      lamps.update(emissive);
      return;
    }
    sag.albedo.set(albedo);
    sag.emissive.set(emissive);
    for (const [block, share] of sagged) {
      if (share >= 1) continue;
      for (let row = 0; row < ROWS; row++)
        for (let column = 0; column < COLUMNS; column++) {
          const texel = block * BLOCK + (row * COLUMNS + column) * 4;
          for (let i = texel; i < texel + 3; i++) {
            // Paint is what the baked light falls on; stored as sRGB.
            sag.albedo[i]! *=
              (block ? share : 1 - OUTSIDE_LAMPS * (1 - share)) ** (1 / 2.2);
            if (!steady.has(row)) sag.emissive[i]! *= share ** (1 / 1.6);
          }
        }
    }
    if (picture < 1)
      for (let block = 0; block < STATION_TABLE_BLOCKS; block++)
        for (const row of screens)
          for (let i = 0; i < COLUMNS * 4; i++)
            if (i % 4 < 3)
              sag.emissive[block * BLOCK + row * COLUMNS * 4 + i]! *=
                picture ** (1 / 1.6);
    colors.update(sag.albedo);
    lamps.update(sag.emissive);
  }
  let alarmed: ReadonlySet<string> = new Set();
  /** The part of the turn that the paints show now. Only the red swells, they do not. */
  let turned = 0;
  function alarmRows(section: string, tone?: StationAlarmTone) {
    for (const block of blocksOf(section))
      if (block) alarmBlock(section, block * BLOCK, tone);
  }
  function alarmBlock(section: string, at: number, tone?: StationAlarmTone) {
    const own = blockOf(lit.get(section) ?? "mains"),
      share = tone?.in ?? 0,
      red = share * (tone?.level ?? 0);
    for (let texel = 0; texel < BLOCK; texel += 4) {
      // The pulse can light every paint, even if the first beat is dark.
      // Subsequent beats upload only the lamps.
      albedo[at + texel + 3] = share > 0 ? 255 : own.albedo[texel + 3]!;
      const column = (texel / 4) % COLUMNS,
        line = ALARM_COLUMNS.find(([slot]) => slot === column)?.[1],
        lamp = GLOWING.has(STATION_SLOTS[column]!);
      for (let i = 0; i < 3; i++) {
        const glows = own.emissive[texel + i]!,
          paint = own.albedo[texel + i]!;
        emissive[at + texel + i] =
          line !== undefined
            ? glows * (1 - share) + STATION_ALARM_LAMP[i]! * line * red
            : Math.max(
                glows * (1 - share * (1 - ALARM_OTHER_LAMPS)),
                lamp ? 0 : paint * ALARM_WASH[i]! * red,
              );
        albedo[at + texel + i] =
          paint * (1 - share * (1 - (lamp ? 1 : ALARM_PAINT[i]!)));
      }
    }
  }
  return {
    solid,
    clear,
    shade,
    /** The light lines of these power sections turn red, also on emergency lamps, and their red lies
     * on the rooms, whose plain light goes down. Two small textures, no light and no draw. */
    alarm(sections: ReadonlySet<string>, tone: StationAlarmTone) {
      if (!sections.size && !alarmed.size) return;
      for (const id of alarmed) if (!sections.has(id)) alarmRows(id);
      for (const id of sections) alarmRows(id, tone);
      const paints = sections !== alarmed || tone.in !== turned;
      alarmed = sections;
      turned = tone.in;
      send(paints);
    },
    /** The light of rooms whose power sags, by wire; `main` is every room of its switchboard that has
     * no wire of its own, `shown` what broken screens show of their picture. Two small textures, like
     * `light`. */
    sag(
      shares: ReadonlyMap<string, number>,
      main: number,
      shown = 1,
      /** The outside of the station: its lamps, and a little of what they shine on. */
      outside = 1,
    ) {
      const next = new Map(
        [...wires].map(([id, { block }]) => [block, shares.get(id) ?? 1]),
      );
      for (const id of stationSections(plan)?.sections.keys() ?? [])
        next.set(sectionBlock(plan, id), main);
      next.delete(0);
      if (outside < 1 || sagged.has(0)) next.set(0, outside);
      if (
        shown === picture &&
        ![...next].some(([block, share]) => (sagged.get(block) ?? 1) !== share)
      )
        return;
      picture = shown;
      for (const [block, share] of next) sagged.set(block, share);
      sag ??= { albedo: albedo.slice(), emissive: emissive.slice() };
      send();
    },
    /** Light one power section differently: its rooms with all that stands in
     * them. Cheap: two small textures. */
    light(section: string, how: StationLighting) {
      if (!sectionBlock(plan, section)) return;
      const block = blockOf(how);
      lit.set(section, how);
      for (const at of blocksOf(section)) {
        albedo.set(block.albedo, at * BLOCK);
        emissive.set(block.emissive, at * BLOCK);
        // A power change during an alarm can precede a lamp-only pulse.
        if (alarmed.has(section) && turned > 0)
          for (let i = 3; i < BLOCK; i += 4) albedo[at * BLOCK + i] = 255;
      }
      send();
    },
    /** How a surface looks in plain light, linear; lamps as bright as they are. */
    paint(slot: number, row: number): [number, number, number] {
      // The rows of a power section are the same paints once more.
      const at = ((row % ROWS) * COLUMNS + slot) * 4,
        lin = (v: number) => (v / 255) ** 2.2;
      return [0, 1, 2].map((k) => lin(paint[at + k]!) + lin(glow[at + k]!)) as [
        number,
        number,
        number,
      ];
    },
    /** Changes when `look` may say something else. */
    revision: () => revision,
    /** What a row shows now in some of its slots, by the power it has. Two rows with the same look can
     * be one draw. */
    look(row: number, slots: readonly number[]) {
      const paints = sag?.albedo ?? albedo,
        glows = sag?.emissive ?? emissive;
      return slots
        .flatMap((slot) => {
          const at = (row * COLUMNS + slot) * 4;
          return [paints, glows, finish].map((data) =>
            data.subarray(at, at + 3).join(),
          );
        })
        .join("|");
    },
    /** The colour a lamp throws, linear, its strongest part 1. */
    lampColor(slot: StationSlot, row: number): [number, number, number] {
      const at = ((row % ROWS) * COLUMNS + STATION_SLOTS.indexOf(slot)) * 4,
        [r, g, b] = [0, 1, 2].map((k) => (glow[at + k]! / 255) ** 2.2),
        top = Math.max(r!, g!, b!, 1e-3);
      return [r! / top, g! / top, b! / top];
    },
    dispose() {
      solid.dispose();
      clear.dispose();
      shade.dispose();
      colors.dispose();
      lamps.dispose();
      surface.dispose();
    },
  };
}
export type StationMaterials = ReturnType<typeof createStationMaterials>;
