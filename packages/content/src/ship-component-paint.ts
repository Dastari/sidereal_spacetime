/**
 * What the parts of a ship wear (issue #885): outside the strong colours of its
 * hull, inside those of its furniture. A model only names its surfaces; here every family says which colour goes on which
 * surface, so a faction needs no list of its own. The colours come from
 * `ship-structure-paint.ts`. Everything else on a ship keeps its usual paint.
 */
import { furnitureColour } from "./cabin-paint";
import type { ShipKitSlot } from "./ship-kit";
import type { ShipThemeId } from "./ship-prefab";
import { SHIP_THEMES } from "./ship-themes";
import {
  shipStructurePaint,
  type ShipStructurePaint,
} from "./ship-structure-paint";

type RGB = readonly [number, number, number];
type Role =
  /** The large plates: the main colour of the hull, or black where that is only a dull grey. */
  | "body"
  /** The strongest colour beside them: cobalt, or the yellow of the raiders. */
  | "bold"
  /** Great pale shapes such as a dish or a mast: like `body`, but in the strong colour where
   * the hull is a dull grey. Black there would look like a hole. */
  | "show"
  /** Feet and rims beside them: strong, or black where the plates beside them are strong. */
  | "edge"
  | "slate"
  | "accent"
  /** Bare cooling plates and the lips of nozzles: grey on every ship. */
  | "metal"
  /** The light of the engines: rings round the nozzles. */
  | "glow";
interface Family {
  /** Models of the family. */
  of: RegExp;
  surfaces: Readonly<Record<string, Role>>;
}

// Orange pipes and all lights are strong already: no entry, they stay.
const FAMILIES: readonly Family[] = [
  // Plain body, coloured panels and barrels.
  {
    of: /^drive\.(ion-drive|thrust-block)/,
    surfaces: {
      primary: "bold",
      secondary: "body",
      trim: "bold",
      accent: "accent",
      plate: "metal",
      blue: "glow",
    },
  },
  // The great fins of these are their primary: pale, so that they stand out from the hull.
  {
    of: /^drive\.resonance/,
    surfaces: {
      primary: "body",
      secondary: "bold",
      trim: "bold",
      accent: "accent",
      plate: "metal",
      blue: "glow",
    },
  },
  {
    of: /^drive\.rcs/,
    surfaces: {
      primary: "body",
      secondary: "slate",
      trim: "bold",
      accent: "accent",
      blue: "glow",
    },
  },
  {
    of: /^drive\.(vtol|warp)/,
    surfaces: {
      primary: "bold",
      secondary: "body",
      trim: "bold",
      accent: "accent",
      blue: "glow",
    },
  },
  {
    of: /^module\.sensor-dish/,
    surfaces: {
      primary: "show",
      secondary: "slate",
      trim: "bold",
      accent: "accent",
    },
  },
  // Flat things without a foot: their frame carries the colour.
  {
    of: /^module\.(docking-port|solar-array)/,
    surfaces: {
      primary: "body",
      secondary: "bold",
      trim: "bold",
      accent: "accent",
    },
  },
  // Raiders: yellow wherever today is yellow or dull grey, with black between.
  {
    of: /^module\.(shield-emitter|radar-array|scanner-mast|relay-beacon|tractor-projector|salvage-arm|docking-clamp)/,
    surfaces: {
      primary: "show",
      secondary: "edge",
      trim: "bold",
      accent: "accent",
    },
  },
  // Lamps: a coloured head on a strong frame, seen against the hull from above.
  {
    of: /^module\.(front-light|spot-light|outside-camera)/,
    surfaces: {
      primary: "show",
      secondary: "bold",
      trim: "edge",
      accent: "accent",
    },
  },
  // The case round the lift, with lids that stand out from it. Its grille and the
  // frames of the lids lie on both, so they are bare metal.
  {
    of: /^module\.drone-bay/,
    surfaces: {
      primary: "show",
      secondary: "metal",
      trim: "edge",
      accent: "accent",
    },
  },
  // Coloured boxes with plain teeth round the fans.
  {
    of: /^(cover$|module\.(radiator|heat-sink))/,
    surfaces: {
      primary: "body",
      secondary: "bold",
      trim: "slate",
      accent: "accent",
      plate: "metal",
    },
  },
];

/** Consoles, seats and beds: the colours of the furniture (`cabin-paint.ts`) that stands beside
 * them, and how much lighter or darker. Bare metal, screens, lamps and cloth stay. Raiders and
 * miners keep the paint of the models: it is yellow and black already. */
const BLACK_AND_YELLOW: ReadonlySet<ShipThemeId> = new Set([
  "riftjack",
  "industrial",
]);
type Inside = readonly [slot: string, shade: number];
const INSIDE: readonly {
  of: RegExp;
  surfaces: Readonly<Record<string, Inside>>;
}[] = [
  // Pale cases in strong frames.
  {
    of: /^(module\.console\.|prop\.props_bridge\.|prop\.props_workrooms\.utility_console)/,
    surfaces: {
      primary: ["primary", 1],
      trim: ["secondary", 1.7],
      secondary: ["secondary", 1.1],
    },
  },
  {
    of: /^(module\.crew-bunk|prop\.props_quarters\.(bunk_bed|bed_single))/,
    surfaces: {
      primary: ["primary", 1],
      trim: ["secondary", 1.7],
      secondary: ["secondary", 1.4],
    },
  },
  {
    of: /^(module\.hydroponics|prop\.props_workrooms\.(grow_hood|planter_row))/,
    surfaces: {
      primary: ["primary", 1],
      trim: ["secondary", 1.7],
      secondary: ["secondary", 1.1],
    },
  },
];
const insides = new Map<string, Inside | undefined>();
const insideOf = (piece: string, surface: string) => {
  const key = `${piece} ${surface}`;
  if (!insides.has(key))
    insides.set(
      key,
      INSIDE.find(({ of }) => of.test(piece))?.surfaces[
        surface.split(/[@~]/)[0]!
      ],
    );
  return insides.get(key);
};

const rules = new Map<string, Role | undefined>();
const ruleOf = (piece: string, surface: string) => {
  const key = `${piece} ${surface}`;
  if (!rules.has(key))
    rules.set(
      key,
      FAMILIES.find(({ of }) => of.test(piece))?.surfaces[
        surface.split(/[@~]/)[0]!
      ],
    );
  return rules.get(key);
};
/** Factions whose parts have this look. */
export const themeWearsParts = (theme: ShipThemeId) => theme !== "covert";

const METAL: RGB = [0.34, 0.35, 0.38];
const chroma = (c: RGB) => Math.max(...c) - Math.min(...c);
/** 0 grey, 1 pure: a pale grey-blue loses against a deep blue. */
const purity = (c: RGB) => chroma(c) / Math.max(...c, 1e-6);
const slotOf = (
  role: Exclude<Role, "glow" | "metal" | "slate">,
  { primary, secondary, trim }: ShipStructurePaint["hull"],
): ShipKitSlot | "slate" => {
  if (role === "accent") return "accent";
  const dull = chroma(primary) < 0.1 && Math.max(...primary) < 0.4;
  if (role === "body" || (role === "show" && !dull))
    return dull ? "slate" : "primary";
  if (role === "edge" && dull) return "slate";
  // A dark hull without a strong second colour shows its signal colour.
  if (
    Math.max(chroma(trim), chroma(secondary)) < 0.1 &&
    Math.max(...primary) < 0.2
  )
    return role === "edge" ? "slate" : "accent";
  return purity(trim) > purity(secondary) ? "trim" : "secondary";
};

/** The crystal, its dark bands and its lamps use one hue, even when the power changes.
 * Use the ship's primary light for the other finishes, including the blue-green crystal fleet. */
export function shieldEmitterLight(theme: ShipThemeId): RGB {
  switch (theme) {
    case "industrial":
      return [1, 0.38, 0.018];
    case "riftjack":
      return [1, 0.089, 0.009];
    case "federation":
      return [0.23, 0.58, 1];
    case "security":
      return [1, 1, 1];
    case "aurelian":
      return [0.43, 0.115, 1];
    default:
      return SHIP_THEMES[theme].slots.emit_a.colour;
  }
}

/** Keep each emitter's lights separate from ordinary lamps that use the same kit slots. */
export function shieldEmitterSurface(piece: string, name: string) {
  return (
    piece.startsWith("module.shield-emitter.") &&
    /^(?:blue|emit_[ab])(?:[@~]|$)/.test(name)
  );
}

// Photovoltaic glass uses the two original cell colours, even on hulls
// that would normally dye blue plastic in their accent colour.
const CELL_BLUE: RGB = [0.02, 0.12, 0.55];
const CELL_NAVY: RGB = [0.022, 0.04, 0.17];
export function solarCellColour(
  piece: string,
  surface?: string,
): RGB | undefined {
  if (!/^(?:far\.)?(?:module\.)?solar-array\./.test(piece)) return;
  const name = surface?.split(/[@~]/)[0];
  return name === "blue"
    ? CELL_BLUE
    : name === "x_bridge_navyblue"
      ? CELL_NAVY
      : undefined;
}

const paints = new Map<ShipThemeId, ShipStructurePaint>();
/** The colour of a surface, or undefined when the model's usual paint stays. */
export function componentPaint(
  theme: ShipThemeId,
  piece: string,
  surface: string,
): RGB | undefined {
  const cell = solarCellColour(piece, surface);
  if (cell) return cell;
  if (shieldEmitterSurface(piece, surface) && surface.startsWith("blue")) {
    const [r, g, b] = shieldEmitterLight(theme);
    return [r * 0.57, g * 0.57, b * 0.57];
  }
  if (!themeWearsParts(theme)) return;
  const inside = insideOf(piece, surface);
  if (inside && !BLACK_AND_YELLOW.has(theme))
    return furnitureColour({ id: theme }, ...inside);
  const role = ruleOf(piece, surface);
  if (!role) return;
  if (role === "metal") return METAL;
  if (role === "glow") {
    // The Federation keeps the blue of the model.
    if (theme === "federation") return;
    const [r, g, b] = SHIP_THEMES[theme].plume;
    return [0.8 * r * r, 0.8 * g * g, 0.8 * b * b];
  }
  let paint = paints.get(theme);
  if (!paint) paints.set(theme, (paint = shipStructurePaint(theme)));
  const slot = role === "slate" ? role : slotOf(role, paint.hull);
  return slot === "slate" ? paint.slate : paint.hull[slot];
}

/** Does this surface wear a colour from the table above? */
export const componentWears = (
  theme: ShipThemeId,
  piece: string,
  surface: string,
) => !!componentPaint(theme, piece, surface);
