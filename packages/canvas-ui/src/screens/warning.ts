import type { ScreenWarning } from "@sidereal/content/world-screens";
import { drawIcon } from "../kit/display/icon";
import { drawText, nameText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";
import { drawArrow } from "./elements";
import type { ScreenLook } from "./themes";

/** One line above the page in use, or the whole glass. Leave out the words
 * before reducing a letter below the limit of the glass. */
export function drawWarning(
  ui: CanvasUI,
  { band }: ScreenLook,
  r: Rect,
  warning: ScreenWarning,
) {
  const { arrow, drill, evacuation, airlock, toDeck } = warning,
    deck = toDeck === undefined ? "" : `Deck ${toDeck}`,
    destination =
      arrow === undefined
        ? "Wait here"
        : deck || (airlock ? "Airlock" : "Way out"),
    prefix = drill ? "Drill · " : evacuation ? "" : "Alert · ",
    words = nameText(prefix + destination),
    short = nameText(
      arrow === undefined
        ? "Wait"
        : deck
          ? deck
          : airlock
            ? "Airlock"
            : drill
              ? "Drill"
              : evacuation
                ? "Exit"
                : "Alert",
    ),
    { x, y, w, h } = r,
    pad = Math.min(w, h) * 0.09,
    wide = w > h * 2.3,
    space = w - pad * 2 - (wide ? h : 0),
    least = ui.screen?.least ?? 16,
    limit = Math.min(h * (wide ? 0.62 : 0.4), space),
    fit = (text: string) =>
      Math.floor(Math.min(limit, (space * 32) / textWidth(ui, text, 32))),
    label = fit(words) >= least ? words : short,
    size = fit(label),
    text = size >= least,
    right = arrow !== undefined && arrow > 0 && arrow < 4,
    beside = wide && text,
    pair =
      beside && arrow !== undefined && textWidth(ui, label, size) <= space - h,
    high = h - 2 * pad - (text && !wide ? size + pad : 0),
    side = Math.min(w - 2 * pad, high),
    cx = x + (beside ? (right ? w - h / 2 : h / 2) : w / 2),
    cy = y + pad + high / 2,
    box = { x: cx - side / 2, y: cy - side / 2, w: side, h: side };
  ui.ctx.fillStyle = band.fill;
  ui.ctx.fillRect(x, y, w, h);
  if (arrow === undefined) drawIcon(ui, box, "warning", { color: band.ink });
  else {
    drawArrow(ui, box, arrow * 45, band.ink);
    if (pair)
      drawArrow(
        ui,
        { ...box, x: x + w - (cx - x) - side / 2 },
        arrow * 45,
        band.ink,
      );
  }
  if (text)
    drawText(
      ui,
      label,
      x + w / 2 + (beside && !pair ? (right ? -h / 2 : h / 2) : 0),
      y + (beside ? (h - size) / 2 : h - pad - size),
      { size, color: band.ink, align: "center" },
    );
}
