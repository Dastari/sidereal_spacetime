import { drawIcon } from "../kit/display/icon";
import { clampLines, drawText } from "../kit/display/text";
import { drawPlate } from "../kit/display/hud";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";

export interface DesignerChecklistProps {
  /** "Before the drones can begin". */
  readonly title: string;
  readonly items: readonly {
    readonly id: string;
    readonly label: string;
    readonly done: boolean;
  }[];
  /** What to do next, in words for the player. */
  readonly next?: string;
}
const ROW = 24,
  HEAD = 36,
  TEXT = 18;
const linesOf = (ui: CanvasUI, w: number, { next }: DesignerChecklistProps) =>
  next ? clampLines(ui, next, w - 24, 3, 14).lines : [];
export const designerChecklistHeight = (
  ui: CanvasUI,
  w: number,
  p: DesignerChecklistProps,
) => {
  const lines = linesOf(ui, w, p).length;
  return (
    HEAD + Math.ceil(p.items.length / 2) * ROW + 8 + (lines && lines * TEXT + 6)
  );
};

/** What a ship has and what it still needs, two in a row, and what to do next. */
export function drawDesignerChecklist(
  ui: CanvasUI,
  { x, y, w }: Pick<Rect, "x" | "y" | "w">,
  p: DesignerChecklistProps,
) {
  const h = designerChecklistHeight(ui, w, p),
    first = p.items.findIndex(({ done }) => !done);
  drawPlate(ui, { x, y, w, h }, { opacity: 0.6 });
  drawText(ui, p.title, x + 12, y + 9, {
    ...{ size: 16, face: "title", width: w - 24 },
  });
  const half = (w - 24) / 2,
    rows = Math.ceil(p.items.length / 2);
  p.items.forEach(({ label, done }, i) => {
    // Down the left column first, so that it reads in the order in which one builds.
    const ix = x + 12 + Math.floor(i / rows) * half,
      iy = y + HEAD + (i % rows) * ROW,
      color = done ? palette.green : i === first ? palette.gold : palette.muted;
    if (done || i === first)
      drawIcon(
        ui,
        { x: ix, y: iy + 2, w: 16, h: 16 },
        done ? "check" : "chevron-right",
        { color },
      );
    else {
      const c = ui.ctx;
      c.save();
      c.beginPath();
      c.arc(ix + 8, iy + 10, 4, 0, Math.PI * 2);
      c.strokeStyle = color;
      c.lineWidth = 1.5;
      c.stroke();
      c.restore();
    }
    drawText(ui, label, ix + 24, iy, {
      size: 15,
      width: half - 28,
      color: done || i === first ? undefined : palette.muted,
    });
  });
  linesOf(ui, w, p).forEach((line, i) =>
    drawText(ui, line, x + 12, y + HEAD + rows * ROW + 6 + i * TEXT, {
      ...{ size: 14, color: palette.gold },
    }),
  );
  return h;
}
