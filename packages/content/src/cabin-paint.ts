/**
 * Paint of the ship furniture (#907). Its models name a colour of the ship and how much lighter or
 * darker it is laid on: `cab_secondary_170`. What is the same on every ship (`fix_…`: wood, linen,
 * leaves, mugs) keeps the colour of the model.
 */
import { shipStructurePaint } from "./ship-structure-paint";
import type { ShipTheme } from "./ship-themes";

type RGB = [number, number, number];
/** Feet, joints and handles: nearly black on every ship. */
const DARK: RGB = [0.008, 0.009, 0.024];
const times = (colour: RGB, by: number) =>
  colour.map((v) => Math.min(1, v * by)) as RGB;

function slots(theme: Pick<ShipTheme, "id">): Record<string, RGB> {
  // The strong colours of the hull: small things in the weaker ones of the walls look grey.
  const { hull, rooms } = shipStructurePaint(theme.id);
  const common = {
    primary: rooms.primary,
    secondary: hull.secondary,
    accent: hull.accent,
    trim: hull.trim,
    metal: hull.metal,
    dark: DARK,
  };
  switch (theme.id) {
    // Doors, chairs and beds in the yellow of the hull: its second colour is black or grey, and rooms
    // full of it look washed out. The bodies stay grey, so a kitchen is not one yellow block.
    case "industrial":
      return {
        ...common,
        secondary: times(hull.primary, 0.75),
        accent: rooms.accent,
      };
    case "riftjack":
      return { ...common, secondary: times(hull.trim, 0.62) };
    // Walls and furniture would both be navy.
    case "security":
      return {
        ...common,
        primary: times(hull.metal, 1.7),
        secondary: hull.primary,
      };
    // Black on black: lift the plates so that their edges show.
    case "covert":
      return { ...common, primary: times(rooms.primary, 2.2) };
    default:
      return common;
  }
}
/** Blankets in the colour of the faction: the hanging part, and how much lighter the fold is. The
 * others keep the blue of the model. */
const BLANKET: Partial<Record<ShipTheme["id"], RGB>> = {
  riftjack: [0.42, 0.012, 0.008],
  aurelian: [0.2, 0.045, 0.52],
  industrial: [0.5, 0.115, 0.008],
  crystalline: [0.006, 0.33, 0.37],
};
const painted = new Map<string, Record<string, RGB>>();

/** The colour of a furniture surface, or undefined for any other surface. */
export function cabinPaint(
  theme: Pick<ShipTheme, "id">,
  surface: string,
): RGB | undefined {
  if (surface === "fabric_blue") return BLANKET[theme.id];
  if (surface === "x_quarters_blue_fold") {
    const cloth = BLANKET[theme.id];
    return cloth && times(cloth, 1.7);
  }
  const [, slot, shade] = /^cab_([a-z]+)_(\d+)$/.exec(surface) ?? [];
  return slot ? furnitureColour(theme, slot, Number(shade) / 100) : undefined;
}
/** One colour of the furniture on a ship, lighter or darker. */
export function furnitureColour(
  theme: Pick<ShipTheme, "id">,
  slot: string,
  shade: number,
): RGB | undefined {
  let colours = painted.get(theme.id);
  if (!colours) painted.set(theme.id, (colours = slots(theme)));
  const colour = colours[slot];
  return colour && times(colour, shade);
}
