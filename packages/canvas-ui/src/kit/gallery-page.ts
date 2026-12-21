import type { Rect } from "../layout";
import type { CanvasUI } from "../toolkit";

export interface KitPageFrame {
  /** Content area. `y` already includes the gallery's scroll offset. */
  readonly area: Rect;
  /** The part of the page currently visible, for virtualised or sticky content. */
  readonly viewport: Rect;
  readonly reducedMotion: boolean;
  /** Seconds since the page opened. Frozen at 0 with reduced motion. */
  readonly time: number;
}
/** One gallery page. `create` runs once and holds the specimens' local state. */
export interface KitPage {
  /** Stable URL segment, unique within its section. */
  readonly id: string;
  readonly title: string;
  /** Draw the page and return the content height it used. */
  readonly create: (ui: CanvasUI) => (frame: KitPageFrame) => number;
}
export interface KitSection {
  readonly id: string;
  readonly title: string;
  readonly pages: readonly KitPage[];
}

/** Lay out labelled specimens in as many equal columns as fit.
 * Returns the height used, including the final gap. */
export function drawSpecimens(
  ui: CanvasUI,
  area: Rect,
  specimens: readonly {
    readonly label: string;
    readonly height: number;
    /** Take the full width instead of a single column. */
    readonly wide?: boolean;
    readonly draw: (r: Rect) => void;
  }[],
  minimum = 260,
  gap = 18,
) {
  const columns = Math.max(1, Math.floor((area.w + gap) / (minimum + gap)));
  const width = (area.w - gap * (columns - 1)) / columns;
  let x = 0,
    y = area.y,
    row = 0;
  for (const item of specimens) {
    if (x > 0 && (item.wide || x >= columns)) {
      y += row + gap;
      x = row = 0;
    }
    const r = {
      x: area.x + x * (width + gap),
      y,
      w: item.wide ? area.w : width,
      h: item.height,
    };
    ui.text(item.label, r.x, r.y, 13, "#8aaac7", r.w);
    item.draw({ ...r, y: r.y + 21 });
    row = Math.max(row, item.height + 21);
    x += item.wide ? columns : 1;
  }
  return y + row + gap - area.y;
}
