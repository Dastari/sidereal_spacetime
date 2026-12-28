import type { EmblemId } from "@sidereal/content/ship-prefab";
import { drawEmblemMask } from "@sidereal/render/faction-marks";
import { fixedPicture } from "./ink";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

const drawn = new Map<string, HTMLCanvasElement>();
/** The emblem of a faction in its sign colour: the same mark as on its ships and signs. */
export function drawFactionEmblem(
  ui: CanvasUI,
  r: Rect,
  emblem: Exclude<EmblemId, "none">,
  color: string,
) {
  const key = emblem + color;
  let mask = drawn.get(key);
  if (!mask) {
    if (typeof document === "undefined") return;
    mask = document.createElement("canvas");
    mask.width = mask.height = 96;
    const c = mask.getContext("2d", { willReadFrequently: true });
    if (!c) return;
    drawEmblemMask(c, 96, 96, emblem);
    c.globalCompositeOperation = "source-in";
    c.fillStyle = color;
    c.fillRect(0, 0, 96, 96);
    drawn.set(key, fixedPicture(mask));
  }
  ui.ctx.drawImage(mask, r.x, r.y, r.w, r.h);
}
