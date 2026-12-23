/** The faction palettes for a person's own clothes and armour. */
import { SHIP_THEMES } from "./ship-themes";

export const GEAR_PAINT_CHANNELS = [
  "suit",
  "trim",
  "accent",
  "insignia",
  "visor",
  "light",
] as const;
export type GearPaintChannel = (typeof GEAR_PAINT_CHANNELS)[number];
export interface GearScheme {
  name: string;
  paint: Record<GearPaintChannel, string>;
}

// The ship kit specifies linear reflectance. Appearance fields are sRGB.
function hex(rgb: readonly number[], factor = 1) {
  return (
    "#" +
    rgb
      .map((value) => {
        const v = Math.min(1, Math.max(0, value * factor));
        return Math.round(
          255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055),
        )
          .toString(16)
          .padStart(2, "0");
      })
      .join("")
  );
}
const schemesOf = (reserved: boolean): GearScheme[] =>
  Object.values(SHIP_THEMES)
    .filter((theme) => !!theme.reserved === reserved)
    .map(({ label, slots: s }) => ({
      name: label.split(" (")[0]!,
      paint: {
        suit: hex(s.primary.colour),
        trim: hex(s.secondary.colour),
        accent: hex(s.dark.colour),
        insignia: hex(s.accent.colour),
        visor: hex(s.glass.colour, 0.13),
        light: hex(s.emit_a.colour),
      },
    }));

/** What players may choose. */
export const PLAYER_GEAR_SCHEMES: readonly GearScheme[] = schemesOf(false);
/** What only a faction's own issue wears. */
export const RESERVED_GEAR_SCHEMES: readonly GearScheme[] = schemesOf(true);

/** Per colour part, out of 255: closer than this looks the same. */
const SAME = 8;
const near = (a: string | undefined, b: string) =>
  !!a &&
  [1, 3, 5].every(
    (i) =>
      Math.abs(
        parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16),
      ) <= SAME,
  );
type GearLook = Partial<Record<GearPaintChannel, string>>;
/** Is this look painted in a reserved palette? One like it counts only when all
 * six colours are the same or look the same, so a plain dark suit is fine. */
export const wearsReservedScheme = (look: GearLook) =>
  RESERVED_GEAR_SCHEMES.some(({ paint }) =>
    GEAR_PAINT_CHANNELS.every((channel) => near(look[channel], paint[channel])),
  );
/** Does this change paint somebody in a reserved palette? Who wears one already
 * may change everything else. */
export const takesReservedScheme = (next: GearLook, before: GearLook = {}) =>
  wearsReservedScheme(next) &&
  GEAR_PAINT_CHANNELS.some((channel) => next[channel] !== before[channel]);
