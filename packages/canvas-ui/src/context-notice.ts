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
      const w = Math.min(430, area.w);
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
