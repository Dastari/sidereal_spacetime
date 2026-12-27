import { drawPlate } from "./kit/display/hud";
import { drawText } from "./kit/display/text";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export type ContextNotice = {
  title: string;
  lines: readonly string[];
  /** Shown for this long, then gone until it is news again. Absent: it stays. */
  seconds?: number;
};

export const contextNoticeHeight = (notice: ContextNotice) =>
  50 + notice.lines.length * 22;

const WIDTH = 430,
  LEAST = 300,
  GAP = 8;
/** Where that plate goes: in the middle, or as far to the left as the list of jobs needs, which
 * begins at `listX`. Up to `panelX` another panel stands. Without room for both it stays in the
 * middle, and the list has to go under it. */
export function contextNoticeArea(
  width: number,
  listX: number,
  panelX: number,
  limit = WIDTH,
) {
  const left = Math.max(12, panelX + GAP);
  // If the tracker has to move down, keep the notice beside the target window all the same.
  const right =
    listX - GAP - left >= LEAST
      ? Math.min(listX - GAP, width - 12)
      : width - 12;
  const start = right - left >= LEAST ? left : 12;
  const w = Math.min(limit, right - start);
  return { x: Math.max(start, Math.min((width - w) / 2, right - w)), w };
}

/** The plate at the top of the view that tells what the place around you is
 * doing. Pass what holds now on every draw, or nothing. */
export function createContextNotice(ui: CanvasUI) {
  let title: string | undefined,
    since = 0;
  return {
    draw(
      notice: ContextNotice | undefined,
      area: Pick<Rect, "x" | "y" | "w">,
      now = performance.now(),
    ): Rect | undefined {
      if (notice?.title !== title) {
        title = notice?.title;
        since = now;
      }
      if (!notice) return;
      if (notice.seconds !== undefined) {
        const left = since + notice.seconds * 1000 - now;
        if (left <= 0) return;
        ui.wake(Math.max(50, left));
      }
      const w = Math.min(WIDTH, area.w);
      const r = {
        x: area.x + (area.w - w) / 2,
        y: area.y,
        w,
        h: contextNoticeHeight(notice),
      };
      drawPlate(ui, r);
      drawText(ui, notice.title, r.x + 14, r.y + 11, {
        size: 18,
        width: r.w - 28,
      });
      notice.lines.forEach((line, index) =>
        drawText(ui, line, r.x + 14, r.y + 38 + index * 22, {
          size: 15,
          color: palette.muted,
          width: r.w - 28,
        }),
      );
      return r;
    },
  };
}
