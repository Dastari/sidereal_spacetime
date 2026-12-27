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
  66 + 46 * panel.actions.length;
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
  drawText(ui, `Grade ${panel.grade} · ${panel.status}`, r.x + 12, r.y + 32, {
    size: 14,
    width: r.w - 24,
    color: palette.gold,
  });
  panel.actions.forEach((action, i) =>
    ui.button(
      "lock-" + panel.target + "-" + action,
      action,
      { x: r.x + 8, y: r.y + 56 + i * 46, w: r.w - 16, h: 42 },
      () => choose(action),
    ),
  );
}
