/**
 * (#2969) What things are made of: one list for how a surface looks, how it
 * wears, what a hit on it does and how it sounds. Colour is never part of a material: it is given to it.
 * The place of a material in this list is its number in a corner of a mesh, so new ones go to the end.
 */
import type { HitMaterial } from "./weapon-feel-surface";

/** Fine relief of a surface: a layer of the one relief picture (render/surface/relief-layers.ts). */
export const RELIEFS = [
  "moulded",
  "grain",
  "brushed",
  "cast",
  "tread",
  "grating",
  "ribs",
  "weave",
  "pile",
  "hide",
  "twill",
  "tiles",
  "stone",
  "ice",
  "board",
  "leaf",
] as const;
export type Relief = (typeof RELIEFS)[number];
/** What a foot or an object rings on. */
export type AnswerSound =
  | "plate"
  | "casting"
  | "grating"
  | "panel"
  | "rubber"
  | "cloth"
  | "carpet"
  | "glass"
  | "ceramic"
  | "board"
  | "rock"
  | "ice"
  | "leaf"
  | "body";
/** Metal or primer that shows where the skin is gone. Linear colour. */
export interface UnderSkin {
  colour: readonly [number, number, number];
  metal: number;
  rough: number;
}
export interface SurfaceMaterial {
  id: string;
  label: string;
  /** Base look. `metal` 0..1; `rough` 0..1; `ior` of the dielectric. */
  metal: number;
  rough: number;
  ior: number;
  /** Strength of the studio reflection and of glints, as in molded-plastic.ts. */
  studio: number;
  glint: number;
  relief: Relief;
  /** How strongly bare metal mirrors the lamps and walls of a room; painted metal does so where it is bare. */
  sheen?: number;
  /** Its own colour, linear, for things that have no paint. */
  natural?: readonly [number, number, number];
  /** Metres that one relief picture covers, how strong its slope is, and its real depth in metres. */
  tileM: number;
  slope: number;
  depthM: number;
  /** Only on whole flat plates: a pattern never bends round an edge. */
  flat?: true;
  /** What the second colour paints: nothing, the high parts of the relief, or its low parts. */
  second?: "raised" | "sunk";
  /** Rates, 0 = never. How fast the skin goes at edges, rust in damp, dents, cracks. */
  wear: number;
  rust: number;
  dent: number;
  crack: number;
  /** How much it takes up: water makes it darker instead of shiny. */
  porous: number;
  /** How black heat and shots make it. */
  burn: number;
  /** Rime in the cold. */
  frost: number;
  under: UnderSkin;
  /** Which of today's hit effects it uses. */
  hit: HitMaterial;
  sound: AnswerSound;
  /** Kilograms of a square metre as it is built, and how hard it is, 1 soft to 5 hard. Pitch and ring. */
  kgM2: number;
  hard: 1 | 2 | 3 | 4 | 5;
  floor?: true;
}

const steel: UnderSkin = {
    colour: [0.31, 0.315, 0.33],
    metal: 0.85,
    rough: 0.46,
  },
  castIron: UnderSkin = { colour: [0.2, 0.2, 0.21], metal: 0.75, rough: 0.55 },
  alloy: UnderSkin = { colour: [0.56, 0.57, 0.59], metal: 0.85, rough: 0.36 };
/** Of one stuff all the way through: it only gets paler and more matt. */
const same = (rough: number): UnderSkin => ({
  colour: [-1, -1, -1],
  metal: 0,
  rough,
});

const plastic = {
  ...{ metal: 0, ior: 1.46, studio: 0.55, glint: 1.5, rust: 0, frost: 0.6 },
  ...{ depthM: 0, porous: 0, burn: 1, sound: "panel" as const },
};
const metal = {
  ...{ ior: 1.5, studio: 0.75, glint: 1, crack: 0, porous: 0, frost: 0.9 },
  ...{ depthM: 0, burn: 0.7, hit: "hull" as const },
};
const cloth = {
  ...{ metal: 0, ior: 1.46, studio: 0.4, glint: 0.4, rust: 0, dent: 0 },
  ...{ crack: 0, burn: 1, frost: 0.4, hit: "soft" as const, hard: 1 as const },
};

const list = [
  {
    // The approved moulded plastic of molded-plastic.ts, number for number.
    ...{ id: "shell", label: "Moulded plastic, shell" },
    ...{ ...plastic, rough: 0.32, relief: "moulded", tileM: 0.5, slope: 0.03 },
    ...{ wear: 0.5, dent: 0.25, crack: 0.6, under: same(0.55) },
    ...{ hit: "crate", kgM2: 5, hard: 2 },
  },
  {
    ...{ id: "gloss", label: "Moulded plastic, colour plate" },
    ...{ ...plastic, rough: 0.27, relief: "moulded", tileM: 0.5, slope: 0.025 },
    ...{ wear: 0.6, dent: 0.25, crack: 0.6, under: same(0.5) },
    ...{ hit: "crate", kgM2: 5, hard: 2 },
  },
  {
    ...{ id: "polymer", label: "Dark polymer, fine grain" },
    ...{ ...plastic, rough: 0.38, relief: "grain", tileM: 0.25, slope: 0.12 },
    ...{ wear: 0.4, dent: 0.15, crack: 0.4, under: same(0.6) },
    ...{ hit: "machine", kgM2: 9, hard: 3 },
  },
  {
    // A wall looks like the plastic until it is worn: the same gloss over steel.
    ...{ id: "enamel", label: "Enamelled steel panel" },
    ...{ ...metal, metal: 0, ior: 1.46, studio: 0.55, glint: 1.5 },
    ...{ rough: 0.3, relief: "moulded", tileM: 0.5, slope: 0.03 },
    ...{ wear: 1, rust: 0.7, dent: 0.8, under: steel },
    ...{ hit: "wall", sound: "plate", kgM2: 16, hard: 4 },
  },
  {
    ...{ id: "steel", label: "Bare steel, brushed" },
    ...{ ...metal, metal: 0.95, rough: 0.27, relief: "brushed", tileM: 0.4 },
    ...{ slope: 0.16, wear: 0.4, rust: 1, dent: 0.7, under: steel },
    ...{ sheen: 1.1, natural: [0.36, 0.4, 0.46] as const },
    ...{ sound: "plate", kgM2: 24, hard: 5 },
  },
  {
    ...{ id: "casting", label: "Cast iron, machine beds" },
    ...{ ...metal, metal: 0.35, rough: 0.66, relief: "cast", tileM: 0.3 },
    ...{ sheen: 0.4, natural: [0.062, 0.064, 0.07] as const, slope: 0.7 },
    ...{ wear: 0.7, rust: 0.9, dent: 0.2, under: castIron },
    ...{ hit: "machine", sound: "casting", kgM2: 90, hard: 5 },
  },
  {
    ...{ id: "alloy", label: "Light alloy, satin" },
    ...{ ...metal, metal: 0.95, rough: 0.38, relief: "moulded", tileM: 0.5 },
    ...{ sheen: 1.5, natural: [0.5, 0.49, 0.46] as const, slope: 0.03 },
    ...{ wear: 0.6, rust: 0, dent: 1, under: alloy },
    ...{ hit: "drone", sound: "plate", kgM2: 9, hard: 3 },
  },
  {
    ...{ id: "copper", label: "Copper and brass" },
    ...{ ...metal, metal: 1, rough: 0.2, relief: "moulded", tileM: 0.4 },
    ...{ sheen: 1.9, natural: [0.42, 0.15, 0.07] as const, slope: 0.09 },
    ...{ wear: 0.4, rust: 0, dent: 0.8 },
    under: { colour: [0.6, 0.28, 0.14], metal: 0.9, rough: 0.3 },
    ...{ sound: "plate", kgM2: 18, hard: 3 },
  },
  {
    ...{ id: "deckplate", label: "Deck plate with grip" },
    ...{ ...metal, metal: 0, ior: 1.46, studio: 0.55, glint: 1.5 },
    ...{ rough: 0.39, relief: "tread", tileM: 0.5, slope: 0.4, depthM: 0.006 },
    ...{ flat: true, second: "raised", wear: 1, rust: 0.8, dent: 0.4 },
    ...{ under: steel, hit: "floor", sound: "plate", kgM2: 32, hard: 5 },
    floor: true,
  },
  {
    ...{ id: "grating", label: "Open grating" },
    ...{ ...metal, metal: 0.55, rough: 0.46, relief: "grating", tileM: 0.4 },
    ...{ slope: 1, depthM: 0.03, flat: true, wear: 0.9, rust: 1, dent: 0.2 },
    ...{ under: steel, hit: "floor", sound: "grating", kgM2: 28, hard: 5 },
    floor: true,
  },
  {
    ...{ id: "rubber", label: "Rubber, mats and seals" },
    ...{ ...cloth, rough: 0.65, glint: 0.6, relief: "ribs", tileM: 0.25 },
    ...{ slope: 0.8, depthM: 0.004, flat: true, wear: 0.4, porous: 0.15 },
    ...{ crack: 0.5, under: same(0.85), sound: "rubber", kgM2: 12 },
    floor: true,
  },
  {
    ...{ id: "cloth", label: "Woven cloth" },
    ...{ ...cloth, rough: 0.78, relief: "weave", tileM: 0.2, slope: 0.5 },
    ...{ depthM: 0, wear: 0.6, porous: 0.9, under: same(0.95) },
    ...{ sound: "cloth", kgM2: 1 },
  },
  {
    ...{ id: "carpet", label: "Carpet" },
    ...{ ...cloth, rough: 0.95, glint: 0.2, relief: "pile", tileM: 0.25 },
    ...{ slope: 0.8, depthM: 0.004, wear: 0.7, porous: 1, under: same(1) },
    ...{ second: "sunk", sound: "carpet", kgM2: 3, floor: true },
  },
  {
    ...{ id: "hide", label: "Padded seat cover" },
    ...{ ...cloth, rough: 0.5, glint: 0.8, relief: "hide", tileM: 0.25 },
    ...{ slope: 0.35, depthM: 0, wear: 0.5, porous: 0.25 },
    ...{ under: same(0.8), sound: "cloth", kgM2: 4 },
  },
  {
    ...{ id: "glass", label: "Glass" },
    ...{ ...plastic, rough: 0.05, ior: 1.5, glint: 1, relief: "moulded" },
    ...{ tileM: 1, slope: 0, wear: 0.2, dent: 0, crack: 1 },
    ...{ under: same(0.35), hit: "glass", sound: "glass", kgM2: 25, hard: 4 },
  },
  {
    ...{ id: "lens", label: "Lamp cover" },
    ...{ ...plastic, rough: 0.4, glint: 0.5, studio: 0.25, relief: "moulded" },
    ...{ tileM: 0.5, slope: 0, wear: 0.2, dent: 0, crack: 1 },
    ...{ under: same(0.5), hit: "glass", sound: "glass", kgM2: 6, hard: 2 },
  },
  {
    ...{ id: "ceramic", label: "Ceramic and heat tile" },
    ...{ ...plastic, rough: 0.24, relief: "tiles", tileM: 0.5, slope: 0.5 },
    ...{ depthM: 0.004, flat: true, wear: 0.25, dent: 0, crack: 1 },
    ...{
      porous: 0.1,
      under: { colour: [0.5, 0.46, 0.42], metal: 0, rough: 0.9 },
    },
    ...{ burn: 0.4, hit: "wall", sound: "ceramic", kgM2: 22, hard: 5 },
    floor: true,
  },
  {
    ...{ id: "composite", label: "Layered composite armour" },
    ...{ ...plastic, rough: 0.36, relief: "twill", tileM: 0.1, slope: 0.15 },
    ...{ wear: 0.5, dent: 0.1, crack: 0.7 },
    under: { colour: [0.03, 0.03, 0.034], metal: 0, rough: 0.62 },
    ...{ hit: "armor", kgM2: 14, hard: 4 },
  },
  {
    ...{ id: "board", label: "Pressed board and laminate" },
    ...{ ...cloth, rough: 0.5, glint: 0.8, relief: "board", tileM: 0.8 },
    ...{ slope: 0.15, depthM: 0, wear: 0.6, dent: 0.3, porous: 0.6 },
    ...{ under: { colour: [0.3, 0.19, 0.1], metal: 0, rough: 0.9 } },
    ...{ hit: "crate", sound: "board", kgM2: 10, hard: 2, floor: true },
  },
  {
    ...{ id: "skin", label: "Skin and hair" },
    ...{ ...cloth, rough: 0.45, glint: 0.8, studio: 0.45, relief: "moulded" },
    ...{ tileM: 0.25, slope: 0.03, depthM: 0, wear: 0, porous: 0, frost: 0 },
    ...{ under: same(0.45), hit: "body", sound: "body", kgM2: 60 },
  },
  {
    ...{ id: "stone", label: "Rock and gravel" },
    ...{ ...cloth, rough: 0.9, relief: "stone", tileM: 2, slope: 1 },
    ...{ depthM: 0.03, wear: 0.2, crack: 0.8, porous: 0.8, burn: 0.5 },
    ...{ frost: 1, under: same(0.95), hit: "wall", sound: "rock" },
    ...{ kgM2: 500, hard: 5, floor: true },
  },
  {
    ...{ id: "crystal", label: "Ore and crystal" },
    ...{ ...plastic, rough: 0.18, ior: 1.7, glint: 1.4, relief: "stone" },
    ...{ tileM: 0.5, slope: 0.4, wear: 0.1, dent: 0, crack: 1, burn: 0.2 },
    ...{ under: same(0.4), hit: "glass", sound: "glass", kgM2: 300, hard: 5 },
  },
  {
    ...{ id: "ice", label: "Ice" },
    ...{ ...plastic, rough: 0.14, ior: 1.31, glint: 1.2, relief: "ice" },
    ...{ tileM: 2, slope: 0.2, depthM: 0.01, wear: 0.3, dent: 0, crack: 1 },
    ...{ burn: 0, frost: 1, under: same(0.6), hit: "glass", sound: "ice" },
    ...{ kgM2: 300, hard: 3, floor: true },
  },
  {
    ...{ id: "leaf", label: "Plants and soil" },
    ...{ ...cloth, rough: 0.7, relief: "leaf", tileM: 0.25, slope: 0.4 },
    ...{ depthM: 0, wear: 0, porous: 0.6, frost: 1, under: same(0.8) },
    ...{ sound: "leaf", kgM2: 2, floor: true },
  },
  {
    // The calm finish of cabin furniture today, on thin sheet.
    ...{ id: "powder", label: "Powder-coated sheet, matt" },
    ...{ ...metal, metal: 0, ior: 1.46, studio: 0.4, glint: 0.6 },
    ...{ rough: 0.6, relief: "moulded", tileM: 0.4, slope: 0.04 },
    ...{ wear: 0.8, rust: 0.5, dent: 0.9, under: steel },
    ...{ hit: "crate", sound: "plate", kgM2: 8, hard: 3 },
  },
  {
    // To space, in floors and roofs, and before what must not come out: it only takes marks.
    ...{ id: "glass.armoured", label: "Armoured glass" },
    ...{ ...plastic, rough: 0.05, ior: 1.52, glint: 1, relief: "moulded" },
    ...{ tileM: 1, slope: 0, wear: 0.1, dent: 0, crack: 0.5 },
    ...{ under: same(0.35), hit: "glass", sound: "glass", kgM2: 70, hard: 5 },
  },
  {
    ...{ id: "glass.screen", label: "Screen" },
    ...{ ...plastic, rough: 0.16, glint: 0.8, studio: 0.3, relief: "moulded" },
    ...{ tileM: 0.5, slope: 0, wear: 0.2, dent: 0, crack: 1 },
    ...{ under: same(0.4), hit: "glass", sound: "glass", kgM2: 6, hard: 2 },
  },
] as const satisfies readonly SurfaceMaterial[];

export type SurfaceMaterialId = (typeof list)[number]["id"];
export const SURFACE_MATERIALS: readonly SurfaceMaterial[] = list;
const rows = new Map(list.map(({ id }, i) => [id, i]));
/** The number of a material in the corners of a mesh. */
export const surfaceRow = (id: SurfaceMaterialId) => rows.get(id)!;

/**
 * Today's hit effects also carry rules about the thing that is hit. Those stay with the thing: a door
 * slides away and a machine has a looser box than its model, so neither keeps a mark, and an energy
 * shield is no material at all.
 */
export const HIT_MATERIAL: Readonly<
  Record<HitMaterial, SurfaceMaterialId | undefined>
> = {
  ...{ hull: "steel", wall: "enamel", door: "enamel", glass: "glass" },
  ...{ floor: "deckplate", crate: "shell", machine: "casting", soft: "cloth" },
  ...{ body: "skin", armor: "composite", drone: "alloy", shield: undefined },
};

/**
 * (#3345) The three kinds of glass. A pane is painted with one of them and nothing else is written for it: the export
 * finds the panes (`model-glass.ts`), and rules, picture and sounds take them from there.
 */
export type GlassId = "glass" | "glass.armoured" | "glass.screen";
/** What models from before those names call it. New ones use the names. */
const OLD_GLASS: Readonly<Record<string, GlassId>> = {
  ...{ glass_cab: "glass", "Sea glass": "glass" },
  ...{ glass_canopy: "glass.armoured", glass_dark: "glass.armoured" },
  ...{ "access.glass": "glass.armoured" },
  ...{ x_bridge_navyblue: "glass.screen", "Status display": "glass.screen" },
  // How the furniture of ships paints a screen.
  "emit_a@low-cab-dim": "glass.screen",
  "emit_c@low-cab-water": "glass.screen",
};
/** Which glass a material is, by the name that it has in a file: Blender numbers a second one of a name, and exports
 * put its slot before it and what moves it or whose colours it has behind it. */
export function glassOf(name: string): GlassId | undefined {
  const own = name.replace(/^slot\d*[:_]/, ""),
    plain = own.replace(/([@~]|\.\d+$).*$/, "");
  return /^glass(\.armoured|\.screen)?$/.test(plain)
    ? (plain as GlassId)
    : (OLD_GLASS[plain] ?? OLD_GLASS[own]);
}
