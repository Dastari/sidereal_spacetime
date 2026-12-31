/**
 * (#3024) What a hit leaves behind. Every material of the one list has its own set of pictures, with its own shape,
 * depth, rim and colours (owner, 29 Dec 2026); the weapon gives size, soot and heat. Presentation only.
 */
import {
  glassOf,
  SURFACE_MATERIALS,
  surfaceRow,
  type SurfaceMaterialId,
} from "@sidereal/content/surface-materials";
import { findCrewItem } from "@sidereal/content/crew-items";
import {
  inventoryDefinition,
  isInventoryItem,
} from "@sidereal/content/inventory";
import {
  weaponFeel,
  weaponFeelId,
  type WeaponDamage,
} from "@sidereal/content/weapon-feel";

export type Colour = readonly [number, number, number];
export interface MarkSet {
  /** Radius against that of painted steel, and the depth of the deepest place as a part of the radius. */
  size: number;
  depth: number;
  /** Skin gone: what shows there. Nothing for `colour`: the own colour, only paler. */
  under: { colour?: Colour; metal: number; rough: number };
  /** What one sees down in the hole, and from which height on (0 deepest, 0.75 the surface). */
  inside: { colour: Colour; from: number };
  /** Round the hole: pale stress, dust, singed threads, colours of heat. Reaches so many radii. */
  halo: { colour: Colour; strength: number; reach: number };
  /** How its pictures may be turned: any way, along the threads, or upright only. */
  turn: "any" | "weave" | "upright";
}
/** Nobody shoots at these as at a surface: hits on a body belong to the person, and leaves only move. */
export const WITHOUT_MARKS = {
  skin: "a body shows its hits itself",
  leaf: "plants give way and spring back",
} as const;

const VOID: Colour = [0.006, 0.006, 0.007],
  BRIGHT = { colour: [0.62, 0.63, 0.66] as Colour, metal: 0.85, rough: 0.34 },
  hole = (from = 0.4, colour = VOID) => ({ colour, from }),
  none = { colour: [0, 0, 0] as Colour, strength: 0, reach: 0.5 };

/** In the order of the picture file (scripts/surface-marks/draw.ts paints them). New ones go to the end. */
export const MARK_SETS = {
  // Punched clean through, a raised collar, plastic gone white round it.
  shell: {
    ...{ size: 0.95, depth: 0.72, under: { metal: 0, rough: 0.6 } },
    ...{ inside: hole(), turn: "any" },
    halo: { colour: [0.86, 0.87, 0.88], strength: 0.5, reach: 0.62 },
  },
  // Brittle: an angular piece is out, and long cracks run on.
  gloss: {
    ...{ size: 1.2, depth: 0.5, under: { metal: 0, rough: 0.5 } },
    ...{ inside: hole(), turn: "any" },
    halo: { colour: [0.9, 0.9, 0.9], strength: 0.16, reach: 0.5 },
  },
  // Tough: a funnel with a thick rolled lip and strings of molten stuff.
  polymer: {
    ...{ size: 0.9, depth: 0.85, under: { metal: 0, rough: 0.78 } },
    ...{ inside: hole(), turn: "any" },
    halo: { colour: [0.3, 0.3, 0.31], strength: 0.3, reach: 0.6 },
  },
  // Paint flakes off to bare steel, with a dent and a hole in it.
  enamel: {
    ...{ size: 1.05, depth: 0.6, inside: hole(), halo: none, turn: "any" },
    under: { colour: [0.42, 0.425, 0.44], metal: 0.8, rough: 0.42 },
  },
  // A wide bowl and bright torn lips.
  steel: {
    ...{ size: 1.05, depth: 0.75, under: BRIGHT, inside: hole() },
    halo: { colour: [0.05, 0.05, 0.055], strength: 0.35, reach: 0.8 },
    turn: "any",
  },
  // It breaks out in coarse grains and does not bend.
  casting: {
    ...{ size: 1.1, depth: 0.34, halo: none, turn: "any" },
    under: { colour: [0.27, 0.265, 0.26], metal: 0.4, rough: 0.8 },
    inside: hole(0.3, [0.03, 0.03, 0.032]),
  },
  // Thin sheet opens like a flower.
  alloy: {
    ...{ size: 1.1, depth: 0.8, inside: hole(), halo: none, turn: "any" },
    under: { colour: [0.78, 0.79, 0.81], metal: 0.85, rough: 0.28 },
  },
  // Soft: it splashes up into a crown, bright copper with colours of heat round it.
  copper: {
    ...{ size: 1, depth: 0.65, inside: hole(0.18), turn: "any" },
    under: { colour: [0.85, 0.38, 0.17], metal: 0.9, rough: 0.24 },
    halo: { colour: [0.12, 0.05, 0.13], strength: 0.7, reach: 0.95 },
  },
  // Hits come flat: a long furrow through the grip, bright steel, a burr at its end.
  deckplate: {
    ...{ size: 1.2, depth: 0.3, under: BRIGHT, inside: hole(0.2) },
    ...{ halo: none, turn: "any" },
  },
  // Bars cut through and bent aside.
  grating: {
    ...{ size: 1.2, depth: 0.9, under: BRIGHT, inside: hole(0.35) },
    ...{ halo: none, turn: "weave" },
  },
  // It closes behind the round: a slit with puckered lips.
  rubber: {
    ...{ size: 0.95, depth: 0.32, inside: hole(0.35), turn: "any" },
    under: { colour: [0.3, 0.3, 0.31], metal: 0, rough: 0.9 },
    halo: { colour: [0.26, 0.26, 0.27], strength: 0.42, reach: 0.6 },
  },
  // Torn along its threads, with a brown singed border and loose ends.
  cloth: {
    ...{ size: 1.1, depth: 0.22, turn: "weave" },
    under: { colour: [0.6, 0.55, 0.47], metal: 0, rough: 0.95 },
    inside: hole(0.42, [0.012, 0.01, 0.009]),
    halo: { colour: [0.085, 0.04, 0.018], strength: 0.85, reach: 0.68 },
  },
  // Tufts blown apart from the middle; their tips melted into black beads.
  carpet: {
    ...{ size: 1.15, depth: 0.3, turn: "any" },
    under: { colour: [0.02, 0.018, 0.017], metal: 0, rough: 0.55 },
    inside: hole(0.4, [0.05, 0.034, 0.026]),
    halo: { colour: [0.03, 0.024, 0.02], strength: 0.75, reach: 0.75 },
  },
  // A torn flap, and yellow foam swells out.
  hide: {
    ...{ size: 1.5, depth: 0.34, turn: "any", halo: none },
    under: { colour: [0.8, 0.62, 0.27], metal: 0, rough: 0.98 },
    inside: hole(0.2, [0.3, 0.2, 0.07]),
  },
  // A pit, a star of long cracks and a web between them.
  glass: {
    // The star of a pistol must be seen from above.
    ...{ size: 3.1, depth: 0.08, turn: "any" },
    under: { colour: [0.86, 0.94, 0.95], metal: 0, rough: 0.35 },
    inside: hole(0.3, [0.55, 0.65, 0.68]),
    halo: { colour: [0.8, 0.9, 0.92], strength: 0.16, reach: 0.5 },
  },
  // A screen crazes into small cells and dies in a dark blot.
  lens: {
    ...{ size: 1.45, depth: 0.16, turn: "any" },
    under: { colour: [0.6, 0.64, 0.7], metal: 0, rough: 0.4 },
    inside: hole(0.35, [0.01, 0.012, 0.018]),
    halo: { colour: [0.004, 0.005, 0.009], strength: 0.96, reach: 0.92 },
  },
  // The glaze springs off in shells down to the pale clay.
  ceramic: {
    ...{ size: 1.25, depth: 0.36, halo: none, turn: "any" },
    under: { colour: [0.72, 0.46, 0.31], metal: 0, rough: 0.95 },
    inside: hole(0.18, [0.16, 0.09, 0.055]),
  },
  // Strands of both directions of the weave stand up.
  composite: {
    ...{ size: 1.15, depth: 0.6, inside: hole(), halo: none, turn: "weave" },
    under: { colour: [0.13, 0.125, 0.115], metal: 0, rough: 0.6 },
  },
  // The laminate tears off in long strips along the grain, brown fibre below.
  board: {
    ...{ size: 1.15, depth: 0.5, halo: none, turn: "upright" },
    under: { colour: [0.44, 0.27, 0.13], metal: 0, rough: 0.96 },
    inside: hole(0.35, [0.05, 0.027, 0.012]),
  },
  // A shallow bowl of broken faces, dust all round.
  stone: {
    ...{ size: 1.35, depth: 0.42, turn: "any" },
    under: { colour: [0.44, 0.42, 0.39], metal: 0, rough: 0.98 },
    inside: hole(0.15, [0.1, 0.095, 0.09]),
    halo: { colour: [0.5, 0.48, 0.45], strength: 0.42, reach: 0.95 },
  },
  // It splits along its planes: steps with straight edges.
  crystal: {
    ...{ size: 1.25, depth: 0.45, turn: "any" },
    under: { metal: 0, rough: 0.12 },
    inside: hole(0.2, [0.06, 0.05, 0.09]),
    halo: { colour: [0.9, 0.92, 1], strength: 0.14, reach: 0.5 },
  },
  // Crushed white, with feathers of cracks.
  ice: {
    ...{ size: 1.4, depth: 0.3, turn: "any" },
    under: { colour: [0.86, 0.93, 0.98], metal: 0, rough: 0.7 },
    inside: hole(0.25, [0.35, 0.52, 0.62]),
    halo: { colour: [0.82, 0.9, 0.96], strength: 0.65, reach: 0.72 },
  },
  // Thin sheet gives way softly; the coat lifts off it as a film and curls up at its round edges.
  powder: {
    ...{ size: 1.1, depth: 0.5, inside: hole(0.36), turn: "any" },
    under: { colour: [0.3, 0.305, 0.315], metal: 0.65, rough: 0.55 },
    halo: { colour: [0.75, 0.76, 0.77], strength: 0.2, reach: 0.9 },
  },
} as const satisfies Record<string, MarkSet>;
export type MarkedMaterial = keyof typeof MARK_SETS;
export const MARKED = Object.keys(MARK_SETS) as MarkedMaterial[];
/** Its place among them, or -1. Every glass breaks alike. */
export const setOf = (material: string) =>
  MARKED.indexOf((glassOf(material) ? "glass" : material) as MarkedMaterial);
export const markSet = (id: MarkedMaterial): MarkSet => MARK_SETS[id];

/** Of each material: single holes, places torn by several hits, and one burnt by light or plasma. */
export const SINGLE = 3,
  TORN = 2,
  BURNT = 1,
  VARIANTS = SINGLE + TORN + BURNT;
/** The last layer: soft noise for soot and dust. */
export const NOISE_LAYER = MARKED.length * VARIANTS,
  MARK_LAYERS = NOISE_LAYER + 1;
/** Height of the untouched surface in the pictures: a torn rim is higher, a hole lower. */
export const SURFACE_LEVEL = 0.75;
/** Slopes go up to this many units of height for one radius. */
export const STEEPEST = 6;

export interface MarkInput {
  material: SurfaceMaterialId;
  /** Definition of the weapon in the inventory: calibre and kind. */
  weaponId?: string;
  /** Hits that lie together here. */
  hits: number;
  /** Fixed for one mark: turns it and chooses its picture. */
  seed: number;
}
export interface MarkFace {
  /** Place of the material in `MARK_SETS`, and which of its pictures. */
  set: number;
  variant: number;
  radiusM: number;
  /** Metres below the surface at the deepest place. */
  depthM: number;
  roll: number;
  /** 0 to 1. */
  soot: number;
  /** Seconds until a molten place is cold; 0 for a bullet. */
  coolS: number;
}
/** Radius of the picture of a pistol round in painted steel (m). Its hole is about a fifth of that. */
const PISTOL_M = 0.105,
  PISTOL_MARK = 0.075,
  LARGEST_M = 0.42;
function weaponOf(id: string | undefined): {
  damage: WeaponDamage;
  markM: number;
} {
  try {
    // The server names the weapon as the inventory does.
    const item =
        id && isInventoryItem(id)
          ? findCrewItem(inventoryDefinition(id).crewItemId ?? "")
          : undefined,
      look = item ? weaponFeelId(item, id) : id,
      feel = look ? weaponFeel(look) : undefined;
    if (feel) return { damage: feel.damage, markM: feel.impact.markM };
  } catch {
    // A weapon that this build does not know yet.
  }
  return { damage: "ballistic", markM: PISTOL_MARK };
}
export function markFace({
  material,
  weaponId,
  hits,
  seed,
}: MarkInput): MarkFace | undefined {
  const set = setOf(material);
  if (set < 0) return undefined;
  const { size, depth, turn } = markSet(MARKED[set]!),
    { damage, markM } = weaponOf(weaponId),
    burnt = damage !== "ballistic",
    many = Math.max(1, hits),
    dice = (n: number) => {
      const v = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
      return v - Math.floor(v);
    },
    // Twice the marks is not twice the size: pistol 1, heavy guns up to 1.9.
    calibre = Math.min(1.9, Math.max(0.75, (markM / PISTOL_MARK) ** 0.75)),
    radiusM = Math.min(
      LARGEST_M,
      PISTOL_M *
        size *
        calibre *
        (1 + 0.42 * Math.log2(many)) *
        (0.9 + 0.2 * dice(1)),
    ),
    free = dice(3) * 2 * Math.PI;
  return {
    set,
    variant: burnt
      ? SINGLE + TORN
      : many > 1
        ? SINGLE + Math.floor(dice(2) * TORN)
        : Math.floor(dice(2) * SINGLE),
    radiusM,
    depthM: Math.min(0.075, radiusM * depth),
    roll:
      // What melts runs down.
      burnt || turn === "upright"
        ? (dice(3) - 0.5) * 0.25
        : turn === "weave"
          ? Math.floor(dice(3) * 4) * (Math.PI / 2) + (dice(4) - 0.5) * 0.2
          : free,
    soot: (burnt ? 1 : 0.3) * SURFACE_MATERIALS[surfaceRow(material)]!.burn,
    coolS: damage === "ballistic" ? 0 : damage === "plasma" ? 9 : 5,
  };
}
