/**
 * Prefab ship themes (docs/shipyard_player_builder_design.md §12.2): a theme is only a
 * slot -> material table over the nine kit material slots. Geometry never changes per theme.
 * Colours are linear RGB. Federation, Riftjack and Aurelian come from the r004-r008
 * prototype; Industrial and Crystalline are new proposals. None of these five is approved art.
 * Security and Covert are the owner's choices of 2026-12-23.
 */
import type { ShipKitSlot } from "./ship-kit";
import type { EmblemId, ShipThemeId } from "./ship-prefab";

export interface ShipSlotMaterial {
  colour: [number, number, number];
  roughness: number;
  metallic: number;
  /** Tiling detail-bump strength (0 = none). */
  bump: number;
  /** Emissive intensity multiplier (emit slots and glass). */
  emissive?: number;
  /** Glass transparency. */
  alpha?: number;
}

/** A two-colour pattern in a faction's paint. Colours are linear RGB, `cell` is in metres. */
export interface SurfacePattern {
  kind: "checker";
  a: [number, number, number];
  b: [number, number, number];
  rows: number;
  /** Edge of one square on a ship hull, a drone, a person and station parts. */
  cell: { ship: number; drone: number; crew: number; station: number };
}

export interface ShipTheme {
  id: ShipThemeId;
  label: string;
  slots: Record<ShipKitSlot, ShipSlotMaterial>;
  /** Keep the models' own colours outside the slots. Without it they follow the slots too
   * (ship-hull-paint.ts). */
  modelPaint?: true;
  /** 0..1 noise-masked grime/rust amount and its colour. */
  wear: number;
  wearColour: [number, number, number];
  /** Decal ink on dark and on light plates. */
  inkOnDark: [number, number, number];
  inkOnLight: [number, number, number];
  defaultEmblem: EmblemId;
  /** Engine plume colour (presentation only). */
  plume: [number, number, number];
  /** How much the hull plastic mirrors, 1 unless set. A dark paint needs less: the
   * star's reflection on it is brighter than the paint and turns it silver. */
  gloss?: number;
  /** Pattern band on large outer plates; only some factions have one. */
  pattern?: SurfacePattern;
  /** Only the faction's own ships and issue wear it and show its emblem. Players
   * cannot choose them. */
  reserved?: true;
}

const PBR: Record<
  "primary" | "secondary" | "accent" | "trim" | "metal" | "dark",
  [number, number, number]
> = {
  // roughness, metallic, bump (prototype SLOT_PBR)
  primary: [0.48, 0.1, 0.35],
  secondary: [0.42, 0.2, 0.3],
  accent: [0.4, 0.1, 0.35],
  trim: [0.4, 0.45, 0.3],
  // Rougher than the Blender prototype: flat metal at 0.3 roughness mirrored the sky as glowing
  // discs under Babylon image-based lighting.
  metal: [0.5, 0.7, 0.12],
  dark: [0.8, 0.0, 0.0],
};

function theme(
  id: ShipThemeId,
  label: string,
  c: {
    primary: [number, number, number];
    secondary: [number, number, number];
    accent: [number, number, number];
    trim: [number, number, number];
    metal: [number, number, number];
    dark: [number, number, number];
    emitA: [number, number, number];
    emitAStrength: number;
    emitB: [number, number, number];
    emitBStrength: number;
    glass: [number, number, number];
    glassAlpha?: number;
    /** Where the plates are more matt or more satin than usual. */
    roughness?: Partial<Record<keyof typeof PBR, number>>;
  },
  rest: Omit<ShipTheme, "id" | "label" | "slots">,
): ShipTheme {
  const solid = (
    slot: keyof typeof PBR,
    colour: [number, number, number],
  ): ShipSlotMaterial => ({
    colour,
    roughness: c.roughness?.[slot] ?? PBR[slot][0],
    metallic: PBR[slot][1],
    bump: PBR[slot][2],
  });
  return {
    id,
    label,
    slots: {
      primary: solid("primary", c.primary),
      secondary: solid("secondary", c.secondary),
      accent: solid("accent", c.accent),
      trim: solid("trim", c.trim),
      metal: solid("metal", c.metal),
      dark: solid("dark", c.dark),
      emit_a: {
        colour: c.emitA,
        roughness: 0.4,
        metallic: 0,
        bump: 0,
        emissive: c.emitAStrength,
      },
      emit_b: {
        colour: c.emitB,
        roughness: 0.4,
        metallic: 0,
        bump: 0,
        emissive: c.emitBStrength,
      },
      glass: {
        colour: c.glass,
        roughness: 0.04,
        metallic: 0,
        bump: 0,
        emissive: 0.9,
        alpha: c.glassAlpha ?? 0.35,
      },
    },
    ...rest,
  };
}

/** The words on a side of a ship. A faction without any shows its number there. */
export const SHIP_SLOGANS: Partial<Record<ShipThemeId, string>> = {
  federation: "Explore\nBuild\nBelong",
};
export const SHIP_THEMES: Record<ShipThemeId, ShipTheme> = {
  federation: theme(
    "federation",
    "Orion Crest",
    {
      // Reference palette (VERIFY rubric, measured from 3d-rpg-after): charcoal navy
      // #343652/#16182a, crimson #95233c, cyan #3fb8ff, amber #ffb14c. The measured lavender
      // shell (#c8bcd8) was the reference's purple lighting, not pigment: the molded-plastic pass
      // (owner follow-up 2026-09-27) paints the shell a clean cool white-grey #cccccf and keeps
      // trim and metal navy/neutral instead of violet.
      primary: [0.6, 0.6, 0.63],
      secondary: [0.034, 0.037, 0.085],
      accent: [0.3, 0.017, 0.045],
      trim: [0.075, 0.085, 0.15],
      metal: [0.4, 0.41, 0.45],
      dark: [0.008, 0.009, 0.024],
      emitA: [0.05, 0.48, 1.0],
      emitAStrength: 8,
      emitB: [1.0, 0.44, 0.07],
      emitBStrength: 7,
      glass: [0.075, 0.24, 0.34],
      glassAlpha: 0.28,
    },
    {
      modelPaint: true,
      wear: 0,
      wearColour: [0.05, 0.045, 0.04],
      inkOnDark: [0.85, 0.84, 0.8],
      inkOnLight: [0.05, 0.05, 0.08],
      defaultEmblem: "planet",
      plume: [0.35, 0.7, 1.0],
    },
  ),
  riftjack: theme(
    "riftjack",
    "Riftjack (pirate)",
    {
      primary: [0.24, 0.21, 0.19],
      secondary: [0.025, 0.022, 0.022],
      accent: [0.4, 0.025, 0.02],
      trim: [0.7, 0.45, 0.02],
      metal: [0.25, 0.23, 0.22],
      dark: [0.006, 0.005, 0.005],
      emitA: [1.0, 0.28, 0.04],
      emitAStrength: 8,
      emitB: [1.0, 0.05, 0.03],
      emitBStrength: 7,
      glass: [0.9, 0.45, 0.2],
    },
    {
      modelPaint: true,
      wear: 0.35,
      wearColour: [0.11, 0.045, 0.018],
      inkOnDark: [0.8, 0.78, 0.7],
      inkOnLight: [0.8, 0.78, 0.7],
      defaultEmblem: "skull",
      plume: [1.0, 0.51, 0.1],
    },
  ),
  aurelian: theme(
    "aurelian",
    "Hamal Synod (alien)",
    {
      primary: [0.58, 0.52, 0.68],
      secondary: [0.05, 0.025, 0.1],
      accent: [0.7, 0.5, 0.12],
      trim: [0.16, 0.07, 0.26],
      metal: [0.55, 0.48, 0.62],
      dark: [0.01, 0.004, 0.02],
      emitA: [0.85, 0.15, 1.0],
      emitAStrength: 9,
      // Warm cream, not cyan: cyan never stands beside magenta (Art Bible, Ships).
      emitB: [1.0, 0.64, 0.24],
      emitBStrength: 7,
      glass: [0.6, 0.35, 1.0],
    },
    {
      modelPaint: true,
      wear: 0,
      wearColour: [0.1, 0.1, 0.1],
      inkOnDark: [0.9, 0.8, 1.0],
      inkOnLight: [0.2, 0.08, 0.3],
      defaultEmblem: "sun",
      plume: [0.85, 0.3, 1.0],
    },
  ),
  industrial: theme(
    "industrial",
    "Windarra Industrial (mining)",
    {
      primary: [0.55, 0.36, 0.05],
      secondary: [0.07, 0.07, 0.075],
      accent: [0.35, 0.36, 0.38],
      trim: [0.02, 0.02, 0.022],
      metal: [0.42, 0.42, 0.44],
      dark: [0.008, 0.008, 0.008],
      emitA: [1.0, 0.62, 0.1],
      emitAStrength: 7,
      emitB: [0.2, 1.0, 0.4],
      emitBStrength: 6,
      glass: [0.55, 0.75, 0.85],
    },
    {
      modelPaint: true,
      wear: 0.2,
      wearColour: [0.09, 0.07, 0.05],
      inkOnDark: [0.95, 0.75, 0.1],
      inkOnLight: [0.03, 0.03, 0.03],
      defaultEmblem: "gear",
      plume: [1.0, 0.7, 0.3],
    },
  ),
  crystalline: theme(
    "crystalline",
    "Vitreous Nonet (crystalline alien)",
    {
      primary: [0.72, 0.82, 0.86],
      secondary: [0.02, 0.09, 0.12],
      accent: [0.05, 0.55, 0.62],
      trim: [0.12, 0.28, 0.34],
      metal: [0.6, 0.7, 0.75],
      dark: [0.004, 0.012, 0.018],
      emitA: [0.1, 1.0, 0.85],
      emitAStrength: 9,
      // Ice, a paler tone of its first light: violet beside turquoise reads as magenta.
      emitB: [0.5, 0.93, 1.0],
      emitBStrength: 7,
      glass: [0.4, 1.0, 0.95],
    },
    {
      modelPaint: true,
      wear: 0,
      wearColour: [0.1, 0.1, 0.1],
      inkOnDark: [0.4, 1.0, 0.86],
      inkOnLight: [0.02, 0.1, 0.12],
      defaultEmblem: "crystal",
      plume: [0.3, 1.0, 0.9],
    },
  ),
  security: theme(
    "security",
    "Common Watch (security)",
    {
      // Dark navy with white checks (owner choice 2026-12-23). In the game's light a
      // near-black one turns grey, as it did on the uniforms.
      primary: [0.008, 0.0176, 0.0782],
      secondary: [0.0033, 0.006, 0.0212],
      accent: [0.855, 0.88, 0.913],
      trim: [0.171, 0.195, 0.242],
      metal: [0.266, 0.309, 0.381],
      dark: [0.00304, 0.00402, 0.0075],
      emitA: [0.807, 0.871, 1.0],
      emitAStrength: 8,
      emitB: [1.0, 0.44, 0.07],
      emitBStrength: 7,
      glass: [0.075, 0.24, 0.34],
      glassAlpha: 0.28,
    },
    {
      wear: 0,
      gloss: 0.3,
      wearColour: [0.05, 0.05, 0.055],
      inkOnDark: [0.855, 0.88, 0.913],
      inkOnLight: [0.007, 0.0103, 0.0222],
      defaultEmblem: "lamp",
      reserved: true,
      plume: [0.55, 0.72, 1.0],
      pattern: {
        kind: "checker",
        a: [0.896, 0.913, 0.93],
        b: [0.00518, 0.00857, 0.0212],
        rows: 2,
        cell: { ship: 0.5, drone: 0.04, crew: 0.0625, station: 0.25 },
      },
    },
  ),
  covert: theme(
    "covert",
    "Covert",
    {
      // Carbon: near-black grey, tone on tone. Satin edges carry the shape in the dark.
      primary: [0.0437, 0.0482, 0.0578],
      secondary: [0.0116, 0.0137, 0.0176],
      accent: [0.0423, 0.0331, 0.0356],
      trim: [0.0908, 0.107, 0.138],
      metal: [0.178, 0.202, 0.238],
      dark: [0.00335, 0.00368, 0.00478],
      emitA: [0.275, 0.366, 0.462],
      emitAStrength: 1.6,
      emitB: [0.527, 0.191, 0.0452],
      emitBStrength: 1.6,
      glass: [0.00518, 0.00651, 0.00857],
      glassAlpha: 0.62,
      roughness: { primary: 0.62, secondary: 0.7, trim: 0.34 },
    },
    {
      wear: 0,
      wearColour: [0.02, 0.02, 0.022],
      inkOnDark: [0.114, 0.133, 0.165],
      inkOnLight: [0.0116, 0.0137, 0.0176],
      defaultEmblem: "eclipse",
      plume: [0.254, 0.0823, 0.0648],
      reserved: true,
    },
  ),
};

/** Themes that a player may choose, and the one that is chosen already. */
export const offeredThemes = (current?: ShipThemeId) =>
  (Object.keys(SHIP_THEMES) as ShipThemeId[]).filter(
    (id) => id === current || !SHIP_THEMES[id].reserved,
  );

const RESERVED_EMBLEMS: ReadonlySet<EmblemId> = new Set(
  Object.values(SHIP_THEMES)
    .filter(({ reserved }) => reserved)
    .map(({ defaultEmblem }) => defaultEmblem),
);
/** Does a ship show a faction's reserved paint or emblem? */
export const wearsReservedLivery = (ship: {
  theme: ShipThemeId;
  markings: { emblem: EmblemId };
}) =>
  !!SHIP_THEMES[ship.theme]?.reserved ||
  RESERVED_EMBLEMS.has(ship.markings.emblem);
/** The emblems out of `all` that a player may choose, and the present one. */
export const offeredEmblems = (all: readonly EmblemId[], current?: EmblemId) =>
  all.filter((id) => id === current || !RESERVED_EMBLEMS.has(id));

/** Hue of a light in degrees. */
export function lightHue([r, g, b]: readonly [number, number, number]) {
  const most = Math.max(r, g, b),
    span = most - Math.min(r, g, b) || 1,
    sixth =
      most === r
        ? (g - b) / span
        : most === g
          ? 2 + (b - r) / span
          : 4 + (r - g) / span;
  return (sixth * 60 + 360) % 360;
}
/** Does the ship wear cyan light? Nothing on it may shine magenta then (Art Bible, Ships). */
export const lightsCyan = (id: ShipThemeId) =>
  [SHIP_THEMES[id].slots.emit_a, SHIP_THEMES[id].slots.emit_b].some(
    ({ colour }) => {
      const hue = lightHue(colour);
      return hue > 160 && hue < 205;
    },
  );

export const shipTheme = (id: ShipThemeId): ShipTheme => SHIP_THEMES[id];
