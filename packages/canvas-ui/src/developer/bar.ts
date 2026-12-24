import type { KitTone } from "../kit/display/text";
import { drawBadge } from "../kit/display/badge";
import { buttonWidth, drawButton, drawIconButton } from "../kit/display/button";
import { drawIcon } from "../kit/display/icon";
import { alpha, drawText, textWidth } from "../kit/display/text";
import { drawTabs, type NavItem } from "../kit/overlays/tabs";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { uiTheme } from "@sidereal/ui/theme";

export const DEVELOPER_BAR = 52;

/** One step that can be taken back or done again. */
export interface DeveloperStep {
  readonly label: string;
  readonly run: () => void;
}
export interface DeveloperBarProps {
  readonly workspaces: readonly NavItem[];
  readonly workspace: string;
  readonly openWorkspace: (id: string) => void;
  /** Which world this is, and what the account may do in it. */
  readonly world: { readonly label: string; readonly tone: KitTone };
  readonly access: string;
  readonly search: () => void;
  /** Left out while nothing can be changed. */
  readonly history?: {
    readonly undo?: DeveloperStep;
    readonly redo?: DeveloperStep;
  };
  readonly leave: () => void;
}

/** The strip along the top of developer mode. */
export function drawDeveloperBar(ui: CanvasUI, r: Rect, p: DeveloperBarProps) {
  const c = ui.ctx;
  // Presses here never reach the world behind.
  ui.panels.push(r);
  c.save();
  c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.96);
  c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = palette.gold;
  c.fillRect(r.x, r.y + r.h - 2, r.w, 2);
  c.restore();
  const h = 36,
    y = r.y + (r.h - 2 - h) / 2,
    narrow = r.w < 1180;
  let x = r.x + 16;
  drawIcon(ui, { x, y: y + 7, w: 22, h: 22 }, "wrench", {
    color: palette.gold,
  });
  x += 30;
  if (r.w >= 900)
    x +=
      drawText(ui, "DEVELOPER", x, y + 9, {
        size: 18,
        face: "title",
        tracking: 1.2,
        color: palette.gold,
      }) + 18;

  let right = r.x + r.w - 12;
  const leave = buttonWidth(ui, "Back to the game", {
    icon: "sign-out",
    hint: "F8",
    size: "md",
  });
  const leaveW = narrow ? 44 : leave;
  right -= leaveW;
  if (narrow)
    drawIconButton(
      ui,
      "developer-leave",
      "sign-out",
      "Back to the game",
      { x: right, y, w: leaveW, h },
      p.leave,
    );
  else
    drawButton(
      ui,
      "developer-leave",
      "Back to the game",
      { x: right, y, w: leaveW, h },
      p.leave,
      { icon: "sign-out", hint: "F8" },
    );
  if (p.history)
    for (const [id, icon, name, step] of [
      ["redo", "redo", "Do again", p.history.redo],
      ["undo", "undo", "Undo", p.history.undo],
    ] as const) {
      right -= h + 6;
      drawIconButton(
        ui,
        "developer-" + id,
        icon,
        step ? `${name}: ${step.label}` : `Nothing to ${name.toLowerCase()}`,
        { x: right, y, w: h, h },
        () => step?.run(),
        { disabled: !step },
      );
    }
  right -= 14;
  if (r.w >= 760) {
    drawText(ui, p.access, right, y + 19, {
      size: 12,
      color: palette.muted,
      align: "right",
    });
    drawBadge(ui, right, y - 2, p.world.label, {
      tone: p.world.tone,
      align: "right",
    });
    right -=
      Math.max(
        textWidth(ui, p.access, 12),
        textWidth(ui, p.world.label, 12) + 24,
      ) + 14;
  }
  const searchW = r.w >= 1500 ? 300 : h;
  right -= searchW;
  if (searchW > h)
    drawButton(
      ui,
      "developer-search",
      "Find anything",
      { x: right, y, w: searchW, h },
      p.search,
      { icon: "search", align: "start", hint: "/" },
    );
  else
    drawIconButton(
      ui,
      "developer-search",
      "search",
      "Find anything",
      { x: right, y, w: searchW, h },
      p.search,
    );
  drawTabs(
    ui,
    "developer-workspace",
    { x, y: r.y + 4, w: Math.max(0, right - 14 - x), h: r.h - 8 },
    {
      items: p.workspaces,
      value: p.workspace,
      change: p.openWorkspace,
      variant: "pill",
    },
  );
}
