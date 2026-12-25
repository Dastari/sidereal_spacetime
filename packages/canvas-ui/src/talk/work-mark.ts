import { chamfer } from "../kit/display/text";
import { drawIcon } from "../kit/display/icon";
import type { Rect } from "../layout";
import { uiTheme } from "@sidereal/ui/theme";
import { palette, rgba, type CanvasUI } from "../toolkit";

/** Over the head of somebody who has work for the player, or waits for a report (#879). */
export interface WorkMark {
  readonly id: string;
  readonly ready: boolean;
  /** Just above their head, in CSS pixels. */
  readonly x: number;
  readonly y: number;
}
const SIZE = 26,
  TAIL = 6,
  /** It moves in steps, like the words of people: walking paints less often. */
  STEP = 2;
const step = (n: number) => Math.round(n / STEP) * STEP;

/** Changes when the picture has to. */
export const workMarkRevision = (all: readonly WorkMark[]) =>
  all
    .map(({ id, ready, x, y }) => `mark:${id}:${ready}:${step(x)},${step(y)}`)
    .join("|");

/** Gold: work. Green: they wait for a report. It has no control: clicks go to the person. */
export function drawWorkMark(
  ui: CanvasUI,
  mark: WorkMark,
  options: { bounds: Rect; avoid?: readonly Rect[] },
): Rect | undefined {
  const x = step(mark.x),
    y = step(mark.y),
    r = { x: x - SIZE / 2, y: y - TAIL - SIZE, w: SIZE, h: SIZE },
    { bounds, avoid = [] } = options;
  if (
    !Number.isFinite(x + y) ||
    r.x < bounds.x ||
    r.x + r.w > bounds.x + bounds.w ||
    r.y < bounds.y ||
    r.y + r.h > bounds.y + bounds.h ||
    avoid.some(
      (o) =>
        r.x < o.x + o.w &&
        o.x < r.x + r.w &&
        r.y < o.y + o.h &&
        o.y < r.y + r.h,
    )
  )
    return undefined;
  const c = ui.ctx,
    color = mark.ready ? palette.green : palette.gold;
  c.save();
  chamfer(ui, r, 6);
  c.fillStyle = rgba(uiTheme.colors.panel, 0.94);
  c.fill();
  c.strokeStyle = color;
  c.lineWidth = 1.5;
  c.stroke();
  c.beginPath();
  c.moveTo(x - 4, r.y + r.h);
  c.lineTo(x + 4, r.y + r.h);
  c.lineTo(x, y);
  c.closePath();
  c.fillStyle = color;
  c.fill();
  c.restore();
  drawIcon(
    ui,
    { x: r.x + 5, y: r.y + 5, w: SIZE - 10, h: SIZE - 10 },
    mark.ready ? "check" : "task-list",
    { color, weight: 1.2 },
  );
  return r;
}
