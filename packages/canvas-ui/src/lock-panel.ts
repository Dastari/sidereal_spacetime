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
/** A notice of security says who noticed on a line of its own, so that nothing is cut off. */
const statusLines = ({ target, grade, status }: LockPanel) => {
  if (grade) return [`Grade ${grade} · ${status}`];
  const [who, ...what] = status.split(" · ");
  return target === "notice" && what.length > 1
    ? [who!, what.join(" · ")]
    : [status];
};
export const lockPanelHeight = (panel: LockPanel) =>
  48 +
  18 * statusLines(panel).length +
  46 * Math.ceil(panel.actions.length / (panel.actions.length > 4 ? 2 : 1));
export function drawLockPanel(
  ui: CanvasUI,
  r: Rect,
  panel: LockPanel,
  choose: (action: string) => void,
) {
  drawPlate(ui, r, { accent: palette.gold });
  if (panel.grade)
    ui.button(
      "lock-close",
      "×",
      { x: r.x + r.w - 42, y: r.y + 4, w: 38, h: 38 },
      () => choose("Dismiss"),
    );
  drawText(ui, nameText(panel.label), r.x + 12, r.y + 10, {
    size: 16,
    width: r.w - (panel.grade ? 58 : 24),
    color: palette.text,
  });
  statusLines(panel).forEach((line, i) =>
    drawText(ui, line, r.x + 12, r.y + 32 + i * 18, {
      size: 14,
      width: r.w - 24,
      color: palette.gold,
    }),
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

export const lockPage: import("./kit/gallery-page").KitPage = {
  id: "locks",
  title: "Locks and security",
  create(ui) {
    const sample: LockPanel = {
      target: "sample",
      label: "Computer",
      grade: 2,
      status: "Locked",
      actions: ["Use card", "Use code", "Bypass", "Automatic", "Sign in"],
    };
    const panel = { ...sample };
    return ({ area }) => {
      const h = lockPanelHeight(panel);
      drawLockPanel(
        ui,
        { ...area, w: Math.min(260, area.w), h },
        panel,
        (action) => {
          if (action === "Bypass")
            Object.assign(panel, {
              status: "NOW · 1 / 3",
              actions: ["Pulse", "Stop"],
            });
          else if (action === "Sign in")
            Object.assign(panel, {
              status: "Local controls",
              actions: ["Messages", "Open doors", "Lights off", "Sign out"],
            });
          else if (action === "Stop" || action === "Sign out")
            Object.assign(panel, sample);
          else Object.assign(panel, { status: action, actions: ["Stop"] });
          ui.invalidate();
        },
      );
      return h;
    };
  },
};
