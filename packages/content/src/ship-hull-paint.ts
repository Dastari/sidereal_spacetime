/**
 * Hull paint outside the nine theme slots. The shared hull and airlock models carry extra painted
 * surfaces (walls, decks, thruster rings, fins, door faces, cloth) in colours of their own. A theme
 * either keeps those colours (`modelPaint`) or takes each one from a slot by the table below.
 *
 * Not listed, so the same in every faction: safety yellow and hazard stripes, door, air and fault
 * lamps, machine lights that show a state, screens, rubber, white linen, plants and loose objects.
 */
import type { ShipKitSlot } from "./ship-kit";
import type { ShipTheme } from "./ship-themes";
import { cabinPaint } from "./cabin-paint";
import { gunPaint } from "./ship-gun-paint";

type RGB = [number, number, number];

/** Slot and brightness. Each brightness keeps the step the model has beside that slot. */
const PAINT = new Map<string, readonly [ShipKitSlot, number]>([
  ["white", ["primary", 1.3]],
  ["wall", ["primary", 0.43]],
  ["wall_dark", ["primary", 0.22]],
  ["deck", ["trim", 0.7]],
  ["deck_dark", ["trim", 0.28]],
  ["deck_seam", ["trim", 0.38]],
  ["rotor", ["metal", 1]],
  ["blue", ["accent", 1]],
  ["orange", ["accent", 1.4]],
  ["pink", ["accent", 1.4]],
  ["glass_dark", ["glass", 0.4]],
  ["fabric_blue", ["trim", 1.6]],
  ["x_quarters_blue_fold", ["trim", 2]],
  ["x_bridge_navyblue", ["secondary", 1.2]],
  ["x_walls_cream", ["primary", 0.65]],
  ["x_walls_rail", ["primary", 0.67]],
  ["x_wr_case_greyblue", ["primary", 0.38]],
  ["x_wr_lavender", ["primary", 0.36]],
  ["x_wr_sage", ["primary", 0.36]],
  ["x_wr_lid", ["primary", 0.55]],
  ["x_wr_guard", ["trim", 1.9]],
  ["x_lounge_pale_blue", ["primary", 0.85]],
  ["x_lounge_table_pink", ["accent", 0.7]],
  ["x_lounge_sofa_red", ["accent", 1.5]],
  ["x_lounge_sofa_red_back", ["accent", 0.9]],
  ["x_lounge_sofa_base", ["accent", 0.45]],
  ["x_lounge_suit_red", ["accent", 1.4]],
  ["access.white", ["primary", 1.1]],
  ["access.grey", ["primary", 0.33]],
  ["access.trim", ["trim", 1]],
  ["access.navy", ["secondary", 0.8]],
  ["access.metal", ["metal", 0.78]],
  ["access.red", ["accent", 1.2]],
]);

/** The theme's colour for a painted model surface, or undefined when it keeps its own. */
export function hullPaint(
  theme: Pick<ShipTheme, "id" | "slots" | "modelPaint">,
  material: string,
): RGB | undefined {
  const surface = material.split(/[@~]/)[0];
  // Every faction paints its guns, so that they stand out from the hull.
  const gun = gunPaint(theme, surface);
  if (gun) return [...gun];
  const cabin = cabinPaint(theme, surface);
  if (cabin) return cabin;
  if (theme.modelPaint) return;
  const rule = PAINT.get(surface);
  if (!rule) return;
  const [slot, gain] = rule;
  return theme.slots[slot].colour.map((v) => Math.min(1, v * gain)) as RGB;
}

/** The canopy is tinted glass with a painted glow, so it shifts by the glass slot instead. */
export function canopyShift(
  theme: Pick<ShipTheme, "slots" | "modelPaint">,
  reference: Pick<ShipTheme, "slots">,
): RGB | undefined {
  if (theme.modelPaint) return;
  return theme.slots.glass.colour.map(
    (v, i) => v / reference.slots.glass.colour[i],
  ) as RGB;
}
