import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { alpha } from "./text";

let patch: { ink: string; image: HTMLCanvasElement } | undefined;
/** One dark patch that fades out on all four sides, drawn once for each ground colour. */
function softPatch(ink: string) {
  if (patch?.ink === ink) return patch.image;
  if (typeof document === "undefined") return;
  const image = document.createElement("canvas"),
    size = (image.width = image.height = 64),
    c = image.getContext("2d");
  if (!c) return;
  c.fillStyle = ink;
  c.fillRect(0, 0, size, size);
  c.globalCompositeOperation = "destination-in";
  for (const [x, y] of [
    [size, 0],
    [0, size],
  ]) {
    const g = c.createLinearGradient(0, 0, x, y);
    for (const at of [0, 0.25, 0.5, 0.75, 1]) {
      const ease = `rgba(0, 0, 0, ${at * at * (3 - 2 * at)})`;
      g.addColorStop(at * SOFT, ease);
      g.addColorStop(1 - at * SOFT, ease);
    }
    c.fillStyle = g;
    c.fillRect(0, 0, size, size);
  }
  patch = { ink, image };
  return image;
}
/** Share of the patch that fades, at either end. */
const SOFT = 0.16;
/** Shade behind words that stand straight on the stage: no box, it fades out on its own.
 * `patch` lies round `r`, `foot` darkens everything from `r` down after `soft` of fading. */
export function drawStageShade(
  ui: CanvasUI,
  r: Rect,
  form: "patch" | "foot",
  soft = 28,
) {
  const c = ui.ctx,
    ground = uiTheme.panel.window || uiTheme.surface.panel;
  ui.panels.push(r);
  if (form === "foot") {
    const g = c.createLinearGradient(0, r.y - soft, 0, r.y);
    g.addColorStop(0, alpha(ground, 0));
    g.addColorStop(1, alpha(ground, 0.86));
    c.fillStyle = g;
    c.fillRect(0, r.y - soft, ui.width, ui.height - r.y + soft);
    return;
  }
  const image = softPatch(alpha(ground, 0.8)),
    out = (side: number) => (side * SOFT) / (1 - 2 * SOFT),
    x = out(r.w),
    y = out(r.h);
  if (image) c.drawImage(image, r.x - x, r.y - y, r.w + 2 * x, r.h + 2 * y);
}
