import type { CanvasUI } from "../toolkit";
import type { Rect } from "../layout";
import { pageLinks } from "./services";
import { drawText } from "../kit/display/text";
import { rect } from "./play";
/** World controls use the player's separate touch-size setting. */
export function pageScale(requested: number, reading: boolean) {
  return reading ? Math.max(1, requested) : 1;
}
export function sizeSetting(
  ui: CanvasUI,
  r: Pick<Rect, "x" | "y" | "w">,
  set: (value: number) => void,
) {
  drawText(ui, "Page size", r.x, r.y, { size: 16, width: r.w });
  pageLinks(
    ui,
    "phone-size",
    rect(r.x, r.y + 25, r.w, 48),
    ["100%", "125%", "150%"],
    Math.round(ui.scale * 100) + "%",
    (v) => set(parseInt(v, 10) / 100),
  );
  return 78;
}
