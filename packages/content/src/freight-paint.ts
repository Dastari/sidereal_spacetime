import type { ShipThemeId } from "./ship-prefab";
import { SHIP_THEMES } from "./ship-themes";

// One-based channel IDs in the Blender UV and the matching inventory mask.
// Channel zero is reserved for protected signals, labels and hazard markings.
export const freightChannels = [
  "primary",
  "secondary",
  "accent",
  "trim",
  "metal",
  "dark",
] as const;

// The seventh surface is the same accent at full strength on the rails.
// Keep most of the original enamel on doors and cylinders for class recognition.
export const freightPaintWeights = [1, 1, 0.32, 1, 1, 1, 1] as const;
export function freightSwatches(
  resolve: (channel: (typeof freightChannels)[number]) => string,
) {
  return [...freightChannels, "accent" as const].map(resolve).join("/");
}

export function freightPaintKey(theme?: ShipThemeId) {
  if (!theme || !Object.hasOwn(SHIP_THEMES, theme)) return "";
  const slots = SHIP_THEMES[theme].slots;
  return freightSwatches(
    (channel) =>
      "#" +
      slots[channel].colour
        .map((v) =>
          Math.round(255 * v ** (1 / 2.2))
            .toString(16)
            .padStart(2, "0"),
        )
        .join(""),
  );
}
