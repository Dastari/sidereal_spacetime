/** One paint table for a whole station, so a room is one draw per mesh. */
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import type { StationPlan } from "@sidereal/content/station-plan";
import { stationSections } from "@sidereal/sim/station-sections";
import {
  STATION_LAMP_GAIN,
  stationKitTables,
  type StationKitPaint,
} from "../station-kit/paints";
import { readsPackedLight } from "../packed-light";
import { StationLamps } from "./lamp-sampling";
import {
  buildStationPaintTables,
  circuitBlocks,
  GLOWING_SLOTS as GLOWING,
  markStationLamps as markLamps,
  sectionBlock,
  STATION_OUTSIDE_ROW,
  STATION_TABLE_BLOCK_BYTES,
  stationPaletteRow,
  stationRoomRow,
  stationWingRow,
} from "./paint-tables";
import {
  STATION_PALETTE_COLUMNS as COLUMNS,
  STATION_PALETTE_ROWS as ROWS,
  STATION_SLOTS,
  STATION_TABLE_BLOCKS,
  STATION_TABLE_ROWS,
  type StationSlot,
} from "./geometry";

export {
  STATION_OUTSIDE_ROW,
  stationPaletteRow,
  stationRoomRow,
  stationWingRow,
};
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
/** The part of the light outside that comes from lamps; the sun shines on. */
const OUTSIDE_LAMPS = 0.35;

export function createStationMaterials(
  scene: Scene,
  plan: StationPlan,
  /** Fixed paints, in rows from `STATION_PAINT_SET_ROW`. */
  sets: readonly StationKitPaint[] = [],
  /** Whose colours the walls, stripes and light lines wear. */
  factionId?: string,
) {
  const BLOCK = STATION_TABLE_BLOCK_BYTES;
  const {
    albedo,
    emissive,
    finish,
    worn,
    paintBlock: paint,
    glowBlock: glow,
    paint: paintAt,
    lampColor,
  } = buildStationPaintTables(plan, sets, factionId);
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
  // All three keep fixed material properties; power, alarm and sag update the
  // raw lookup textures in place without mutating material uniforms or defines.
  for (const made of [solid, clear, shade])
    made.metadata = { ...made.metadata, rests: true };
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
  const mains = [...(stationSections(plan)?.sections.keys() ?? [])]
    .map((id) => sectionBlock(plan, id))
    .filter(Boolean);
  const sagged = new Float64Array(STATION_TABLE_BLOCKS).fill(1),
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
  /** Dim only RGB, preserving each lamp flag. Write back to bytes after each pass
   * so a broken screen on a failing circuit still rounds down twice. */
  function dim(table: Uint8Array, at: number, bytes: number, gain: number) {
    const end = at + bytes;
    for (let i = at; i < end; i += 4) {
      table[i]! *= gain;
      table[i + 1]! *= gain;
      table[i + 2]! *= gain;
    }
  }
  /** The tables as they are, or less bright where the power sags. */
  function send(paints = true) {
    revision++;
    if (!sag) {
      if (paints) colors.update(albedo);
      lamps.update(emissive);
      return;
    }
    if (paints) sag.albedo.set(albedo);
    sag.emissive.set(emissive);
    const screenGain = picture ** (1 / 1.6);
    for (let block = 0; block < STATION_TABLE_BLOCKS; block++) {
      const share = sagged[block]!,
        at = block * BLOCK;
      if (share < 1) {
        // Paint is what the baked light falls on, stored as sRGB.
        if (paints)
          dim(
            sag.albedo,
            at,
            BLOCK,
            (block ? share : 1 - OUTSIDE_LAMPS * (1 - share)) ** (1 / 2.2),
          );
        const gain = share ** (1 / 1.6);
        for (let row = 0; row < ROWS; row++)
          if (!steady.has(row))
            dim(sag.emissive, at + row * COLUMNS * 4, COLUMNS * 4, gain);
      }
      if (picture < 1)
        for (const row of screens)
          dim(sag.emissive, at + row * COLUMNS * 4, COLUMNS * 4, screenGain);
    }
    if (paints) colors.update(sag.albedo);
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
      // Keep rebuilding the combined paint after a section changes lighting
      // under an alarm. Only a screen-only sag below can reuse it unconditionally.
      send(paints || !!sag);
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
      let paints = false;
      function power(block: number, share: number) {
        if (sagged[block] === share) return;
        sagged[block] = share;
        paints = true;
      }
      for (const [id, { block }] of wires) power(block, shares.get(id) ?? 1);
      for (const block of mains) power(block, main);
      power(0, outside);
      if (!paints && shown === picture) return;
      picture = shown;
      sag ??= { albedo: albedo.slice(), emissive: emissive.slice() };
      send(paints);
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
    paint: paintAt,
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
    lampColor,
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
