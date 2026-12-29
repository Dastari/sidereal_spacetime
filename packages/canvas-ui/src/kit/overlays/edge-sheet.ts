/** A page at the right edge of the picture. The rest stays in view, so what the page changes can be
 * seen while it changes. */
import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { GUTTER } from "../data/scroll-area";
import { drawIconButton } from "../display/button";
import { alpha, drawText } from "../display/text";
import { drawTabs, type TabsProps } from "./tabs";

export interface EdgeSheetProps {
  readonly title: string;
  readonly close: () => void;
  readonly tabs?: TabsProps;
  /** Leaves room for a row of buttons under the page. */
  readonly footer?: boolean;
}
export const EDGE_SHEET = 660;
export const edgeSheetGround = () =>
  uiTheme.panel.window || uiTheme.surface.raised;
export const edgeSheetRect = (ui: Pick<CanvasUI, "width" | "height">): Rect => {
  const w = ui.width < 560 ? ui.width : Math.min(EDGE_SHEET, ui.width - 40);
  return { x: ui.width - w, y: 0, w, h: ui.height };
};
/** Draws the sheet and returns the room for its page and for its buttons. */
export function drawEdgeSheet(
  ui: CanvasUI,
  id: string,
  p: EdgeSheetProps,
  r = edgeSheetRect(ui),
) {
  const pad = r.w < 480 ? 16 : 28,
    x = r.x + pad,
    w = r.w - 2 * pad,
    c = ui.ctx;
  ui.panels.push(r);
  c.fillStyle = alpha(edgeSheetGround(), uiTheme.surface.windowOpacity);
  c.fillRect(r.x, r.y, r.w, r.h);
  drawText(ui, p.title.toUpperCase(), x, r.y + 24, {
    ...{ size: 24, name: true, width: w - 52 },
  });
  drawIconButton(
    ui,
    id + "-close",
    "close",
    "Close",
    { x: x + w - 44, y: r.y + 14, w: 44, h: 44 },
    p.close,
    { quiet: true, variant: "ghost" },
  );
  if (p.tabs) drawTabs(ui, id + "-tab", { x, y: r.y + 66, w, h: 40 }, p.tabs);
  const y = p.tabs ? 126 : 76,
    foot = p.footer ? 78 : 16;
  return {
    // The scroll bar stands in the margin, so the rows are as wide as the tabs.
    page: { x, y: r.y + y, w: w + GUTTER, h: Math.max(40, r.h - y - foot) },
    footer: { x, y: r.y + r.h - 58, w, h: 38 },
  };
}
