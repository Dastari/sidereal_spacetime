import { drawButton } from "../kit/display/button";
import type { KitIcon } from "../kit/display/icon";
import { drawText } from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette, rgba } from "../toolkit";

export interface RailGroup {
  /** The buttons are `${id}-${item.id}`, as with tabs. */
  readonly id: string;
  readonly title?: string;
  readonly items: readonly {
    readonly id: string;
    readonly label: string;
    readonly icon?: KitIcon;
    readonly count?: number;
  }[];
  readonly value: string;
  readonly change: (id: string) => void;
}

const GAP = 4;
/** On a screen with room for it, what would be tabs stays as a list at the left.
 * Says what room is left and how many of the groups the list took; undefined where
 * the page keeps its tabs, as in every window over the game. */
export function drawPageRail(
  ui: CanvasUI,
  r: Rect,
  groups: readonly RailGroup[],
): { rest: Rect; placed: number } | undefined {
  if (ui.screen?.nav !== "list") return;
  const w = Math.min(248, Math.max(190, r.w * 0.16)),
    heading = 30;
  /** Height of a button when this many groups are in the list. */
  const each = (n: number) => {
    const rows = groups.slice(0, n).reduce((sum, g) => sum + g.items.length, 0),
      titles = groups.slice(0, n).filter((g) => g.title).length;
    return (r.h - titles * heading - (n - 1) * 14) / rows - GAP;
  };
  let placed = groups.length;
  while (placed > 1 && each(placed) < 30) placed--;
  const h = Math.min(46, Math.max(30, each(placed)));
  let y = r.y;
  for (const g of groups.slice(0, placed)) {
    if (g.title) {
      drawText(ui, g.title, r.x + 2, y + 4, {
        ...{ size: 15, color: palette.muted, width: w - 4 },
      });
      y += heading;
    }
    for (const item of g.items) {
      drawButton(
        ui,
        `${g.id}-${item.id}`,
        item.label,
        { x: r.x, y, w, h },
        () => g.change(item.id),
        {
          ...{ variant: "ghost", align: "start", icon: item.icon },
          selected: item.id === g.value,
          fontSize: h >= 40 ? 18 : 16,
          ...(item.count && { description: String(item.count) }),
        },
      );
      if (item.count)
        drawText(ui, String(item.count), r.x + w - 12, y + (h - 16) / 2, {
          ...{ size: 16, align: "right", color: palette.blue },
        });
      y += h + GAP;
    }
    y += 14;
  }
  ui.ctx.fillStyle = rgba(palette.line, 0.5);
  ui.ctx.fillRect(r.x + w + 14, r.y, 1, r.h);
  const used = w + 29;
  return { rest: { ...r, x: r.x + used, w: r.w - used }, placed };
}

type Row = Pick<Rect, "x" | "y" | "w">;
/** Parts of a page one after another, each in the column that is the shortest so
 * far. Every part says how high it was. Returns the height of all. */
export function flowColumns(
  r: Row,
  columns: number,
  parts: readonly ((at: Row) => number)[],
  gap = 28,
) {
  const n = Math.max(1, columns),
    w = (r.w - gap * (n - 1)) / n,
    ends = Array.from({ length: n }, () => 0);
  for (const part of parts) {
    const i = ends.indexOf(Math.min(...ends));
    ends[i] += part({ x: r.x + i * (w + gap), y: r.y + ends[i], w });
  }
  return Math.max(...ends);
}
