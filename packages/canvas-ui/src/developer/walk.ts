import { palette, type CanvasUI } from "../toolkit";
import type { Rect } from "../layout";
import { ACTION_IDS, type ActionId } from "../input/actions";
import { connectControls, type PlayerControls } from "../input/controls";
import { createTouchControls } from "../input/touch-controls";
import { drawBadge } from "../kit/display/badge";
import { buttonWidth, drawButton, drawIconButton } from "../kit/display/button";
import { drawHintRow, type InputHint } from "../kit/display/input-hint";
import { alpha, drawText, textWidth } from "../kit/display/text";
import { uiTheme } from "@sidereal/ui/theme";

export interface DraftWalkProps {
  /** The ship or station, ready for the screen. */
  readonly name: string;
  /** "Draft · rev 4" */
  readonly detail: string;
  /** Where the feet are: a room and a deck. */
  readonly where: string;
  /** Words in place of the keys: it is being built, or cannot be. */
  readonly wait?: string;
  readonly leave: () => void;
}
const BAR = 52;
const MOVE: readonly InputHint[] = (
  ["forward", "left", "back", "right"] as const
).map((action) => ({ action }));
const hint = (action: ActionId, label: string) => ({
  hint: { action } as InputHint,
  label,
});

/** The strip over a draft that somebody walks through, and what the keys do. */
export function drawDraftWalk(ui: CanvasUI, r: Rect, p: DraftWalkProps) {
  const c = ui.ctx,
    narrow = r.w < 700,
    left = r.x + 16;
  ui.panels.push({ ...r, h: BAR });
  c.save();
  c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.96);
  c.fillRect(r.x, r.y, r.w, BAR);
  c.fillStyle = palette.gold;
  c.fillRect(r.x, r.y + BAR - 2, r.w, 2);
  c.restore();
  const label = "Back to the design",
    y = r.y + 7,
    h = 36,
    leaveW = narrow ? 44 : buttonWidth(ui, label, { icon: "sign-out" }),
    leave: Rect = { x: r.x + r.w - 12 - leaveW, y, w: leaveW, h };
  if (narrow)
    drawIconButton(ui, "draft-walk-leave", "sign-out", label, leave, p.leave);
  else
    drawButton(ui, "draft-walk-leave", label, leave, p.leave, {
      icon: "sign-out",
    });
  const badgeW = textWidth(ui, "NOT PUBLISHED", 12) + 24,
    room = leave.x - left - 12 - (narrow ? 0 : badgeW + 14);
  drawText(ui, p.name, left, r.y + 8, {
    name: true,
    size: 18,
    face: "title",
    width: room,
  });
  drawText(ui, `${p.detail} · ${p.where}`, left, r.y + 31, {
    size: 12,
    color: palette.muted,
    width: room,
  });
  if (!narrow)
    drawBadge(ui, leave.x - 14, r.y + 15, "NOT PUBLISHED", {
      tone: "warning",
      align: "right",
    });
  if (p.wait)
    drawText(ui, p.wait, r.x + r.w / 2, r.y + r.h - 40, {
      size: 14,
      align: "center",
      color: palette.gold,
      width: r.w - 24,
    });
  else if (ui.inputModality !== "pointer")
    drawHintRow(ui, { x: left, y: r.y + r.h - 38, w: r.w - 32, h: 26 }, [
      { hint: MOVE, label: "Walk" },
      hint("sprint", "Run"),
      { hint: { mouse: "left" } as InputHint, label: "Drag to turn" },
      { hint: "Esc", label: "Back" },
    ]);
}

/** Only the stick: there is nothing to use, fire or wear in a draft. */
const NO_BUTTONS: ReadonlySet<ActionId> = new Set(ACTION_IDS);
/** The screen with its keys, controller and thumb stick. `controls` belong to it alone. */
export function createDraftWalkScreen(
  ui: CanvasUI,
  controls: PlayerControls,
  props: () => DraftWalkProps,
) {
  const disconnect = connectControls(ui, controls, () => !ui.blocked());
  controls.toInterface = ({ id }) => {
    if (id !== "menu") return false;
    props().leave();
    return true;
  };
  const touch = createTouchControls(ui, controls, () =>
    controls.device === "touch"
      ? {
          area: { x: 0, y: BAR, w: ui.width, h: ui.height - BAR - 12 },
          now: { situation: "foot", aiming: false, hidden: NO_BUTTONS },
        }
      : undefined,
  );
  ui.escape = () => props().leave();
  ui.draw = () => {
    drawDraftWalk(ui, { x: 0, y: 0, w: ui.width, h: ui.height }, props());
    touch.draw();
  };
  return {
    dispose() {
      touch.dispose();
      disconnect();
    },
  };
}
