import type { ShipThemeId } from "./ship-prefab";
import { shipTheme } from "./ship-themes";

/** Proposed station finishes. A spare from a shop, a find or a workshop teaches the same pattern. */
export const STATION_PATTERNS = (
  [
    ["federation", "part.life-support.sm"],
    ["riftjack", "part.battery.sm"],
    ["aurelian", "part.solar-array.sm"],
    ["crystalline", "part.computer-core.sm"],
  ] as const
).map(([theme, sample]) => ({
  id: "station-pattern-" + theme,
  theme,
  sample,
  name: shipTheme(theme).label.replace(/ \(.*\)$/, "") + " station pattern",
}));
export const stationPattern = (id: string) =>
  STATION_PATTERNS.find((p) => p.id === id);
export function stationThemes(known: ReadonlySet<string>): ShipThemeId[] {
  return [
    "industrial",
    ...STATION_PATTERNS.filter((p) => known.has(p.id)).map((p) => p.theme),
  ];
}
