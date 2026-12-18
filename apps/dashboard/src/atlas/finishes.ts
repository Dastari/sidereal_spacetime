import {
  PANEL_FLOORS,
  PANEL_WALLS,
  channels,
  type Dye,
  type Finish,
} from "@sidereal/render/atlas-paint";
import {
  factionFinishes as styles,
  type AtlasPalette,
} from "@sidereal/render/faction-finishes";
export { styles };
export {
  withPalette,
  type AtlasPalette,
} from "@sidereal/render/faction-finishes";

/** Atlas exports contain colours and bounded panel controls. Never accept asset paths,
 * new material definitions, or executable callbacks from a palette. */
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
    const { dye, mapping, panels } = data;
    let layout: Finish["panels"];
    if (panels !== undefined) {
      if (!object(panels)) throw Error("Invalid panels");
      const { floor, wall, wear } = panels;
      if (
        typeof floor !== "number" ||
        !Number.isInteger(floor) ||
        !PANEL_FLOORS[floor] ||
        typeof wall !== "number" ||
        !Number.isInteger(wall) ||
        !PANEL_WALLS[wall] ||
        typeof wear !== "number" ||
        !Number.isFinite(wear) ||
        wear < 0 ||
        wear > 1
      )
        throw Error("Invalid panels");
      layout = { floor, wall, wear };
    }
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
        ...(layout && { panels: layout }),
        dye: dye as Dye,
        mapping: mapping as Finish["mapping"],
      };
  }
  throw Error("Invalid Atlas palette");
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
