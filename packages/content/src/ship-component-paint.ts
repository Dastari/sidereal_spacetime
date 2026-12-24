/**
 * What the outside parts of a ship wear beside a hull built from layers (issue #885):
 * engines, thrusters, radiators, sensors and the like. Machines and furniture inside keep
 * their own colours. A model only names its surfaces; here every family says which colour of
 * the ship's own paint goes on which surface, so a faction and a repaint need no list of
 * their own. The colours come from `ship-structure-paint.ts`, which also paints the hull.
 */
import type { ShipKitSlot } from "./ship-kit";
import type { ShipThemeId } from "./ship-prefab";
import { SHIP_THEMES } from "./ship-themes";
import {
  shipStructurePaint,
  type ShipStructurePaint,
} from "./ship-structure-paint";

type RGB = readonly [number, number, number];
/** A colour of the ship: a slot, `slate`, `deep`, or one of the parts below that a faction fills
 * with the slot that suits it. Then how much lighter or darker. */
type Role =
  /** The large plates: the main colour of the hull, or black where that is only a dull grey. */
  | "body"
  /** The strongest colour beside them: cobalt, or the yellow of the raiders. */
  | "bold"
  /** Great pale shapes such as a dish: like `body`, but in the strong colour where the hull is
   * a dull grey. Black there would look like a hole. */
  | "show"
  /** Feet and rims beside them: strong, or black where the plates beside them are strong. */
  | "edge"
  /** The light of the engines: rings round the nozzles. */
  | "glow";
type Paint = readonly [
  colour: ShipKitSlot | "slate" | "deep" | Role,
  shade?: number,
];
interface Family {
  /** Models of the family. */
  of: RegExp;
  surfaces: Readonly<Record<string, Paint>>;
}

// Orange pipes and all lights are strong already: no entry, they stay.
const FAMILIES: readonly Family[] = [
  // The great fins of these are their primary: pale, so that they stand out from the hull.
  {
    of: /^drive\.resonance/,
    surfaces: {
      primary: ["body"],
      secondary: ["bold"],
      trim: ["bold"],
      accent: ["accent"],
      blue: ["glow"],
    },
  },
  // Plain body, coloured panels and barrels.
  {
    of: /^drive\.(?!rcs)/,
    surfaces: {
      primary: ["bold"],
      secondary: ["body"],
      trim: ["bold"],
      accent: ["accent"],
      blue: ["glow"],
    },
  },
  {
    of: /^drive\.rcs/,
    surfaces: {
      primary: ["body"],
      secondary: ["slate"],
      trim: ["bold"],
      accent: ["accent"],
      blue: ["glow"],
    },
  },
  // The hoods, doors and shutters over them (`ship-covers.ts`).
  {
    of: /^cover$/,
    surfaces: {
      primary: ["body"],
      secondary: ["bold"],
      trim: ["slate"],
      accent: ["accent"],
    },
  },
  // Coloured boxes with plain teeth round the fans.
  {
    of: /^module\.(radiator|heat-sink)/,
    surfaces: {
      primary: ["body"],
      secondary: ["bold"],
      trim: ["slate"],
      accent: ["accent"],
    },
  },
  {
    of: /^module\.sensor-dish/,
    surfaces: {
      primary: ["show"],
      secondary: ["slate"],
      trim: ["bold"],
      accent: ["accent"],
    },
  },
  // Flat things without a foot: their frame carries the colour.
  {
    of: /^module\.(docking-port|solar-array)/,
    surfaces: {
      primary: ["body"],
      secondary: ["bold"],
      trim: ["bold"],
      accent: ["accent"],
    },
  },
  // Raiders: yellow wherever today is yellow or dull grey, with black between.
  {
    of: /^module\.(shield-emitter|radar-array|scanner-mast|relay-beacon|tractor-projector|salvage-arm|docking-clamp)/,
    surfaces: {
      primary: ["show"],
      secondary: ["edge"],
      trim: ["bold"],
      accent: ["accent"],
    },
  },
];

const rules = new Map<string, Paint | undefined>();
const familyOf = (piece: string) => FAMILIES.find(({ of }) => of.test(piece));
const ruleOf = (piece: string, surface: string) => {
  const key = `${piece} ${surface}`;
  if (!rules.has(key))
    rules.set(key, familyOf(piece)?.surfaces[surface.split(/[@~]/)[0]!]);
  return rules.get(key);
};
/** Models made for this structure say it themselves: `hull_<colour>`. */
const spoken = (surface: string) => /^hull_([a-z]+)/.exec(surface)?.[1];
const METAL: RGB = [0.34, 0.35, 0.38];
/** Does this surface wear a colour from the table above? */
export const componentWears = (piece: string, surface: string) =>
  !!spoken(surface) || !!ruleOf(piece, surface);

const chroma = (c: RGB) => Math.max(...c) - Math.min(...c);
/** 0 grey, 1 pure: a pale grey-blue loses against a deep blue. */
const purity = (c: RGB) => chroma(c) / Math.max(...c, 1e-6);
const slotOf = (
  role: Exclude<Role, "glow">,
  { primary, secondary, trim }: ShipStructurePaint["hull"],
): ShipKitSlot | "slate" => {
  const dull = chroma(primary) < 0.1 && Math.max(...primary) < 0.4;
  if (role === "body" || (role === "show" && !dull))
    return dull ? "slate" : "primary";
  if (role === "edge" && dull) return "slate";
  const best = purity(trim) > purity(secondary) ? "trim" : "secondary";
  // A dark hull without a strong second colour shows its signal colour.
  if (
    Math.max(chroma(trim), chroma(secondary)) < 0.1 &&
    Math.max(...primary) < 0.2
  )
    return role === "edge" ? "slate" : "accent";
  return best;
};

const paints = new Map<ShipThemeId, ShipStructurePaint>();
/** The colour of a surface, or undefined when the model's usual paint stays. */
export function componentPaint(
  theme: ShipThemeId,
  piece: string,
  surface: string,
): RGB | undefined {
  const own = spoken(surface);
  if (own === "metal") return METAL;
  const rule = own ? ([own] as unknown as Paint) : ruleOf(piece, surface);
  if (!rule) return;
  let paint = paints.get(theme);
  if (!paint) paints.set(theme, (paint = shipStructurePaint(theme)));
  if (rule[0] === "glow")
    // The Federation keeps the blue of the model.
    return theme === "federation"
      ? undefined
      : (SHIP_THEMES[theme].plume.map((v) => 0.8 * v * v) as unknown as RGB);
  const [wish, shade = 1] = rule,
    colour =
      wish === "bold" || wish === "body" || wish === "show" || wish === "edge"
        ? slotOf(wish, paint.hull)
        : wish,
    base =
      colour === "slate" || colour === "deep"
        ? paint[colour]
        : paint.hull[colour];
  return base.map((v) => Math.min(1, v * shade)) as unknown as RGB;
}
