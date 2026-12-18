import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { channels, type Dye, type Finish } from "./atlas-paint";
import type { LocalTemplate } from "./prefab-ship/ship-view";
import briefs from "./faction-finishes.json";

export const factionFinishes = briefs.map((b) => {
  const theme = SHIP_THEMES[b.id as keyof typeof SHIP_THEMES];
  const dye = Object.fromEntries(
    channels.map((key, i) => [
      key,
      b.colours?.[i] ??
        "#" +
          theme.slots[key].colour
            .map((v) =>
              Math.round(Math.pow(v, 1 / 2.2) * 255)
                .toString(16)
                .padStart(2, "0"),
            )
            .join(""),
    ]),
  ) as Dye;
  return { ...b, dye };
});

export interface AtlasPalette {
  id: string;
  dye: Dye;
  mapping?: Finish["mapping"];
  panels?: Finish["panels"];
}
/** Invert the Atlas swatches' linear-to-display conversion. A finish overlays
 * the six paint slots for any base theme, leaving its lighting and glass intact. */
export function withPalette(
  kit: LocalTemplate,
  palette: AtlasPalette,
): LocalTemplate {
  const paint = Object.fromEntries(
    channels.map((channel) => {
      const hex = palette.dye[channel];
      return [
        channel,
        [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2),
      ];
    }),
  );
  return {
    ...kit,
    panels: palette.panels,
    colours: Object.fromEntries(
      Object.keys(SHIP_THEMES).map((theme) => [theme, paint]),
    ),
    paintMapping: new Map(Object.entries(palette.mapping ?? {})),
  };
}
