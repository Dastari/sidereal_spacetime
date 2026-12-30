import { GEAR_PAINT_CHANNELS as paintChannels } from "@sidereal/content/gear-schemes";

import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import type { CanvasUI } from "./toolkit";
export { paintChannels };

export type GearPaint = Pick<CrewAppearance, (typeof paintChannels)[number]>;

export function paintKey(look?: GearPaint) {
  if (!look || !paintChannels.some((k) => look[k])) return "";
  return paintChannels.map((k) => look[k]?.toLowerCase() ?? "").join("/");
}

// The mask stores channel, unpainted highlight and response to white. Keep
// alpha and every unselected pixel exactly as drawn in the factory atlas.
const linear = Float32Array.from({ length: 256 }, (_, n) => (n / 255) ** 2.2);
export function applyPaint(
  pixels: Uint8ClampedArray,
  mask: Uint8ClampedArray,
  key: string,
) {
  const colors = key
    .split("/")
    .map((value) =>
      /^#[0-9a-f]{6}$/i.test(value)
        ? [1, 3, 5].map((i) => linear[parseInt(value.slice(i, i + 2), 16)])
        : undefined,
    );
  for (let i = 0; i < pixels.length; i += 4) {
    if (!mask[i + 3] || !pixels[i + 3]) continue;
    const channel = mask[i] - 1;
    const color = colors[channel];
    if (!color) continue;
    const black = linear[mask[i + 1]],
      span = linear[Math.min(255, mask[i + 1] + mask[i + 2])] - black;
    for (let c = 0; c < 3; c++)
      pixels[i + c] = 255 * (black + span * color[c]) ** (1 / 2.2);
  }
}

// One paint cache per mounted UI. The same picture can be there in several
// colours at once, as freight is; the oldest cells go.
type PaintedCell = {
  base: HTMLImageElement;
  mask: HTMLImageElement;
  x: number;
  y: number;
  size: number;
  key: string;
  tile: HTMLCanvasElement;
};
const caches = new WeakMap<CanvasUI, PaintedCell[]>();
const paintedCellLimit = 64;
export function paintedIcon(
  ui: CanvasUI,
  base: HTMLImageElement,
  mask: HTMLImageElement,
  x: number,
  y: number,
  size: number,
  key: string,
) {
  if (
    !base.complete ||
    !mask.complete ||
    !mask.naturalWidth ||
    mask.naturalWidth !== base.naturalWidth ||
    mask.naturalHeight !== base.naturalHeight ||
    typeof document === "undefined" ||
    !document.createElement
  )
    return;
  let cache = caches.get(ui);
  if (!cache) {
    cache = [];
    caches.set(ui, cache);
  }
  // Standalone thumbnails and atlas cells can all share the same (0, 0).
  const known = cache.find(
    (cell) =>
      cell.key === key &&
      cell.base === base &&
      cell.mask === mask &&
      cell.x === x &&
      cell.y === y &&
      cell.size === size,
  );
  if (known) return known.tile;
  const tile = document.createElement("canvas");
  tile.width = tile.height = size;
  const ctx = tile.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  try {
    const read = (image: HTMLImageElement) => {
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(image, x, y, size, size, 0, 0, size, size);
      return ctx.getImageData(0, 0, size, size);
    };
    const pixels = read(base),
      map = read(mask);
    applyPaint(pixels.data, map.data, key);
    ctx.putImageData(pixels, 0, 0);
  } catch {
    // An unavailable or cross-origin image still has a usable factory crop.
    return;
  }
  if (cache.length >= paintedCellLimit) cache.shift();
  cache.push({ base, mask, x, y, size, key, tile });
  return tile;
}
