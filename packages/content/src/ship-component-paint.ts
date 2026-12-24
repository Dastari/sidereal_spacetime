/**
 * What engines and radiators outside a ship wear (issue #885): the strong colours of its
 * hull. A model only names its surfaces; here every family says which colour goes on which
 * surface, so a faction needs no list of its own. The colours come from
 * `ship-structure-paint.ts`. Everything else on a ship keeps its usual paint.
 */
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
/** Does this surface wear a colour from the table above? `lit`: the rings of the engines too. */
export const componentWears = (piece: string, surface: string, lit = false) => {
  const role = ruleOf(piece, surface);
  return !!role && (lit || role !== "glow");
};

/** Ships whose engines burn in the light of their faction: rings, lamps and flames. A ship
 * is named here only after the owner has said yes to it; the others keep the usual blue. */
const LIT: ReadonlySet<string> = new Set(["au.s.lumen", "au.s.lumen-plan"]);
export const shipWearsEngineLight = (id: string) => LIT.has(id);

/** Factions whose engines and radiators have this look. */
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

const paints = new Map<ShipThemeId, ShipStructurePaint>();
/** The colour of a surface, or undefined when the model's usual paint stays. */
export function componentPaint(
  theme: ShipThemeId,
  piece: string,
  surface: string,
  /** The rings of the engines wear the light of the faction. */
  lit = false,
): RGB | undefined {
  const role = ruleOf(piece, surface);
  if (!role || !themeWearsParts(theme)) return;
  if (role === "metal") return METAL;
  if (role === "glow") {
    // The Federation keeps the blue of the model.
    if (!lit || theme === "federation") return;
    const [r, g, b] = SHIP_THEMES[theme].plume;
    return [0.8 * r * r, 0.8 * g * g, 0.8 * b * b];
  }
  let paint = paints.get(theme);
  if (!paint) paints.set(theme, (paint = shipStructurePaint(theme)));
  const slot = role === "slate" ? role : slotOf(role, paint.hull);
  return slot === "slate" ? paint.slate : paint.hull[slot];
}
