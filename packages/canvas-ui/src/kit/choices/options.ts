import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import { control, isPressed, targetHeight } from "./input";
import {
  cell,
  type ChoiceIcon,
  chamfer,
  colors,
  countText,
  fade,
  glyph,
  iconBox,
  line,
  textWidth,
} from "./paint";

export interface ChoiceOption<T extends string = string> {
  readonly value: T;
  readonly label: string;
  readonly description?: string;
  readonly icon?: ChoiceIcon;
  /** How many things the option stands for. Never repeat it in `label`. */
  readonly count?: number;
  /** Short trailing text, for example an offset or a mass. */
  readonly detail?: string;
  /** Consecutive options with the same group share a heading. */
  readonly group?: string;
  readonly disabled?: boolean;
  /** Why the option is disabled. Replaces the description. */
  readonly reason?: string;
  /** Extra words that searches match. */
  readonly keywords?: string;
}
/** Extra row state used by trees and checklists. */
export interface ListRow<T extends string = string> extends ChoiceOption<T> {
  readonly depth?: number;
  /** Set on rows with children: whether they are shown. */
  readonly expanded?: boolean;
  readonly mark?: boolean | "mixed";
  /** Picking the row opens further choices, so it shows an arrow. */
  readonly children?: readonly unknown[];
}

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
const searchText = new WeakMap<object, string>();
function haystack(o: ChoiceOption) {
  let text = searchText.get(o);
  if (text === undefined) {
    text = plain(
      [o.label, o.description, o.group, o.keywords].filter(Boolean).join(" "),
    );
    searchText.set(o, text);
  }
  return text;
}
/** Every typed word must match. Labels that start with the query come first,
 * unless the list has groups, whose order stays as authored. */
export function filterOptions<O extends ChoiceOption>(
  options: readonly O[],
  query: string,
): readonly O[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return options;
  const found = options.filter((o) => {
    const text = haystack(o);
    return words.every((w) => text.includes(w));
  });
  if (options.some((o) => o.group)) return found;
  const starts = (o: O) => (haystack(o).startsWith(words[0]) ? 0 : 1);
  return found.sort((a, b) => starts(a) - starts(b));
}

export interface OptionListProps<T extends string = string> {
  readonly label: string;
  readonly options: readonly ListRow<T>[];
  readonly query?: string;
  readonly selected?: (value: T) => boolean;
  readonly pick: (option: ListRow<T>) => void;
  /** Open or close a row that has children. */
  readonly expand?: (option: ListRow<T>, open: boolean) => void;
  /** Focus stays on this control, typically a search field. */
  readonly focusId?: string;
  readonly loading?: boolean;
  /** What failed. Shows Retry when `retry` is set. */
  readonly error?: string;
  readonly retry?: () => void;
  readonly empty?: string;
  /** Offer the typed text as a new option when nothing has that exact label. */
  readonly create?: (text: string) => void;
  /** Draw a check box on every row. */
  readonly checks?: boolean;
  /** Enter does not take a row yet, so none is marked. */
  readonly unmarked?: boolean;
  /** Leave filtering to the source of the options. */
  readonly unfiltered?: boolean;
}
interface Placed<T extends string> {
  readonly option?: ListRow<T>;
  readonly heading?: string;
  readonly create?: string;
  readonly y: number;
  readonly h: number;
}
const HEADING = 26;

/** A scrolling list with one highlighted row. Only visible rows are painted,
 * so it accepts thousands of options. Keep the `options` array between paints:
 * its layout is rebuilt when the array changes. */
export function createOptionList<T extends string>(ui: CanvasUI, id: string) {
  let active: string | undefined,
    scroll = 0,
    limit = 0,
    view = 0,
    reveal: boolean | "centre" = false;
  let typed = "",
    typedAt = -1e9;
  let layout: {
    options: readonly ListRow<T>[];
    query: string;
    touch: boolean;
    create: boolean;
    rows: Placed<T>[];
    height: number;
  } | null = null;
  const CREATE = "\0create";
  const keyOf = (row: Placed<T>) =>
    row.create !== undefined ? CREATE : row.option?.value;
  const usable = (row: Placed<T>) =>
    row.create !== undefined || (!!row.option && !row.option.disabled);

  function rowsFor(p: OptionListProps<T>) {
    const query = (p.query ?? "").trim();
    const touch = ui.pointerType === "touch";
    if (
      layout &&
      layout.options === p.options &&
      layout.query === query &&
      layout.touch === touch &&
      layout.create === !!p.create
    )
      return layout;
    const shown = p.unfiltered ? p.options : filterOptions(p.options, query);
    const rows: Placed<T>[] = [];
    let y = 0,
      group: string | undefined;
    for (const option of shown) {
      if (option.group !== group) {
        group = option.group;
        if (group) {
          rows.push({ heading: group, y, h: HEADING });
          y += HEADING;
        }
      }
      const h = targetHeight(ui, option.description || option.reason ? 46 : 34);
      rows.push({ option, y, h });
      y += h;
    }
    if (
      p.create &&
      query &&
      !p.options.some((o) => plain(o.label) === plain(query))
    ) {
      const h = targetHeight(ui, 36);
      rows.push({ create: query, y, h });
      y += h;
    }
    const changedQuery = layout && layout.query !== query;
    layout = {
      options: p.options,
      query,
      touch,
      create: !!p.create,
      rows,
      height: y,
    };
    // Typing starts again from the best match; otherwise keep the highlighted item.
    if (changedQuery || !rows.some((r) => keyOf(r) === active && usable(r))) {
      if (changedQuery) scroll = 0;
      const next =
        (changedQuery
          ? undefined
          : rows.find(
              (r) => r.option && p.selected?.(r.option.value) && usable(r),
            )) ?? rows.find(usable);
      active = next && keyOf(next);
    }
    return layout;
  }
  function choose(p: OptionListProps<T>, row: Placed<T>) {
    if (row.create !== undefined) p.create?.(row.create);
    else if (row.option && !row.option.disabled) {
      active = row.option.value;
      p.pick(row.option);
    }
  }
  function step(rows: readonly Placed<T>[], from: number, by: 1 | -1) {
    for (let i = from + by; i >= 0 && i < rows.length; i += by)
      if (usable(rows[i])) return i;
    return -1;
  }
  function key(e: CanvasKey, p: OptionListProps<T>): boolean {
    const { rows } = rowsFor(p);
    const typing = !!p.focusId;
    const at = rows.findIndex((r) => keyOf(r) === active);
    const go = (index: number) => {
      if (index < 0) return;
      active = keyOf(rows[index]);
      reveal = true;
    };
    const option = rows[at]?.option;
    switch (e.key) {
      case "ArrowDown":
        go(step(rows, at, 1) < 0 ? step(rows, -1, 1) : step(rows, at, 1));
        return true;
      case "ArrowUp": {
        const up = at < 0 ? -1 : step(rows, at, -1);
        go(up < 0 ? step(rows, rows.length, -1) : up);
        return true;
      }
      case "PageDown":
      case "PageUp": {
        const by = e.key === "PageDown" ? 1 : -1;
        const target = (rows[at]?.y ?? 0) + by * Math.max(40, view - 40);
        let best = -1;
        rows.forEach((row, i) => {
          if (
            usable(row) &&
            (best < 0 ||
              Math.abs(row.y - target) < Math.abs(rows[best].y - target))
          )
            best = i;
        });
        go(best);
        return true;
      }
      case "Home":
      case "End":
        if (typing) return false;
        go(e.key === "Home" ? step(rows, -1, 1) : step(rows, rows.length, -1));
        return true;
      case "ArrowRight":
      case "ArrowLeft": {
        if (typing || !p.expand || !option) return false;
        const open = e.key === "ArrowRight";
        if (option.expanded !== undefined && option.expanded !== open)
          p.expand(option, open);
        else if (!open) {
          for (let i = at - 1; i >= 0; i--)
            if ((rows[i].option?.depth ?? 0) < (option.depth ?? 0)) {
              go(i);
              break;
            }
        } else if (option.expanded) go(step(rows, at, 1));
        return true;
      }
      case "Enter":
        if (!e.repeat && at >= 0) choose(p, rows[at]);
        return true;
      case " ":
        if (typing) return false;
        if (performance.now() - typedAt > 700 || !typed) {
          if (!e.repeat && at >= 0) choose(p, rows[at]);
          return true;
        }
    }
    if (typing || e.key.length !== 1) return false;
    const now = performance.now();
    typed = (now - typedAt > 700 ? "" : typed) + plain(e.key);
    typedAt = now;
    // One repeated letter cycles; a longer prefix refines from the current row.
    const cycle = [...typed].every((ch) => ch === typed[0]);
    const prefix = cycle ? typed[0] : typed;
    const start = cycle ? at + 1 : Math.max(0, at);
    for (let n = 0; n < rows.length; n++) {
      const i = (start + n) % rows.length;
      const o = rows[i].option;
      if (o && !o.disabled && plain(o.label).startsWith(prefix)) {
        go(i);
        break;
      }
    }
    return true;
  }
  function drawRow(p: OptionListProps<T>, row: Placed<T>, r: Rect) {
    if (row.heading !== undefined) {
      line(
        ui,
        row.heading.toUpperCase(),
        { x: r.x + 8, y: r.y + 5, w: r.w - 16, h: r.h - 5 },
        { size: 12, color: colors.primary },
      );
      return;
    }
    const o = row.option;
    const rowId = `${id}-row-${row.create !== undefined ? "create" : o!.value}`;
    const disabled = !!o?.disabled;
    const chosen = !!o && !!p.selected?.(o.value);
    const isActive = active === keyOf(row);
    const box = { x: r.x, y: r.y + 1, w: r.w, h: r.h - 2 };
    cell(ui, box, {
      selected: chosen && !p.checks,
      // While typing, Enter takes this row, so it is marked for mouse users too.
      active:
        isActive &&
        !p.unmarked &&
        (ui.inputModality !== "pointer" || !!(p.focusId && p.query)),
      hovered: ui.hover === rowId,
      pressed: isPressed(ui, rowId),
      disabled,
    });
    let left = r.x + 8 + (o?.depth ?? 0) * 16;
    const ink = disabled ? colors.textMuted : colors.text;
    if (p.expand) {
      if (o?.expanded !== undefined) {
        const at = { x: left - 4, y: r.y, w: 22, h: r.h };
        glyph(
          ui,
          o.expanded ? "down" : "right",
          iconBox(at, 13),
          colors.primary,
        );
      }
      left += 18;
    }
    if (p.checks && o) {
      drawCheckMark(
        ui,
        iconBox({ x: left, y: r.y, w: 16, h: r.h }, 16),
        o.mark ?? chosen,
        disabled,
      );
      left += 24;
    }
    if (row.create !== undefined)
      glyph(
        ui,
        "plus",
        iconBox({ x: left, y: r.y, w: 16, h: r.h }, 14),
        colors.primary,
      );
    else
      o!.icon?.(
        ui,
        iconBox({ x: left, y: r.y, w: 22, h: r.h }, 20),
        disabled ? colors.textMuted : colors.primary,
      );
    if (row.create !== undefined) left += 24;
    else if (o!.icon) left += 30;
    let right = r.x + r.w - 8;
    if (o?.children && !p.expand) {
      glyph(
        ui,
        "right",
        iconBox({ x: right - 13, y: r.y, w: 13, h: r.h }, 12),
        disabled ? colors.textMuted : colors.primary,
      );
      right -= 20;
    } else if (disabled) {
      glyph(
        ui,
        "lock",
        iconBox({ x: right - 13, y: r.y, w: 13, h: r.h }, 12),
        colors.textMuted,
      );
      right -= 20;
    } else if (chosen && !p.checks) {
      glyph(
        ui,
        "check",
        iconBox({ x: right - 14, y: r.y, w: 14, h: r.h }, 14),
        colors.primary,
      );
      right -= 21;
    }
    const tail =
      o?.detail ?? (o?.count !== undefined ? countText(o.count) : "");
    if (tail) {
      const w = Math.min((right - left) * 0.45, textWidth(ui, tail, 13) + 1);
      line(
        ui,
        tail,
        { x: right - w, y: r.y, w, h: r.h },
        { size: 13, color: colors.textSecondary, align: "right" },
      );
      right -= w + 8;
    }
    const w = Math.max(0, right - left);
    const second = disabled ? (o?.reason ?? o?.description) : o?.description;
    const text = row.create !== undefined ? `Add “${row.create}”` : o!.label;
    if (second) {
      line(
        ui,
        text,
        { x: left, y: r.y + 5, w, h: 18 },
        { color: ink, size: 15 },
      );
      line(
        ui,
        second,
        { x: left, y: r.y + 23, w, h: 16 },
        {
          color: disabled && o?.reason ? colors.warning : colors.textSecondary,
          size: 12,
          face: "body",
        },
      );
    } else line(ui, text, { x: left, y: r.y, w, h: r.h }, { color: ink });
    if (disabled) return;
    const hit = control(ui, rowId, box, {
      skipTab: true,
      a11y: { role: "option", label: text, selected: chosen },
      action: () => {
        const x = ui.pointerPosition().x;
        // The arrow opens a branch without choosing it.
        if (
          p.expand &&
          o?.expanded !== undefined &&
          x < r.x + 26 + (o.depth ?? 0) * 16
        )
          p.expand(o, !o.expanded);
        else choose(p, row);
        // Focus stays with the list, so keys continue from this row.
        active = keyOf(row);
        ui.focus = p.focusId ?? id;
      },
    });
    if (ui.pointerType === "touch") {
      hit.drag = (_dx, dy) => scrollBy(-dy);
      // A finger that scrolled the list has not chosen a row.
      hit.drop = () => {
        hit.cancel?.();
        ui.focus = p.focusId ?? id;
      };
    }
  }
  function scrollBy(delta: number) {
    const next = Math.max(0, Math.min(limit, scroll + delta));
    const moved = next !== scroll;
    scroll = next;
    ui.invalidate();
    return moved;
  }
  return {
    key,
    /** Highlight a value and bring it into view, normally when the list opens. */
    reset(value?: string) {
      active = value;
      scroll = 0;
      typed = "";
      reveal = "centre";
      layout = null;
    },
    active: () => active,
    /** The highlighted option, for the focused control's announcement. */
    activeLabel(p: OptionListProps<T>) {
      const row = rowsFor(p).rows.find((r) => keyOf(r) === active);
      return row?.create !== undefined
        ? `Add ${row.create}`
        : (row?.option?.label ?? "");
    },
    count: (p: OptionListProps<T>) =>
      rowsFor(p).rows.reduce((n, r) => n + (r.option ? 1 : 0), 0),
    /** Natural height, for sizing a panel around the list. */
    height(p: OptionListProps<T>) {
      if (p.error) return 76;
      const h = rowsFor(p).height;
      return h || (p.loading ? 34 * 4 : 44);
    },
    draw(r: Rect, p: OptionListProps<T>) {
      const { rows, height } = rowsFor(p);
      view = r.h;
      limit = Math.max(0, height - r.h);
      if (reveal) {
        const centre = reveal === "centre";
        reveal = false;
        const i = rows.findIndex((row) => keyOf(row) === active);
        if (i >= 0) {
          const head = rows[i - 1]?.heading !== undefined ? HEADING : 0;
          if (centre) scroll = rows[i].y + (rows[i].h - r.h) / 2;
          scroll = Math.max(
            rows[i].y + rows[i].h - r.h,
            Math.min(rows[i].y - head, scroll),
          );
        }
      }
      scroll = Math.max(0, Math.min(limit, scroll));
      const wheel = (dy: number) => {
        scrollBy(dy);
        return true;
      };
      if (p.focusId)
        ui.hits.push({
          id: id + "-area",
          label: "",
          rect: r,
          skipTab: true,
          action: () => {
            ui.focus = p.focusId!;
          },
          wheel,
        });
      else
        control(ui, id, r, {
          a11y: {
            role: "region",
            label: p.label,
            valueText: this.activeLabel(p),
          },
          hint: "Up and Down choose. Enter confirms",
          key: (e) => key(e, p),
          wheel,
        });
      const message = (text: string, tone: string = colors.textSecondary) =>
        line(
          ui,
          text,
          { x: r.x + 8, y: r.y, w: r.w - 16, h: Math.min(44, r.h) },
          { size: 14, color: tone },
        );
      if (p.error) {
        message(p.error, colors.danger);
        if (p.retry)
          ui.button(
            id + "-retry",
            "Retry",
            { x: r.x + 8, y: r.y + 40, w: 84, h: 30 },
            p.retry,
            { variant: "secondary" },
          );
        return;
      }
      if (!rows.length) {
        if (p.loading) {
          const c = ui.ctx;
          for (let i = 0; i < 4 && i * 34 + 24 < r.h; i++) {
            c.fillStyle = fade(colors.border, 0.32 - i * 0.05);
            c.fillRect(r.x + 8, r.y + 11 + i * 34, 20, 13);
            c.fillRect(
              r.x + 38,
              r.y + 11 + i * 34,
              (r.w - 60) * [0.72, 0.5, 0.64, 0.42][i],
              13,
            );
          }
        } else message(p.empty ?? "No options");
        return;
      }
      const w = r.w - (limit ? 9 : 0);
      ui.scrollRegion(r, () => {
        // First visible row by binary search.
        let lo = 0,
          hi = rows.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (rows[mid].y + rows[mid].h <= scroll) lo = mid + 1;
          else hi = mid;
        }
        for (let i = lo; i < rows.length && rows[i].y < scroll + r.h; i++)
          drawRow(p, rows[i], {
            x: r.x,
            y: r.y + rows[i].y - scroll,
            w,
            h: rows[i].h,
          });
      });
      if (limit) {
        const h = Math.max(24, (r.h * r.h) / height);
        const travel = r.h - h;
        const thumb = {
          x: r.x + r.w - 5,
          y: r.y + (scroll / limit) * travel,
          w: 4,
          h,
        };
        ui.ctx.fillStyle = fade(colors.border, 0.3);
        ui.ctx.fillRect(thumb.x + 1, r.y, 2, r.h);
        ui.ctx.fillStyle =
          ui.hover === id + "-scroll" ? colors.primary : colors.border;
        ui.ctx.fillRect(thumb.x, thumb.y, thumb.w, thumb.h);
        ui.hits.push({
          id: id + "-scroll",
          label: "Scroll " + p.label,
          rect: { x: r.x + r.w - 9, y: thumb.y, w: 9, h },
          skipTab: true,
          action: () => {
            ui.focus = p.focusId ?? id;
          },
          drag: (_dx, dy) => {
            scrollBy((dy / Math.max(1, travel)) * limit);
          },
          drop: () => {
            ui.focus = p.focusId ?? id;
          },
          wheel,
        });
      }
    },
  };
}

/** The tick box shared by check boxes and checklists. */
export function drawCheckMark(
  ui: CanvasUI,
  r: Rect,
  value: boolean | "mixed",
  disabled = false,
  o: { hovered?: boolean; invalid?: boolean; tone?: string } = {},
) {
  const c = ui.ctx;
  const tone = o.tone ?? colors.primary;
  chamfer(c, { x: r.x + 0.5, y: r.y + 0.5, w: r.w - 1, h: r.h - 1 }, 4);
  c.fillStyle = value && !disabled ? fade(tone, 0.32) : colors.input;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = disabled
    ? fade(colors.border, 0.5)
    : o.invalid
      ? colors.danger
      : value || o.hovered
        ? tone
        : colors.border;
  c.stroke();
  if (value)
    glyph(
      ui,
      value === "mixed" ? "minus" : "check",
      { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 },
      disabled ? colors.textMuted : colors.text,
      2.2,
    );
}
