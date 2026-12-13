import { SHIP_THEMES } from "@sidereal/content/ship-themes";
import { channels, type Dye, type Finish } from "@sidereal/render/atlas-paint";
import type { LocalTemplate } from "@sidereal/render/prefab-ship";
import briefs from "./briefs.json";

export const styles = briefs.map((b) => {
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

/** Atlas exports contain colour assignments only. Never accept asset paths,
 * new material definitions, or executable callbacks from a palette. */
export interface AtlasPalette {
  id: string;
  dye: Dye;
  mapping?: Finish["mapping"];
}
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
export function readPalette(json: string): AtlasPalette {
  const data: unknown = JSON.parse(json);
  if (
    object(data) &&
    typeof data.id === "string" &&
    styles.some((s) => s.id === data.id) &&
    object(data.dye) &&
    object(data.mapping)
  ) {
    const { dye, mapping } = data;
    if (
      channels.every(
        (k) => typeof dye[k] === "string" && /^#[\da-f]{6}$/i.test(dye[k]),
      ) &&
      Object.values(mapping).every(
        (value) => value === "original" || channels.some((k) => k === value),
      )
    )
      return {
        id: data.id,
        dye: dye as Dye,
        mapping: mapping as Finish["mapping"],
      };
  }
  throw Error("Invalid Atlas palette");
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
    colours: Object.fromEntries(
      Object.keys(SHIP_THEMES).map((theme) => [theme, paint]),
    ),
    paintMapping: new Map(Object.entries(palette.mapping ?? {})),
  };
}

/** Sample the centre of six equal-width swatches in channel order. */
export async function colourStrip(file: File): Promise<Dye> {
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width < 6 || bitmap.width % 6 !== 0)
      throw Error("Use a PNG with six equal swatches in one row.");
    const canvas = document.createElement("canvas");
    canvas.width = 6;
    canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(bitmap, 0, 0, 6, 1);
    const pixels = ctx.getImageData(0, 0, 6, 1).data;
    return Object.fromEntries(
      channels.map((k, i) => [
        k,
        "#" +
          [0, 1, 2]
            .map((n) => pixels[i * 4 + n].toString(16).padStart(2, "0"))
            .join(""),
      ]),
    ) as Dye;
  } finally {
    bitmap.close();
  }
}
export function saveColourStrip(dye: Dye, name: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 384;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  channels.forEach((k, i) => {
    ctx.fillStyle = dye[k];
    ctx.fillRect(i * 64, 0, 64, 64);
  });
  const a = document.createElement("a");
  a.download = name + ".png";
  a.href = canvas.toDataURL();
  a.click();
}
