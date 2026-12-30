import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";
import { rect } from "./play";
import { drawButton } from "../kit/display/button";
import { drawText } from "../kit/display/text";
import { createStack } from "../kit/display/layout";
import { drawTabs } from "../kit/overlays/tabs";
import { local, scrollState, scrollView } from "../kit/overlays/parts";

export function freightPage(
  ui: CanvasUI,
  r: Rect,
  mode: string,
  change: (id: string) => void,
  status: string,
  color: string,
  ship: string | undefined,
  next: (() => void) | undefined,
  pending: boolean,
) {
  const h = ui.wrap(status, r.w, 15, "body").length * 21;
  const layout = createStack(r, 10);
  drawTabs(ui, "freight-mode", layout.next(48), {
    even: true,
    items: [
      { id: "haul", label: "Haul" },
      { id: "waiting", label: "Waiting" },
    ],
    value: mode,
    change,
  });
  const head = layout.rest();
  let y = head.y;
  if (next) {
    drawButton(
      ui,
      "freight-next-ship",
      (mode === "haul" ? "Fare for " : "Load into ") + (ship || "your ship"),
      rect(r.x, y, r.w, 48),
      next,
      {
        icon: "ship",
        disabled: pending,
        description: "Choose a docked ship",
      },
    );
    y += 56;
  }
  const textH = Math.min(h, 42);
  ui.paragraph(status, rect(r.x, y, r.w, textH), 15, color);
  y += textH + 10;
  return rect(r.x, y, r.w, r.y + r.h - y);
}
export function fuelPage(
  ui: CanvasUI,
  r: Rect,
  ship: string,
  draw: (r: Rect) => number,
) {
  drawText(ui, ship, r.x, r.y, { name: true, size: 19, width: r.w });
  scrollView(
    ui,
    "refuel-options",
    rect(r.x, r.y + 32, r.w, r.h - 32),
    local(ui, "refuel", scrollState),
    draw,
  );
}
export function workshopLayout(r: Rect, controls: boolean, double: boolean) {
  const tall = r.w < 540;
  const dockH = controls ? (double ? 104 : 48) : 0;
  const dock = rect(r.x, r.y + r.h - dockH, r.w, dockH);
  const page = rect(r.x, r.y + 58, r.w, r.h - 58 - (dockH ? dockH + 10 : 0));
  return { tall, page, dock };
}
