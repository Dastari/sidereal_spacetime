/**
 * What an accepted hit looks and sounds like on each material. PRESENTATION ONLY: the server has
 * already decided where a round stopped and what it did. Each row scales the weapon's own impact, so
 * a pistol and a sniper rifle still differ on the same plate.
 */
export type HitMaterial =
  | "hull"
  | "wall"
  | "door"
  | "glass"
  | "floor"
  | "crate"
  | "machine"
  | "soft"
  | "body"
  | "armor"
  | "shield"
  | "drone";

export interface SurfaceFeel {
  /** Sound family (`WeaponEventSurface`). */
  sound: "metal" | "glass" | "soft" | "body" | "armor" | "shield";
  /** Size of the hit flash and its light. */
  flash: number;
  sparks: number;
  /** How far sparks carry on along the shot instead of being thrown off the face. */
  glance: number;
  /** Pieces knocked off: share of the weapon's own, plus a fixed number. */
  chips: { share: number; add: number; color: string };
  dust: { share: number; add: number; color: string; lifeS: number };
  /** own: the weapon's mark. crack: rounds craze it, energy still burns it. */
  mark: "own" | "crack" | "none";
  markScale: number;
}

export const SURFACE_FEEL: Readonly<Record<HitMaterial, SurfaceFeel>> = {
  // Bare plate rings: the most sparks, the least dust.
  hull: {
    sound: "metal",
    flash: 1,
    sparks: 1.25,
    glance: 0.75,
    chips: { share: 0.7, add: 0, color: "#7b7d88" },
    dust: { share: 0.6, add: 0, color: "#8f8e94", lifeS: 0.5 },
    mark: "own",
    markScale: 1,
  },
  // Painted panel over a frame: paint and filler come off.
  wall: {
    sound: "metal",
    // These panels are pale: more light than this burns out to a white disc.
    flash: 0.6,
    sparks: 0.7,
    glance: 0.4,
    chips: { share: 1.5, add: 1, color: "#b9b4c6" },
    dust: { share: 1.6, add: 0, color: "#b0abba", lifeS: 0.75 },
    mark: "own",
    markScale: 1.1,
  },
  // It slides away, so nothing may stay behind in the opening.
  door: {
    sound: "metal",
    flash: 1,
    sparks: 1.1,
    glance: 0.6,
    chips: { share: 0.8, add: 0, color: "#7b7d88" },
    dust: { share: 0.8, add: 0, color: "#8f8e94", lifeS: 0.5 },
    mark: "none",
    markScale: 0,
  },
  glass: {
    sound: "glass",
    flash: 0.7,
    sparks: 0.15,
    glance: 0.3,
    chips: { share: 1.6, add: 4, color: "#cfeaf4" },
    dust: { share: 0.7, add: 0, color: "#d9ecf2", lifeS: 0.4 },
    mark: "crack",
    markScale: 1,
  },
  // Shots into the deck skip on low and forward.
  floor: {
    sound: "metal",
    flash: 0.9,
    sparks: 1,
    glance: 1,
    chips: { share: 0.8, add: 0, color: "#5d6474" },
    dust: { share: 1.7, add: 1, color: "#8a8b93", lifeS: 0.8 },
    mark: "own",
    markScale: 1.1,
  },
  crate: {
    sound: "metal",
    flash: 0.85,
    sparks: 0.35,
    glance: 0.3,
    chips: { share: 2.2, add: 2, color: "#a88a5c" },
    dust: { share: 1.3, add: 0, color: "#a59a86", lifeS: 0.7 },
    mark: "own",
    markScale: 1.15,
  },
  // The box a machine is hit in is looser than its model, so a mark would hang in the air.
  machine: {
    sound: "metal",
    flash: 1.1,
    sparks: 1.5,
    glance: 0.35,
    chips: { share: 0.8, add: 0, color: "#6d7080" },
    dust: { share: 0.7, add: 1, color: "#55565f", lifeS: 1.1 },
    mark: "none",
    markScale: 0,
  },
  // Padding, bedding, leaves: it swallows the round.
  soft: {
    sound: "soft",
    flash: 0.5,
    sparks: 0.08,
    glance: 0,
    chips: { share: 0.4, add: 1, color: "#c8bfae" },
    dust: { share: 2.2, add: 1, color: "#c4bcae", lifeS: 1 },
    mark: "none",
    markScale: 0,
  },
  body: {
    sound: "body",
    flash: 1.15,
    sparks: 0.7,
    glance: 0.1,
    // Scraps of the suit and its pale lining, never blood. It is what tells a hit from a miss.
    chips: { share: 1, add: 5, color: "#dcdfec" },
    dust: { share: 1.8, add: 2, color: "#d3d0de", lifeS: 0.7 },
    mark: "none",
    markScale: 0,
  },
  armor: {
    sound: "armor",
    flash: 1.25,
    sparks: 1.7,
    glance: 0.7,
    chips: { share: 0.9, add: 3, color: "#9a9ca8" },
    dust: { share: 0.6, add: 0, color: "#7c7a82", lifeS: 0.4 },
    mark: "none",
    markScale: 0,
  },
  shield: {
    sound: "shield",
    flash: 1.1,
    sparks: 0.6,
    glance: 1,
    chips: { share: 0, add: 0, color: "#000000" },
    dust: { share: 0, add: 0, color: "#000000", lifeS: 0.4 },
    mark: "none",
    markScale: 0,
  },
  drone: {
    sound: "metal",
    flash: 1.05,
    sparks: 1.4,
    glance: 0.5,
    chips: { share: 1.2, add: 1, color: "#8f929c" },
    dust: { share: 0.8, add: 0, color: "#4d4e57", lifeS: 0.7 },
    mark: "none",
    markScale: 0,
  },
};

/**
 * Material of something standing in a room, from its component or design id. Words in the id decide,
 * so new furniture needs no entry here; anything unknown is a machine.
 */
export function objectMaterial(id: string | null | undefined): HitMaterial {
  const name = id ?? "";
  if (/halfwall|post(\.|$)|props_walls|poster/.test(name)) return "wall";
  if (/screen/.test(name) && !/shelf/.test(name)) return "glass";
  if (/sofa|bunk|bed|seat|chair|plant|hydroponics|grow/.test(name))
    return "soft";
  if (
    /cargo|crate|case|box_|toolbox|locker|cabinet|shelf|canister|jerry|trolley/.test(
      name,
    )
  )
    return "crate";
  return "machine";
}

/** Whether a worn chest piece stops a round with plate rather than cloth. */
export const isPlateArmor = (chest: string | undefined) =>
  !!chest && /marine|security|salvage|armor/.test(chest);
