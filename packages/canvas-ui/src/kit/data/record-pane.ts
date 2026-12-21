import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { clamp, targetSize } from "./interaction";
import {
  alpha,
  boxText,
  colors,
  drawGlyphButton,
  drawStatusMessage,
} from "./paint";

export interface RecordPaneProps {
  /** Whether a record is open. Decides which side a narrow pane shows. */
  readonly open: boolean;
  /** Return to the list. Clear the open record here. */
  readonly onBack: () => void;
  /** Name of the open record, shown beside Back. */
  readonly title?: string;
  readonly list: (r: Rect) => void;
  readonly detail: (r: Rect) => void;
  /** Shown beside the list while nothing is open. */
  readonly emptyTitle?: string;
}

/** A list with the chosen record beside it. The divider can be dragged; below
 * `stackBelow` the record replaces the list and offers a way back. */
export function createRecordPane(
  ui: CanvasUI,
  id: string,
  options: {
    label: string;
    /** Share of the width given to the list. */
    ratio?: number;
    minList?: number;
    minDetail?: number;
    stackBelow?: number;
  },
) {
  const start = options.ratio ?? 0.38;
  let ratio = start,
    /** List width when the divider was pressed. */
    from = 0,
    moved = 0;
  const minList = options.minList ?? 220,
    minDetail = options.minDetail ?? 260;
  return {
    get ratio() {
      return ratio;
    },
    setRatio(next: number) {
      ratio = next;
      ui.invalidate();
    },
    draw(r: Rect, p: RecordPaneProps) {
      if (r.w < (options.stackBelow ?? 600)) {
        if (!p.open) return p.list(r);
        const h = targetSize(ui, 32);
        drawGlyphButton(
          ui,
          `${id}-back`,
          "left",
          "Back to the list",
          { x: r.x, y: r.y, w: h, h },
          p.onBack,
          { framed: true },
        );
        if (p.title)
          boxText(
            ui,
            p.title,
            { x: r.x + h + 10, y: r.y, w: r.w - h - 10, h },
            16,
          );
        p.detail({ x: r.x, y: r.y + h + 8, w: r.w, h: r.h - h - 8 });
        return;
      }
      const divider = 13,
        most = Math.max(minList, r.w - divider - minDetail);
      const w = Math.round(clamp(r.w * ratio, minList, most));
      p.list({ x: r.x, y: r.y, w, h: r.h });
      const right = {
        x: r.x + w + divider,
        y: r.y,
        w: r.w - w - divider,
        h: r.h,
      };
      if (p.open) p.detail(right);
      else
        drawStatusMessage(ui, `${id}-empty`, right, {
          kind: "empty",
          title: p.emptyTitle ?? "Nothing selected",
        });
      const barId = `${id}-divider`,
        live =
          ui.hover === barId || (ui.focus === barId && ui.keyboard) || !!from;
      const x = r.x + w + divider / 2,
        c = ui.ctx;
      c.fillStyle = live ? colors.primary : alpha(colors.border, 0.5);
      c.fillRect(x - (live ? 1 : 0.5), r.y, live ? 2 : 1, r.h);
      if (live) c.fillRect(x - 2, r.y + r.h / 2 - 16, 4, 32);
      const set = (px: number) => {
        ratio = clamp(px, minList, most) / r.w;
      };
      ui.hits.push({
        id: barId,
        label: `Width of ${options.label}`,
        rect: { x: r.x + w, y: r.y, w: divider, h: r.h },
        a11y: {
          role: "slider",
          label: `Width of ${options.label}`,
          valueText: `${Math.round((w / r.w) * 100)}%`,
        },
        press: () => {
          from = w;
          moved = 0;
        },
        drag: (dx) => {
          moved += dx;
          set(from + moved);
        },
        drop: () => {
          from = 0;
        },
        cancel: () => {
          from = 0;
        },
        key: (e) => {
          const step =
            e.key === "ArrowLeft" ? -24 : e.key === "ArrowRight" ? 24 : 0;
          if (step) set(w + step);
          else if (e.key === "Home") set(minList);
          else if (e.key === "End") set(most);
          else if (e.key === "Enter") ratio = start;
          else return false;
          return true;
        },
      });
    },
  };
}
