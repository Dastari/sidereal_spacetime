import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasKey, type CanvasUI } from "../../toolkit";
import { canvasFont } from "../../typography";
import { chamfer } from "./field";
import { drawFormIcon, type FormIcon } from "./icons";

export interface Suggestion {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly icon?: FormIcon;
  readonly disabled?: boolean;
}
/** Words that start with the query come first, then any other match. */
export function matchSuggestions(
  items: readonly Suggestion[],
  query: string,
  limit = 50,
) {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice(0, limit);
  const rank = ({ label, description = "" }: Suggestion) => {
    const text = label.toLowerCase();
    return text.startsWith(q)
      ? 0
      : text.includes(" " + q)
        ? 1
        : text.includes(q)
          ? 2
          : description.toLowerCase().includes(q)
            ? 3
            : 9;
  };
  return items
    .map((item) => ({ item, rank: rank(item) }))
    .filter((e) => e.rank < 9)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map((e) => e.item);
}

/** The kit panel over a solid base, so nothing below shows through its text. */
export function drawPopup(ui: CanvasUI, r: Rect) {
  chamfer(ui.ctx, r, uiTheme.frame.cornerCut);
  ui.ctx.fillStyle = uiTheme.colors.panel;
  ui.ctx.fill();
  ui.panel(r, true);
}

const ROWS = 6;
/** A list that opens from a text field while typing continues in it.
 * The field forwards its keys to `key` before using them itself. */
export function createSuggestions(ui: CanvasUI, id: string) {
  let index = 0,
    asked = "",
    closed: string | undefined,
    items: readonly Suggestion[] = [],
    pick: (item: Suggestion) => void = () => {},
    open = false;
  const move = (direction: number) => {
    for (let i = 1; i <= items.length; i++) {
      const at = (index + direction * i + items.length * i) % items.length;
      if (items[at].disabled) continue;
      index = at;
      break;
    }
    ui.invalidate();
  };
  const close = () => {
    closed = asked;
    open = false;
    ui.invalidate();
  };
  const choose = (item: Suggestion | undefined) => {
    if (!item || item.disabled) return;
    open = false;
    pick(item);
    ui.invalidate();
  };
  return {
    isOpen: () => open,
    close,
    /** Call first from the field's key handler. True when the list used it. */
    key(e: CanvasKey) {
      if (!open || !items.length || e.ctrlKey || e.metaKey) return false;
      if (e.key === "ArrowDown" || e.key === "ArrowUp")
        move(e.key === "ArrowDown" ? 1 : -1);
      else if (e.key === "Enter" || e.key === "Tab") choose(items[index]);
      else if (e.key === "Escape") close();
      else return false;
      return true;
    },
    /** Submit on each paint while there is something to suggest. `field` is
     * redrawn above the page so it keeps its keyboard and pointer input. */
    draw(options: {
      readonly field: string;
      readonly rect: Rect;
      readonly redraw: () => void;
      /** Where the list lines up. The field itself by default. */
      readonly anchor?: Rect;
      readonly query: string;
      readonly items: readonly Suggestion[];
      readonly pick: (item: Suggestion) => void;
      readonly title?: string;
      readonly loading?: boolean;
      readonly empty?: string;
    }) {
      if (options.query !== asked) {
        asked = options.query;
        index = Math.max(
          0,
          options.items.findIndex((i) => !i.disabled),
        );
        if (closed !== asked) closed = undefined;
      }
      ({ items, pick } = options);
      index = Math.min(index, Math.max(0, items.length - 1));
      const note =
        options.loading && !items.length
          ? "Searching"
          : !items.length
            ? options.empty
            : undefined;
      open = closed === undefined && (items.length > 0 || !!note);
      if (!open) return;
      const touch = ui.pointerType === "touch";
      const row = touch ? 44 : 36;
      const shown = Math.min(ROWS, items.length);
      const head = options.title ? 24 : 0;
      const anchor = options.anchor ?? options.rect;
      const w = Math.min(ui.width - 16, options.anchor ? 280 : options.rect.w);
      const h = head + (note ? 34 : shown * row) + 12;
      const x = Math.max(8, Math.min(ui.width - w - 8, anchor.x));
      const field = options.rect;
      const below = field.y + field.h + 5;
      const y =
        below + h <= ui.height - 6 || field.y - h - 5 < 4
          ? below
          : field.y - h - 5;
      const box: Rect = { x, y, w, h };
      const left = Math.min(box.x, field.x),
        top = Math.min(box.y, field.y);
      ui.overlay({
        id: id + "-list",
        rect: {
          x: left,
          y: top,
          w: Math.max(box.x + box.w, field.x + field.w) - left,
          h: Math.max(box.y + box.h, field.y + field.h) - top,
        },
        initialFocus: options.field,
        dismiss: close,
        draw: () => {
          options.redraw();
          drawPopup(ui, box);
          if (options.title)
            ui.text(
              options.title,
              x + 14,
              y + 10,
              12,
              uiTheme.colors.textMuted,
              w - 28,
            );
          if (note) {
            ui.text(note, x + 14, y + head + 13, 14, palette.muted, w - 28);
            return;
          }
          const first = Math.max(
            0,
            Math.min(items.length - shown, index - shown + 1),
          );
          for (let i = first; i < first + shown; i++)
            drawRow(items[i], i, {
              x: x + 6,
              y: y + head + 6 + (i - first) * row,
              w: w - 12,
              h: row,
            });
          if (items.length > shown) {
            const track = shown * row;
            ui.ctx.fillStyle = palette.line;
            ui.ctx.fillRect(
              x + w - 5,
              y + head + 6 + (first / items.length) * track,
              2,
              (shown / items.length) * track,
            );
          }
        },
      });
    },
  };
  function drawRow(item: Suggestion, i: number, r: Rect) {
    const rowId = `${id}-option-${item.id}`;
    const lit = i === index;
    const c = ui.ctx;
    if (lit || ui.hover === rowId) {
      c.fillStyle = lit ? uiTheme.colors.raised : uiTheme.colors.input;
      c.fillRect(r.x, r.y + 1, r.w, r.h - 2);
    }
    if (lit) {
      c.fillStyle = palette.blue;
      c.fillRect(r.x, r.y + 5, 2.5, r.h - 10);
    }
    let left = r.x + 11;
    if (item.icon) {
      drawFormIcon(
        ui,
        { x: left, y: r.y, w: 16, h: r.h },
        item.icon,
        item.disabled ? uiTheme.colors.textMuted : palette.blue,
      );
      left += 24;
    }
    const room = r.x + r.w - left - 10;
    const name = Math.min(
      room,
      ui.measureWidth(canvasFont(15), item.label) + 1,
    );
    ui.text(
      item.label,
      left,
      r.y + (r.h - 15) / 2,
      15,
      item.disabled ? uiTheme.colors.textMuted : palette.text,
      name,
    );
    if (item.description && room - name > 50)
      ui.text(
        item.description,
        left + name + 12,
        r.y + (r.h - 13) / 2,
        13,
        uiTheme.colors.textMuted,
        room - name - 12,
      );
    ui.hits.push({
      id: rowId,
      label: item.label,
      a11y: {
        role: "option",
        label: item.label,
        description: item.description,
        selected: lit,
        position: { index: i, total: items.length },
      },
      rect: r,
      disabled: item.disabled,
      skipTab: true,
      keepFocus: true,
      action: () => choose(item),
    });
  }
}
