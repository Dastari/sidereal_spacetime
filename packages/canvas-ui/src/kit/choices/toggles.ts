import { resolveControlStyle } from "@sidereal/ui/theme";
import { builds, framed, onControl } from "../../later-builds";
import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { clampLines } from "../display/text";
import { control, isHeld, isPressed, roving, targetHeight } from "./input";
import { drawCheckMark } from "./options";
import {
  cell,
  chamfer,
  type ChoiceIcon,
  type ChoiceTone,
  colors,
  countText,
  fade,
  focusRing,
  glyph,
  iconBox,
  inset,
  line,
  textWidth,
  well,
} from "./paint";

interface RowState {
  readonly label: string;
  readonly description?: string;
  readonly disabled?: boolean;
  /** Why the control is disabled. Shown in place of the description. */
  readonly reason?: string;
  readonly pending?: boolean;
  readonly invalid?: boolean;
  readonly tone?: ChoiceTone;
}
const inactive = (o: { disabled?: boolean; pending?: boolean }) =>
  !!(o.disabled || o.pending);
const second = (o: RowState) => (o.disabled && o.reason) || o.description || "";
const NOTE = 13;
/** What a row says under its name: whole on a phone, where nothing hovers. */
const noteLines = (ui: CanvasUI, o: RowState, width: number) =>
  clampLines(ui, second(o), width, 4, NOTE).lines;
/** `width` is the width of the whole row. */
export const choiceRowHeight = (
  ui: CanvasUI,
  o: RowState & { readonly offText?: string },
  width: number,
) => {
  if (!ui.phone) return targetHeight(ui, second(o) ? 44 : 30);
  if (!second(o)) return 48;
  const word = o.offText ? textWidth(ui, o.offText) + 10 : 0;
  return Math.max(48, 30 + noteLines(ui, o, width - 66 - word).length * 17);
};

function rowText(ui: CanvasUI, r: Rect, o: RowState) {
  const under = second(o);
  const ink = inactive(o) ? colors.textMuted : colors.text;
  const label = o.label + (o.pending ? "…" : "");
  if (!under) return line(ui, label, r, { color: ink });
  const noteColor =
    o.disabled && o.reason ? colors.warning : colors.textSecondary;
  if (ui.phone) {
    const lines = noteLines(ui, o, r.w),
      top = r.y + (r.h - 20 - lines.length * 17) / 2;
    line(ui, label, { ...r, y: top, h: 18 }, { color: ink });
    lines.forEach((text, i) =>
      line(
        ui,
        text,
        { ...r, y: top + 21 + i * 17, h: 16 },
        { size: NOTE, face: "body", color: noteColor },
      ),
    );
    return;
  }
  const top = r.y + (r.h - 36) / 2;
  line(ui, label, { ...r, y: top, h: 18 }, { color: ink });
  line(
    ui,
    under,
    { ...r, y: top + 19, h: 16 },
    {
      size: 12,
      face: "body",
      color: noteColor,
    },
  );
}
/** Hover wash and focus ring behind a whole choice row. */
function rowSurface(ui: CanvasUI, id: string, r: Rect, o: RowState) {
  if (!inactive(o) && (ui.hover === id || isHeld(ui, id)))
    cell(ui, r, { hovered: true, pressed: isPressed(ui, id) });
  focusRing(ui, id, r);
}

export interface CheckboxProps extends RowState {
  readonly checked: boolean | "mixed";
  readonly change: (checked: boolean) => void;
}
/** A box that is ticked, clear or mixed. A mixed box ticks everything. */
export function drawCheckbox(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: CheckboxProps,
) {
  const row = { ...r, h: choiceRowHeight(ui, p, r.w) };
  rowSurface(ui, id, row, p);
  drawCheckMark(ui, iconBox(row, 18, "left", 7), p.checked, inactive(p), {
    hovered: ui.hover === id,
    invalid: p.invalid,
    tone: colors[p.tone ?? "primary"],
  });
  rowText(ui, { ...row, x: row.x + 35, w: row.w - 43 }, p);
  control(ui, id, row, {
    disabled: inactive(p),
    action: () => p.change(p.checked !== true),
    a11y: {
      role: "toggle",
      label: p.label,
      description: second(p),
      checked: p.checked === "mixed" ? undefined : p.checked,
      valueText: p.checked === "mixed" ? "partly selected" : undefined,
      pending: p.pending,
    },
  });
  return row.h;
}

export interface ChoiceItem<T extends string = string> {
  readonly value: T;
  readonly label: string;
  readonly description?: string;
  readonly icon?: ChoiceIcon;
  readonly count?: number;
  readonly disabled?: boolean;
  readonly reason?: string;
  readonly tone?: ChoiceTone;
}
/** Tick boxes sharing one list of values, with an optional box for all of them. */
export function drawCheckboxGroup<T extends string>(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly options: readonly ChoiceItem<T>[];
    readonly value: readonly T[];
    readonly change: (value: T[]) => void;
    /** Label of the box that ticks or clears every enabled option. */
    readonly all?: string;
    readonly disabled?: boolean;
    readonly columns?: number;
  },
) {
  let y = r.y;
  if (p.all) {
    // Disabled options keep their value, so they do not hold back "all".
    const open = p.options.filter((o) => !o.disabled);
    const on = open.filter((o) => p.value.includes(o.value)).length;
    const mark = on === 0 ? false : on === open.length || "mixed";
    const keep = p.value.filter((v) => !open.some((o) => o.value === v));
    y += drawCheckbox(
      ui,
      id + "-all",
      { ...r, y },
      {
        label: p.all,
        checked: mark,
        disabled: p.disabled || !open.length,
        change: (next) =>
          p.change(next ? [...keep, ...open.map((o) => o.value)] : keep),
      },
    );
  }
  const left = p.all ? 20 : 0;
  const columns = Math.max(
    1,
    Math.min(p.columns ?? 1, Math.floor((r.w - left) / 130)),
  );
  const w = (r.w - left) / columns;
  let tallest = 0;
  p.options.forEach((o, i) => {
    if (i && i % columns === 0) {
      y += tallest;
      tallest = 0;
    }
    const used = drawCheckbox(
      ui,
      `${id}-${o.value}`,
      { x: r.x + left + (i % columns) * w, y, w, h: 0 },
      {
        ...o,
        disabled: p.disabled || o.disabled,
        checked: p.value.includes(o.value),
        change: (on) =>
          p.change(
            on ? [...p.value, o.value] : p.value.filter((v) => v !== o.value),
          ),
      },
    );
    tallest = Math.max(tallest, used);
  });
  return y + tallest - r.y;
}

export interface RadioGroupProps<T extends string = string> {
  readonly label: string;
  readonly options: readonly ChoiceItem<T>[];
  readonly value: T | null;
  readonly change: (value: T) => void;
  readonly disabled?: boolean;
  readonly invalid?: boolean;
  /** Tiles that reflow with the width, for options that need a sentence. */
  readonly cards?: boolean;
  readonly minimum?: number;
}
function radioMark(
  ui: CanvasUI,
  r: Rect,
  on: boolean,
  o: { disabled?: boolean; hovered?: boolean; invalid?: boolean; tone: string },
) {
  const c = ui.ctx;
  const x = r.x + r.w / 2,
    y = r.y + r.h / 2;
  c.beginPath();
  c.arc(x, y, r.w / 2 - 0.5, 0, Math.PI * 2);
  c.fillStyle = on && !o.disabled ? fade(o.tone, 0.26) : colors.input;
  c.fill();
  c.lineWidth = 1;
  c.strokeStyle = o.disabled
    ? fade(colors.border, 0.5)
    : o.invalid
      ? colors.danger
      : on || o.hovered
        ? o.tone
        : colors.border;
  c.stroke();
  if (!on) return;
  c.beginPath();
  c.arc(x, y, r.w / 5, 0, Math.PI * 2);
  c.fillStyle = o.disabled ? colors.textMuted : colors.text;
  c.fill();
}
/** One choice from a few visible options. Arrow keys move and choose. */
export function drawRadioGroup<T extends string>(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: RadioGroupProps<T>,
) {
  const columns = p.cards
    ? Math.max(
        1,
        Math.min(
          p.options.length,
          Math.floor((r.w + 10) / ((p.minimum ?? 170) + 10)),
        ),
      )
    : 1;
  const w = (r.w - (columns - 1) * 10) / columns;
  const icons = p.cards && p.options.some((o) => o.icon);
  const details = p.options.map((o) =>
    p.cards && second(o)
      ? ui.wrap(second(o), w - 30, 13, "body").slice(0, 4)
      : [],
  );
  const cardHeight =
    (icons ? 78 : 44) + Math.max(0, ...details.map((d) => d.length)) * 18 + 4;
  const rects: Rect[] = [];
  let y = r.y;
  p.options.forEach((o, i) => {
    if (p.cards)
      rects.push({
        x: r.x + (i % columns) * (w + 10),
        y: r.y + Math.floor(i / columns) * (cardHeight + 10),
        w,
        h: cardHeight,
      });
    else {
      const h = choiceRowHeight(ui, o, r.w);
      rects.push({ x: r.x, y, w: r.w, h });
      y += h;
    }
  });
  const items = p.options.map((o, i) => ({
    id: `${id}-${o.value}`,
    rect: rects[i],
    disabled: p.disabled || o.disabled,
    value: o.value,
  }));
  const grid = roving(
    ui,
    items,
    p.value === null ? undefined : `${id}-${p.value}`,
    {
      orientation: p.cards ? "grid" : "vertical",
      hint: "Arrow keys choose",
      follow: (item) => {
        const next = items.find((i) => i.id === item.id)!.value;
        if (next !== p.value) p.change(next);
      },
    },
  );
  p.options.forEach((o, i) => {
    const { id: itemId, rect, disabled } = items[i];
    const on = o.value === p.value;
    const tone = colors[o.tone ?? "primary"];
    const hovered = !disabled && ui.hover === itemId;
    const mark = { disabled, hovered, invalid: p.invalid, tone };
    const state: RowState = { ...o, disabled };
    if (p.cards) {
      cell(ui, rect, {
        selected: on,
        hovered,
        pressed: isPressed(ui, itemId),
        disabled,
        outline: true,
        glow: true,
        tone: o.tone,
        cut: 8,
      });
      radioMark(
        ui,
        { x: rect.x + rect.w - 28, y: rect.y + 13, w: 16, h: 16 },
        on,
        mark,
      );
      const ink = disabled ? colors.textMuted : colors.text;
      let top = rect.y + 12;
      if (o.icon) {
        o.icon(
          ui,
          { x: rect.x + 14, y: rect.y + 12, w: 28, h: 28 },
          disabled ? colors.textMuted : tone,
        );
        top += 34;
      }
      line(
        ui,
        o.label,
        { x: rect.x + 14, y: top, w: rect.w - (o.icon ? 28 : 48), h: 20 },
        { size: 17, color: ink },
      );
      details[i].forEach((text, n) =>
        ui.text(
          text,
          rect.x + 14,
          top + 25 + n * 18,
          13,
          o.disabled && o.reason ? colors.warning : colors.textSecondary,
          rect.w - 26,
          false,
          "body",
        ),
      );
      focusRing(ui, itemId, rect);
    } else {
      rowSurface(ui, itemId, rect, state);
      radioMark(ui, iconBox(rect, 18, "left", 7), on, mark);
      rowText(ui, { ...rect, x: rect.x + 35, w: rect.w - 43 }, state);
    }
    control(ui, itemId, rect, {
      disabled,
      grid,
      action: () => {
        if (!on) p.change(o.value);
      },
      a11y: {
        role: "option",
        label: `${p.label}: ${o.label}`,
        description: second(state),
        selected: on,
        position: { index: i, total: p.options.length },
      },
    });
  });
  return p.cards
    ? Math.ceil(p.options.length / columns) * (cardHeight + 10) - 10
    : y - r.y;
}

export interface SwitchProps extends RowState {
  readonly on: boolean;
  readonly change: (on: boolean) => void;
  /** A word beside the bead while it is off, where off is the state to notice. */
  readonly offText?: string;
}
/** On or off, applied at once. The bead carries a tick or a bar as well as its position. */
export function drawSwitch(ui: CanvasUI, id: string, r: Rect, p: SwitchProps) {
  const row = { ...r, h: choiceRowHeight(ui, p, r.w) };
  rowSurface(ui, id, row, p);
  const off = inactive(p);
  ui.switchTrack(
    { ...iconBox(row, 20, "right", 8), x: row.x + row.w - 50, w: 42 },
    {
      on: p.on,
      tone: colors[p.tone ?? "primary"],
      disabled: off,
      hovered: ui.hover === id,
      invalid: p.invalid,
      pending: p.pending,
    },
  );
  const word = p.on ? "" : (p.offText ?? "");
  const room = word ? textWidth(ui, word) + 10 : 0;
  if (word)
    line(
      ui,
      word,
      { ...row, x: row.x + row.w - 50 - room, w: room },
      { color: off ? colors.textMuted : colors.warning },
    );
  rowText(ui, { ...row, x: row.x + 8, w: row.w - 66 - room }, p);
  control(ui, id, row, {
    disabled: off,
    action: () => p.change(!p.on),
    a11y: {
      role: "toggle",
      label: p.label,
      description: second(p),
      checked: p.on,
      pending: p.pending,
    },
  });
  return row.h;
}

/** Natural width of one segment, with its icon, label and count. */
function segmentWidth(ui: CanvasUI, o: ChoiceItem, counts = true) {
  return (
    24 +
    textWidth(ui, o.label) +
    (o.icon ? 23 : 0) +
    (counts && o.count !== undefined
      ? 8 + textWidth(ui, countText(o.count), 12) + 10
      : 0)
  );
}
function segmentContent(
  ui: CanvasUI,
  r: Rect,
  o: ChoiceItem,
  state: {
    on: boolean;
    disabled: boolean;
    labels: boolean;
    counts?: boolean;
  },
) {
  const ink = state.disabled
    ? colors.textMuted
    : state.on
      ? colors.text
      : colors.textSecondary;
  if (!state.labels) {
    o.icon?.(ui, iconBox(r, 20), state.on ? colors.primary : ink);
    return;
  }
  const count =
    o.count === undefined || state.counts === false ? "" : countText(o.count);
  const countW = count ? textWidth(ui, count, 12) + 10 : 0;
  const w = Math.min(
    textWidth(ui, o.label),
    r.w - 12 - (o.icon ? 23 : 0) - (countW ? countW + 8 : 0),
  );
  let x = r.x + (r.w - w - (o.icon ? 23 : 0) - (countW ? countW + 8 : 0)) / 2;
  if (o.icon) {
    o.icon(
      ui,
      { x, y: r.y + (r.h - 17) / 2, w: 17, h: 17 },
      state.on ? colors.primary : ink,
    );
    x += 23;
  }
  line(ui, o.label, { x, y: r.y, w: w + 1, h: r.h }, { color: ink });
  if (count) {
    const badge = { x: x + w + 8, y: r.y + (r.h - 16) / 2, w: countW, h: 16 };
    chamfer(ui.ctx, badge, 3);
    ui.ctx.fillStyle = fade(
      state.on ? colors.primary : colors.border,
      state.on ? 0.3 : 0.28,
    );
    ui.ctx.fill();
    line(ui, count, badge, { size: 12, align: "center", color: ink });
  }
}

export interface SegmentedProps<T extends string = string> {
  readonly label: string;
  readonly options: readonly ChoiceItem<T>[];
  readonly value: T;
  readonly change: (value: T) => void;
  readonly disabled?: boolean;
  readonly invalid?: boolean;
}
/** Two to six exclusive modes in one track. When they do not fit it drops the
 * counts, then shows icons, and without icons a drop-down list. */
export function drawSegmented<T extends string>(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: SegmentedProps<T>,
) {
  const count = p.options.length;
  if (!count) return;
  const each = (r.w - 6) / count;
  const total = (counts: boolean) =>
    p.options.reduce((n, o) => n + segmentWidth(ui, o, counts), 0);
  const counts = total(true) <= r.w - 6;
  const natural = total(counts);
  const labels = p.options.every((o) => segmentWidth(ui, o, counts) <= each);
  const flexible = !labels && natural <= r.w - 6;
  const icons =
    !labels && !flexible && each >= 34 && p.options.every((o) => o.icon);
  if (!labels && !flexible && !icons) {
    ui.select(
      id,
      p.label,
      p.options.map((o) => o.value),
      p.value,
      r,
      p.change,
      {
        disabled: p.disabled,
        format: (v) => p.options.find((o) => o.value === v)?.label ?? v,
      },
    );
    return;
  }
  well(ui, r, { disabled: p.disabled, invalid: p.invalid, cut: 7 });
  const spare = flexible ? (r.w - 6 - natural) / count : 0;
  let x = r.x + 3;
  const items = p.options.map((o) => {
    const w = flexible ? segmentWidth(ui, o, counts) + spare : each;
    const rect = { x, y: r.y + 3, w, h: r.h - 6 };
    x += w;
    return {
      id: `${id}-${o.value}`,
      rect,
      disabled: p.disabled || o.disabled,
    };
  });
  const grid = roving(ui, items, `${id}-${p.value}`, {
    orientation: "horizontal",
    hint: "Left and Right choose",
    follow: (item) =>
      p.change(p.options[items.findIndex((i) => i.id === item.id)].value),
  });
  p.options.forEach((o, i) => {
    const { id: itemId, rect, disabled } = items[i];
    const on = o.value === p.value;
    const hovered = ui.hover === itemId;
    // Without borders the chosen one is a block with letters of its own.
    const chosen =
      on &&
      !disabled &&
      !framed() &&
      resolveControlStyle({ variant: "secondary", selected: true, hovered });
    if (chosen && builds.control)
      builds.control(ui.ctx, rect, chosen, { selected: true });
    else
      cell(ui, rect, {
        selected: on,
        hovered,
        pressed: !on && isPressed(ui, itemId),
        disabled,
        tone: o.tone,
      });
    if (chosen) {
      // Its mark is a part of the block.
    } else if (on && !disabled) {
      ui.ctx.fillStyle = colors[o.tone ?? "primary"];
      ui.ctx.fillRect(rect.x + 10, rect.y + rect.h - 2, rect.w - 20, 2);
    } else if (i && p.options[i - 1].value !== p.value) {
      ui.ctx.fillStyle = fade(colors.border, 0.4);
      ui.ctx.fillRect(rect.x, rect.y + 7, 1, rect.h - 14);
    }
    const content = () =>
      segmentContent(ui, rect, o, {
        on,
        disabled: !!disabled,
        labels: !icons,
        counts,
      });
    if (chosen) onControl(chosen, content);
    else content();
    focusRing(ui, itemId, rect);
    control(ui, itemId, rect, {
      disabled,
      grid,
      action: () => {
        if (!on) p.change(o.value);
      },
      a11y: {
        role: "option",
        label: `${p.label}: ${o.label}${o.count === undefined ? "" : " " + o.count}`,
        description: (o.disabled && o.reason) || o.description,
        selected: on,
        position: { index: i, total: count },
      },
    });
  });
}

/** Independent on/off buttons in a row, such as display layers. An active one
 * has a lit corner as well as its colour. */
export function drawToggleGroup<T extends string>(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly label: string;
    readonly options: readonly ChoiceItem<T>[];
    readonly value: readonly T[];
    readonly change: (value: T[]) => void;
    readonly disabled?: boolean;
  },
) {
  const gap = 6;
  const w = (r.w - gap * (p.options.length - 1)) / p.options.length;
  const labels = p.options.every((o) => !o.icon || segmentWidth(ui, o) <= w);
  const items = p.options.map((o, i) => ({
    id: `${id}-${o.value}`,
    rect: { x: r.x + i * (w + gap), y: r.y, w, h: r.h },
    disabled: p.disabled || o.disabled,
  }));
  const grid = roving(ui, items, undefined, {
    orientation: "horizontal",
    hint: "Left and Right move. Enter turns on or off",
  });
  p.options.forEach((o, i) => {
    const { id: itemId, rect, disabled } = items[i];
    const on = p.value.includes(o.value);
    cell(ui, rect, {
      selected: on,
      outline: true,
      hovered: ui.hover === itemId,
      pressed: isPressed(ui, itemId),
      disabled,
      tone: o.tone,
      cut: 7,
    });
    if (on) {
      const c = ui.ctx;
      c.fillStyle = disabled ? colors.textMuted : colors[o.tone ?? "primary"];
      c.beginPath();
      c.moveTo(rect.x + rect.w - 15, rect.y + 3);
      c.lineTo(rect.x + rect.w - 8, rect.y + 3);
      c.lineTo(rect.x + rect.w - 3, rect.y + 8);
      c.lineTo(rect.x + rect.w - 3, rect.y + 15);
      c.closePath();
      c.fill();
    }
    segmentContent(ui, rect, o, { on, disabled: !!disabled, labels });
    focusRing(ui, itemId, rect);
    control(ui, itemId, rect, {
      disabled,
      grid,
      action: () =>
        p.change(
          on ? p.value.filter((v) => v !== o.value) : [...p.value, o.value],
        ),
      a11y: {
        role: "toggle",
        label: `${p.label}: ${o.label}`,
        description: (o.disabled && o.reason) || o.description,
        checked: on,
      },
    });
  });
}

export interface ChipsProps<T extends string = string> {
  readonly label: string;
  readonly items: readonly ChoiceItem<T>[];
  /** Show a remove button on each chip. Delete also removes the focused chip. */
  readonly remove?: (value: T) => void;
  readonly press?: (value: T) => void;
  /** Chips that act as filters: chosen ones carry a tick. */
  readonly selected?: readonly T[];
  /** Only one can be chosen, so the others show no empty box. */
  readonly single?: boolean;
  readonly disabled?: boolean;
  /** Keep to this many lines and show "+N" for the rest. */
  readonly lines?: number;
  readonly more?: () => void;
}
const chipFull = (ui: CanvasUI, o: ChoiceItem, p: ChipsProps) =>
  20 +
  textWidth(ui, o.label, 14) +
  (o.icon ? 21 : 0) +
  (o.count !== undefined ? 8 + textWidth(ui, countText(o.count), 13) : 0) +
  (p.selected && (!p.single || p.selected.includes(o.value)) ? 18 : 0) +
  (p.remove ? 19 : 0);
/** Wrap chips into lines and fold what is left. Exported for sizing and tests. */
export function layoutChips(
  widths: readonly number[],
  width: number,
  lines = Infinity,
  gap = 6,
  more = 44,
) {
  const at: { x: number; line: number; w: number }[] = [];
  let x = 0,
    row = 0;
  for (let i = 0; i < widths.length; i++) {
    const w = Math.min(widths[i], width);
    if (x && x + w > width) {
      x = 0;
      row++;
    }
    if (row >= lines) break;
    at.push({ x, line: row, w });
    x += w + gap;
  }
  let hidden = widths.length - at.length;
  while (hidden && at.length) {
    const last = at.at(-1)!;
    if (last.line < lines - 1 || last.x + last.w + gap + more <= width) break;
    at.pop();
    hidden++;
  }
  const tail = at.at(-1);
  return {
    at,
    hidden,
    moreAt: hidden
      ? {
          x: tail && tail.line === lines - 1 ? tail.x + tail.w + gap : 0,
          line: lines - 1,
        }
      : undefined,
    lines: hidden ? lines : row + 1,
  };
}
/** Compact labels for active filters, tags and chosen items. Returns the height used. */
export function drawChips<T extends string>(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: ChipsProps<T>,
) {
  if (!p.items.length) return 0;
  const h = targetHeight(ui, 28),
    gap = 6;
  const fit = layoutChips(
    p.items.map((o) => chipFull(ui, o, p as unknown as ChipsProps)),
    r.w,
    p.lines,
    gap,
  );
  const active = !!(p.press || p.remove);
  const items = fit.at.map((at, i) => ({
    id: `${id}-${p.items[i].value}`,
    rect: { x: r.x + at.x, y: r.y + at.line * (h + gap), w: at.w, h },
    disabled: p.disabled || p.items[i].disabled,
  }));
  const removeAt = (i: number) => {
    if (!p.remove || i < 0 || items[i].disabled) return false;
    const next = items[i + 1] ?? items[i - 1];
    if (next) ui.focus = next.id;
    p.remove(p.items[i].value);
    return true;
  };
  const grid = roving(ui, items, undefined, {
    hint:
      "Arrow keys move. " +
      (p.press ? "Enter chooses" : "Delete or Enter removes"),
    key: (code) =>
      (code === "Delete" || code === "Backspace") &&
      removeAt(items.findIndex((i) => i.id === ui.focus)),
  });
  fit.at.forEach((_, i) => {
    const o = p.items[i];
    const { id: chipId, rect, disabled } = items[i];
    const on = !!p.selected?.includes(o.value);
    cell(ui, rect, {
      outline: true,
      selected: on,
      hovered: active && ui.hover === chipId,
      pressed: active && isPressed(ui, chipId),
      disabled,
      tone: o.tone,
      cut: 6,
    });
    const tone = colors[o.tone ?? "primary"];
    const ink = disabled ? colors.textMuted : colors.text;
    let x = rect.x + 10,
      right = rect.x + rect.w - 10;
    if (p.selected && (on || !p.single)) {
      const box = { x: x - 2, y: rect.y, w: 14, h: rect.h };
      if (on) glyph(ui, "check", iconBox(box, 13), disabled ? ink : tone);
      else {
        ui.ctx.strokeStyle = fade(colors.border, disabled ? 0.45 : 1);
        ui.ctx.lineWidth = 1;
        ui.ctx.strokeRect(x + 1.5, rect.y + rect.h / 2 - 3.5, 7, 7);
      }
      x += 18;
    }
    if (o.icon) {
      o.icon(
        ui,
        { x: x - 1, y: rect.y + (rect.h - 16) / 2, w: 16, h: 16 },
        disabled ? ink : tone,
      );
      x += 21;
    }
    if (p.remove) right -= 19;
    if (o.count !== undefined) {
      const text = countText(o.count);
      const w = textWidth(ui, text, 13) + 1;
      line(
        ui,
        text,
        { x: right - w, y: rect.y, w, h: rect.h },
        { size: 13, align: "right", color: disabled ? ink : tone },
      );
      right -= w + 7;
    }
    line(
      ui,
      o.label,
      { x, y: rect.y, w: Math.max(0, right - x) + 1, h: rect.h },
      { size: 14, color: ink },
    );
    focusRing(ui, chipId, rect);
    if (!active) return;
    control(ui, chipId, rect, {
      disabled,
      grid,
      action: () => (p.press ? p.press(o.value) : removeAt(i)),
      a11y: {
        role: p.selected ? "toggle" : "button",
        label: `${p.label}: ${o.label}${o.count === undefined ? "" : " " + o.count}`,
        checked: p.selected ? on : undefined,
        position: { index: i, total: p.items.length },
      },
    });
    if (p.remove) {
      const crossId = chipId + "-remove";
      const box = { x: rect.x + rect.w - 26, y: rect.y, w: 26, h: rect.h };
      glyph(
        ui,
        "cross",
        iconBox(box, 11),
        ui.hover === crossId && !disabled ? colors.danger : colors.textMuted,
        1.8,
      );
      control(ui, crossId, box, {
        disabled,
        skipTab: true,
        action: () => {
          p.remove!(o.value);
        },
        a11y: { role: "button", label: `Remove ${o.label}` },
      });
    }
  });
  if (fit.moreAt) {
    const rect = {
      x: r.x + fit.moreAt.x,
      y: r.y + fit.moreAt.line * (h + gap),
      w: 44,
      h,
    };
    const moreId = id + "-more";
    cell(ui, rect, {
      outline: true,
      hovered: !!p.more && ui.hover === moreId,
      cut: 6,
    });
    line(ui, `+${fit.hidden}`, inset(rect, 3), {
      size: 14,
      align: "center",
      color: colors.textSecondary,
    });
    focusRing(ui, moreId, rect);
    if (p.more)
      control(ui, moreId, rect, {
        action: p.more,
        disabled: p.disabled,
        a11y: { role: "button", label: `Show ${fit.hidden} more` },
      });
  }
  return fit.lines * (h + gap) - gap;
}
