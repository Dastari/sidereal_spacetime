import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { drawHudIcon } from "../../hud-icons";
import { clamp, isPressed, pushControl, targetSize } from "./interaction";
import { createItemMenu } from "./menu";
import {
  alpha,
  boxText,
  colors,
  drawCheck,
  drawGlyph,
  drawGlyphButton,
  framePath,
  selectedFill,
  textWidth,
} from "./paint";
import { drawGlassFocusRing } from "../../glass-focus";
import { createScrollArea } from "./scroll-area";
import {
  describeFilter,
  isActiveFilter,
  type FilterField,
  type TableFilter,
} from "./table-model";

/** Removable label for one active condition. Returns the width used. */
export function drawFilterChip(
  ui: CanvasUI,
  id: string,
  x: number,
  y: number,
  label: string,
  props: {
    readonly onPress?: () => void;
    readonly onRemove?: () => void;
    readonly selected?: boolean;
    readonly max?: number;
    readonly h?: number;
  },
) {
  const h = props.h ?? targetSize(ui, 28),
    close = props.onRemove ? Math.max(24, h - 4) : 0;
  const w = Math.min(
    props.max ?? Infinity,
    textWidth(ui, label, 14) + 22 + close,
  );
  const r = { x, y, w, h };
  const hovered = ui.hover === id,
    c = ui.ctx;
  c.save();
  framePath(ui, r, 0.5, 5);
  c.fillStyle = props.selected
    ? selectedFill
    : hovered || isPressed(ui, id)
      ? alpha(colors.primary, 0.2)
      : alpha(colors.primary, 0.1);
  c.fill();
  c.strokeStyle = alpha(colors.primary, hovered || props.selected ? 1 : 0.55);
  c.lineWidth = 1;
  c.stroke();
  c.restore();
  boxText(
    ui,
    label,
    { x: x + 10, y, w: w - close - (close ? 12 : 20), h },
    14,
    colors.text,
  );
  if (ui.focus === id && ui.keyboard) drawGlassFocusRing(ui, r, { inset: 0 });
  pushControl(ui, {
    id,
    label,
    rect: r,
    action: props.onPress,
    skipTab: !props.onPress,
    a11y: { role: "button", label, selected: props.selected },
    key: (e) => {
      if (!props.onRemove || !["Delete", "Backspace"].includes(e.key))
        return false;
      props.onRemove();
      return true;
    },
  });
  if (props.onRemove)
    drawGlyphButton(
      ui,
      `${id}-remove`,
      "close",
      `Remove filter, ${label}`,
      { x: x + w - close - 1, y: y + 2, w: close, h: h - 4 },
      props.onRemove,
      { size: 10 },
    );
  return w;
}

export interface FilterBarProps {
  readonly fields: readonly FilterField[];
  readonly filters: readonly TableFilter[];
  readonly onFilters: (next: readonly TableFilter[]) => void;
  readonly query?: string;
  readonly onQuery?: (query: string) => void;
  readonly placeholder?: string;
  /** For example "214 of 10,000". */
  readonly count?: string;
  /** Space kept clear at the end of the first line for the caller's buttons. */
  readonly reserve?: number;
}

/** Search, an add-filter menu and a chip per active filter. */
export function createFilterBar(ui: CanvasUI, id: string) {
  const menu = createItemMenu(ui, `${id}-fields`);
  const choices = createScrollArea(ui, `${id}-choices`, { label: "Values" });
  let editing: { field: string; at: Rect } | undefined;
  // Text of a number box while it is typed, before it parses.
  let draft: { min: string; max: string } = { min: "", max: "" };
  const close = () => {
    editing = undefined;
    ui.invalidate();
  };
  const edit = (props: FilterBarProps, field: string, at: Rect) => {
    editing = { field, at };
    const f = props.filters.find((x) => x.field === field);
    draft = { min: String(f?.min ?? ""), max: String(f?.max ?? "") };
    ui.invalidate();
  };
  const change = (props: FilterBarProps, next: TableFilter) => {
    const rest = props.filters.filter((f) => f.field !== next.field);
    const at = props.filters.findIndex((f) => f.field === next.field);
    if (isActiveFilter(next)) rest.splice(at < 0 ? rest.length : at, 0, next);
    props.onFilters(rest);
  };
  const editor = (props: FilterBarProps) => {
    if (!editing) return;
    const { field: fieldId, at } = editing;
    const field = props.fields.find((f) => f.id === fieldId);
    if (!field) return close();
    const filter = props.filters.find((f) => f.field === fieldId) ?? {
      field: fieldId,
    };
    const options = field.options ?? [];
    const row = targetSize(ui, 32),
      box = targetSize(ui, 34);
    const w = Math.min(260, ui.width - 16);
    const inner =
      field.kind === "choice"
        ? Math.max(row, Math.min(options.length * row, ui.height * 0.5, 264))
        : field.kind === "number"
          ? box + 20
          : box;
    const h = inner + 46;
    const below = at.y + at.h + 4;
    const r = {
      x: clamp(at.x, 8, Math.max(8, ui.width - w - 8)),
      y:
        below + h <= ui.height - 8
          ? below
          : clamp(at.y - h - 4, 8, Math.max(8, ui.height - h - 8)),
      w,
      h,
    };
    const first =
      field.kind === "choice"
        ? `${id}-value-0`
        : field.kind === "number"
          ? `${id}-min`
          : `${id}-text`;
    ui.overlay({
      id: `${id}-editor`,
      rect: r,
      dismiss: close,
      initialFocus: field.kind === "choice" && !ui.keyboard ? undefined : first,
      draw: () => {
        ui.panel(r, true);
        boxText(
          ui,
          field.label + (field.unit ? `, ${field.unit}` : ""),
          { x: r.x + 14, y: r.y + 9, w: w - 90, h: 20 },
          15,
        );
        if (isActiveFilter(filter))
          ui.button(
            `${id}-reset`,
            "Clear",
            { x: r.x + w - 70, y: r.y + 7, w: 60, h: 24 },
            () => {
              draft = { min: "", max: "" };
              change(props, { field: fieldId });
            },
            { variant: "ghost" },
          );
        const body = { x: r.x + 10, y: r.y + 37, w: w - 20, h: inner };
        if (field.kind === "text")
          ui.input(
            `${id}-text`,
            `${field.label} contains`,
            filter.text ?? "",
            { ...body, h: box },
            (text) => change(props, { field: fieldId, text }),
            60,
            { submit: close },
          );
        else if (field.kind === "number")
          (["min", "max"] as const).forEach((side, i) => {
            const cell = (body.w - 8) / 2,
              x = body.x + i * (cell + 8);
            const label = side === "min" ? "At least" : "At most";
            ui.text(label, x + 2, body.y, 13, colors.textSecondary, cell);
            ui.input(
              `${id}-${side}`,
              `${field.label} ${label.toLowerCase()}`,
              draft[side],
              { x, y: body.y + 18, w: cell, h: box },
              (text) => {
                if (!/^-?\d*\.?\d*$/.test(text)) return;
                draft = { ...draft, [side]: text };
                const read = (t: string) =>
                  /\d/.test(t) ? Number(t) : undefined;
                change(props, {
                  field: fieldId,
                  min: read(draft.min),
                  max: read(draft.max),
                });
              },
              12,
              { submit: close },
            );
          });
        else
          choices.draw(
            body,
            (view) => {
              const chosen = new Set(filter.any);
              options.forEach((value, i) => {
                const cell = {
                  x: view.x,
                  y: view.y + i * row,
                  w: view.w,
                  h: row - 2,
                };
                const valueId = `${id}-value-${i}`;
                ui.button(
                  valueId,
                  "",
                  cell,
                  () => {
                    const next = new Set(chosen);
                    if (!next.delete(value)) next.add(value);
                    change(props, {
                      field: fieldId,
                      any: options.filter((o) => next.has(o)),
                    });
                  },
                  {
                    variant: "ghost",
                    description: value,
                    a11y: {
                      role: "option",
                      label: value,
                      checked: chosen.has(value),
                      position: { index: i, total: options.length },
                    },
                  },
                );
                ui.hits.at(-1)!.key = (e) => {
                  const step =
                    e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                  if (!step) return false;
                  ui.focus = `${id}-value-${(i + step + options.length) % options.length}`;
                  ui.keyboard = true;
                  return true;
                };
                drawCheck(
                  ui,
                  { x: cell.x + 8, y: cell.y, w: 18, h: cell.h },
                  chosen.has(value),
                  { hovered: ui.hover === valueId },
                );
                boxText(
                  ui,
                  value,
                  { x: cell.x + 34, y: cell.y, w: cell.w - 42, h: cell.h },
                  15,
                );
              });
            },
            { h: options.length * row },
          );
      },
    });
  };

  return {
    /** Open the editor for one field, for example from a column menu. */
    edit,
    /** Returns the height used; chips wrap onto more lines. */
    draw(r: { x: number; y: number; w: number }, props: FilterBarProps) {
      const h = targetSize(ui, 34),
        gap = 8;
      let x = r.x,
        y = r.y;
      const end = r.x + r.w;
      let lineEnd = end - (props.reserve ?? 0);
      if (props.onQuery) {
        const room = lineEnd - x;
        const w = Math.min(
          260,
          Math.max(110, room - (props.fields.length ? 100 : 0)),
        );
        const box = { x, y, w, h };
        ui.input(
          `${id}-query`,
          props.placeholder ?? "Search",
          props.query ?? "",
          box,
          props.onQuery,
          60,
          { clearOnEscape: true },
        );
        if (!props.query && ui.focus !== `${id}-query`)
          boxText(
            ui,
            props.placeholder ?? "Search",
            { x: x + 12, y, w: w - 42, h },
            15,
            colors.textMuted,
          );
        if (props.query)
          drawGlyphButton(
            ui,
            `${id}-query-clear`,
            "close",
            "Clear search",
            { x: x + w - h + 2, y: y + 4, w: h - 8, h: h - 8 },
            () => props.onQuery!(""),
            { size: 11 },
          );
        else
          drawHudIcon(
            ui,
            { x: x + w - 27, y: y + (h - 16) / 2, w: 16, h: 16 },
            "search",
            { color: colors.textMuted },
          );
        x += w + gap;
      }
      if (props.fields.length) {
        const label = "Filter",
          w = Math.min(92, lineEnd - x);
        const box = { x, y, w, h };
        ui.button(
          `${id}-add`,
          "",
          box,
          () =>
            menu.open(box, () =>
              props.fields.map((field) => ({
                id: field.id,
                label: field.label,
                detail: props.filters.some((f) => f.field === field.id)
                  ? "Active"
                  : undefined,
                run: () => edit(props, field.id, box),
              })),
            ),
          { variant: "secondary", description: "Add filter" },
        );
        drawGlyph(ui, { x: x + 10, y, w: 14, h }, "filter", colors.primary);
        boxText(ui, label, { x: x + 30, y, w: w - 34, h }, 15);
        x += w + gap;
      }
      if (props.count && lineEnd - x > textWidth(ui, props.count, 14) + 8) {
        const w = textWidth(ui, props.count, 14) + 4;
        boxText(
          ui,
          props.count,
          { x: lineEnd - w, y, w, h },
          14,
          colors.textSecondary,
          "end",
        );
        lineEnd -= w + gap;
      }
      const chipH = targetSize(ui, 28);
      let bottom = y + h;
      const active = props.filters.filter(isActiveFilter);
      const wrap = (w: number) => {
        if (x + w <= lineEnd || x === r.x) return;
        x = r.x;
        y = bottom + 6;
        lineEnd = end;
        bottom = y + chipH;
      };
      for (const filter of active) {
        const field = props.fields.find((f) => f.id === filter.field);
        if (!field) continue;
        const label = describeFilter(field, filter);
        const w = Math.min(
          r.w,
          textWidth(ui, label, 14) + 22 + Math.max(24, chipH - 4),
        );
        wrap(w);
        const at = { x, y: y + (y === r.y ? (h - chipH) / 2 : 0), w, h: chipH };
        drawFilterChip(ui, `${id}-chip-${field.id}`, at.x, at.y, label, {
          h: chipH,
          max: r.w,
          selected: editing?.field === field.id,
          onPress: () => edit(props, field.id, at),
          onRemove: () => change(props, { field: field.id }),
        });
        x += w + 6;
      }
      if (active.length > 1) {
        wrap(80);
        ui.button(
          `${id}-clear`,
          "Clear all",
          { x, y: y + (y === r.y ? (h - chipH) / 2 : 0), w: 80, h: chipH },
          () => props.onFilters([]),
          { variant: "ghost" },
        );
      }
      menu.draw();
      editor(props);
      return bottom - r.y;
    },
  };
}
