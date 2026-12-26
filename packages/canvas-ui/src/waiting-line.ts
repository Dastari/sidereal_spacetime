import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import { drawButton } from "./kit/display/button";
import { drawText } from "./kit/display/text";
import type { KitPage } from "./kit/gallery-page";

export interface WaitingLine {
  place: number;
  total: number;
  paused: boolean;
  cancel: () => void;
}

/** The game never predicts a wait from the size of the line. */
export function drawWaitingLine(ui: CanvasUI, box: Rect, line: WaitingLine) {
  const pad = box.h < 230 ? 16 : 24,
    left = box.x + pad,
    top = box.y + pad,
    width = box.w - 2 * pad,
    buttonY = box.y + box.h - pad - 50;
  const title = line.paused ? "Entry paused" : "Waiting to play",
    position = `You are number ${line.place} of ${line.total}`,
    note = line.paused
      ? "The game is running slowly. You’ll join automatically when it recovers."
      : "Keep this page open. You’ll join automatically when a place opens.";
  ui.panel(box, true);
  drawText(ui, title, left, top, { size: 15, color: palette.blue, width });
  drawText(ui, position, left, top + 24, {
    size: 25,
    least: 15,
    color: palette.text,
    width,
  });
  ui.paragraph(
    note,
    { x: left, y: top + 61, w: width, h: buttonY - top - 65 },
    16,
    palette.muted,
  );
  drawButton(
    ui,
    "cancel-line",
    "Leave line and sign out",
    { x: left, y: buttonY, w: width, h: 50 },
    line.cancel,
  );
  ui.canvas.setAttribute("aria-description", `${title}. ${position}. ${note}`);
}

export const waitingLinePage: KitPage = {
  id: "waiting-line",
  title: "Waiting to play",
  create:
    (ui) =>
    ({ area }) => {
      for (const [i, paused] of [false, true].entries())
        drawWaitingLine(
          ui,
          { ...area, y: area.y + i * 258, w: Math.min(area.w, 420), h: 242 },
          {
            place: 3,
            total: 7,
            paused,
            cancel: () => {},
          },
        );
      return 500;
    },
};
