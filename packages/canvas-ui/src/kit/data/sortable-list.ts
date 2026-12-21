import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { createDrag } from "./drag";
import { isEnter, isSpace, targetSize } from "./interaction";
import { drawRowContent, type ListRowContent } from "./list-row";
import { colors, drawGlyph } from "./paint";
import { createVirtualList } from "./virtual-list";

/** Move one entry. `to` is its index in the finished list. */
export function moveItem<T>(items: readonly T[], from: number, to: number) {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export interface SortableListProps<T> {
  readonly items: readonly T[];
  readonly keyOf: (item: T) => string;
  readonly row: (item: T, index: number) => ListRowContent;
  readonly onMove: (from: number, to: number) => void;
  readonly rowHeight?: number;
  readonly isLocked?: (item: T) => boolean;
  /** Show the place of each row. */
  readonly numbered?: boolean;
}

/** A list put in order by dragging, or with Space and the arrow keys. */
export function createSortableList<T>(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const list = createVirtualList<T>(ui, id, options);
  const drag = createDrag<string>(ui, { area: list.area });
  /** Lifted from the keyboard: moves apply at once and Escape puts it back. */
  let lifted: { key: string; from: number } | undefined;
  let gap = -1;
  return {
    get lifted() {
      return lifted?.key;
    },
    draw(r: Rect, p: SortableListProps<T>) {
      const rowH = Math.max(p.rowHeight ?? 44, targetSize(ui, 0));
      if (lifted && ui.focus !== list.focusId) lifted = undefined;
      const from = drag.active
        ? p.items.findIndex((item) => p.keyOf(item) === drag.active!.payload)
        : -1;
      if (from >= 0) {
        const v = list.area.viewport;
        gap = Math.max(
          0,
          Math.min(
            p.items.length,
            Math.round((ui.pointerPosition().y - v.y + list.area.y) / rowH),
          ),
        );
      }
      list.draw(r, {
        items: p.items,
        rowHeight: rowH,
        keyOf: p.keyOf,
        labelOf: (item, i) => p.row(item, i).title,
        hint: lifted
          ? "Up and Down move it. Space drops it. Escape puts it back"
          : "Up and Down move. Space lifts a row",
        describe: (item) => ({
          valueText: lifted?.key === p.keyOf(item) ? "lifted" : undefined,
        }),
        render: (item, box, state, i) => {
          const locked = !!p.isLocked?.(item),
            key = p.keyOf(item),
            up = lifted?.key === key || drag.active?.payload === key;
          drawGlyph(
            ui,
            { x: box.x + 6, y: box.y, w: 16, h: box.h },
            locked ? "lock" : "grip",
            locked
              ? colors.textMuted
              : state.hovered || up
                ? colors.primary
                : colors.textMuted,
          );
          const content = p.row(item, i);
          drawRowContent(
            ui,
            `${id}:${key}`,
            { x: box.x + 28, y: box.y + 2, w: box.w - 28, h: box.h - 4 },
            {
              card: true,
              ...content,
              title: p.numbered ? `${i + 1}.  ${content.title}` : content.title,
            },
            { ...state, selected: up, focused: state.focused && !up },
          );
          if (
            from >= 0 &&
            (gap === i || (gap === i + 1 && i === p.items.length - 1))
          ) {
            ui.ctx.fillStyle = colors.primary;
            ui.ctx.fillRect(
              box.x,
              gap === i ? box.y - 1 : box.y + box.h - 2,
              box.w,
              3,
            );
          }
        },
        decorate: (hit, item) => {
          if (p.isLocked?.(item)) return;
          drag.attach(hit, {
            payload: () => p.keyOf(item),
            label: () => p.row(item, 0).title,
            drop: () => {
              if (from < 0 && gap < 0) return;
              const at = p.items.findIndex((x) => p.keyOf(x) === p.keyOf(item));
              const to = gap > at ? gap - 1 : gap;
              if (at >= 0 && to !== at) p.onMove(at, to);
              gap = -1;
            },
          });
        },
        onKey: (e, item, i) => {
          const key = p.keyOf(item);
          if (lifted) {
            const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
            if (by) {
              const to = i + by;
              if (to >= 0 && to < p.items.length) {
                p.onMove(i, to);
                list.focus(key);
              }
              return true;
            }
            if (e.key === "Escape") {
              if (i !== lifted.from) {
                p.onMove(i, lifted.from);
                list.focus(key);
              }
              lifted = undefined;
              return true;
            }
            if (isSpace(e) || isEnter(e)) {
              if (!e.repeat) lifted = undefined;
              return true;
            }
            return true;
          }
          if (isSpace(e) && !e.repeat && !p.isLocked?.(item)) {
            lifted = { key, from: i };
            return true;
          }
          return false;
        },
      });
      drag.draw();
    },
  };
}
