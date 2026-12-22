import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { clamp, targetSize } from "./interaction";
import {
  boxText,
  colors,
  drawGlyph,
  hairline,
  textWidth,
  type DataGlyph,
} from "./paint";
import { createScrollArea } from "./scroll-area";

export interface MenuItem {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly glyph?: DataGlyph;
  /** Shows a check mark; the menu stays open so several can be changed. */
  readonly checked?: boolean;
  readonly disabled?: boolean;
  readonly danger?: boolean;
  /** Draw a divider above this item. */
  readonly divided?: boolean;
  readonly run: () => void;
}

/** Popup list of actions for this section's column, row and card menus. */
export function createItemMenu(ui: CanvasUI, id: string) {
  let anchor: Rect | undefined;
  let read: () => readonly MenuItem[] = () => [];
  const area = createScrollArea(ui, `${id}-items`, { label: "Menu" });
  const close = () => {
    anchor = undefined;
    ui.invalidate();
  };
  return {
    isOpen: () => !!anchor,
    close,
    /** Items are read on every paint, so checks stay current. */
    open(at: Rect, items: () => readonly MenuItem[]) {
      anchor = at;
      read = items;
      area.scrollTo({ y: 0 });
      ui.invalidate();
    },
    draw() {
      if (!anchor) return;
      const items = read();
      if (!items.length) return close();
      const row = targetSize(ui, 32),
        divider = 9;
      const content = items.reduce(
        (h, item, i) => h + row + (item.divided && i ? divider : 0),
        0,
      );
      const width = clamp(
        Math.max(
          ...items.map(
            (item) =>
              textWidth(ui, item.label, 15) +
              (item.detail ? textWidth(ui, item.detail, 13) + 18 : 0),
          ),
        ) + 58,
        168,
        Math.max(168, Math.min(340, ui.width - 16)),
      );
      const h = Math.min(content + 12, ui.height - 16);
      const below = anchor.y + anchor.h + 4;
      const rect = {
        x: clamp(anchor.x, 8, Math.max(8, ui.width - width - 8)),
        y:
          below + h <= ui.height - 8
            ? below
            : clamp(anchor.y - h - 4, 8, Math.max(8, ui.height - h - 8)),
        w: width,
        h,
      };
      ui.overlay({
        id,
        rect,
        dismiss: close,
        initialFocus: ui.keyboard
          ? `${id}-${items.find((i) => !i.disabled)?.id}`
          : undefined,
        draw: () => {
          ui.panel(rect, true);
          area.draw(
            { x: rect.x + 6, y: rect.y + 6, w: rect.w - 12, h: rect.h - 12 },
            (view) => {
              let y = view.y;
              const move = (from: number, step: number) => {
                for (let n = 1; n <= items.length; n++) {
                  const next =
                    (from + step * n + items.length * n) % items.length;
                  if (items[next].disabled) continue;
                  ui.focus = `${id}-${items[next].id}`;
                  ui.keyboard = true;
                  return true;
                }
                return true;
              };
              items.forEach((item, i) => {
                if (item.divided && i) {
                  hairline(ui, view.x + 8, y + 4, view.w - 16);
                  y += divider;
                }
                const r = { x: view.x, y, w: view.w, h: row - 2 };
                const itemId = `${id}-${item.id}`;
                ui.button(
                  itemId,
                  "",
                  r,
                  () => {
                    if (item.checked === undefined) close();
                    item.run();
                  },
                  {
                    variant: item.danger ? "danger" : "ghost",
                    disabled: item.disabled,
                    description: item.label,
                    a11y: {
                      role: "option",
                      label: item.label,
                      description: item.detail,
                      checked: item.checked,
                      position: { index: i, total: items.length },
                    },
                  },
                );
                ui.hits.at(-1)!.key = (e) =>
                  e.key === "ArrowDown"
                    ? move(i, 1)
                    : e.key === "ArrowUp"
                      ? move(i, -1)
                      : e.key === "Home"
                        ? move(-1, 1)
                        : e.key === "End"
                          ? move(items.length, -1)
                          : false;
                const tone = item.disabled ? colors.textMuted : colors.text;
                const mark = item.checked ? "check" : item.glyph;
                if (mark)
                  drawGlyph(
                    ui,
                    { x: r.x + 9, y: r.y, w: 14, h: r.h },
                    mark,
                    item.disabled ? colors.textMuted : colors.primary,
                  );
                const detailW = item.detail
                  ? textWidth(ui, item.detail, 13)
                  : 0;
                boxText(
                  ui,
                  item.label,
                  { x: r.x + 31, y: r.y, w: r.w - 41 - detailW, h: r.h },
                  15,
                  tone,
                );
                if (item.detail)
                  boxText(
                    ui,
                    item.detail,
                    { x: r.x, y: r.y, w: r.w - 10, h: r.h },
                    13,
                    colors.textMuted,
                    "end",
                  );
                y += row;
              });
              return y - view.y;
            },
          );
        },
      });
    },
  };
}
export type ItemMenu = ReturnType<typeof createItemMenu>;
