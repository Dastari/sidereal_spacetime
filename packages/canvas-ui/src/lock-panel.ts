import { drawPlate } from "./kit/display/hud";
import { drawText, nameText } from "./kit/display/text";
import { palette, type CanvasUI } from "./toolkit";
import type { Rect } from "./layout";

export interface LockPanel {
  target: string;
  label: string;
  status: string;
  actions: readonly string[];
  grade: number;
}
export const lockPanelHeight = (panel: LockPanel) =>
  66 +
  46 * Math.ceil(panel.actions.length / (panel.actions.length > 4 ? 2 : 1));
export function drawLockPanel(
  ui: CanvasUI,
  r: Rect,
  panel: LockPanel,
  choose: (action: string) => void,
) {
  drawPlate(ui, r, { accent: palette.gold });
  drawText(ui, nameText(panel.label), r.x + 12, r.y + 10, {
    size: 16,
    width: r.w - 24,
    color: palette.text,
  });
  drawText(
    ui,
    panel.grade ? `Grade ${panel.grade} · ${panel.status}` : panel.status,
    r.x + 12,
    r.y + 32,
    {
      size: 14,
      width: r.w - 24,
      color: palette.gold,
    },
  );
  const columns = panel.actions.length > 4 ? 2 : 1;
  const width = (r.w - 16) / columns;
  panel.actions.forEach((action, i) =>
    ui.button(
      "lock-" + panel.target + "-" + action,
      action,
      {
        x: r.x + 8 + (i % columns) * width,
        y: r.y + 56 + Math.floor(i / columns) * 46,
        w: width - 2,
        h: 42,
      },
      () => choose(action),
      {
        selected: action === "Pulse" && panel.status.startsWith("NOW"),
      },
    ),
  );
}
