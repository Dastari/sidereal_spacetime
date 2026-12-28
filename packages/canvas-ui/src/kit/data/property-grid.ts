import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { createCombobox } from "../choices/select";
import {
  clamp,
  isEnter,
  prefersReducedMotion,
  targetSize,
} from "./interaction";
import { clampLines } from "../display/text";
import {
  boxText,
  colors,
  drawDataIcon,
  drawGlyph,
  framePath,
  drawGlyphButton,
  drawHeading,
  drawLevel,
  drawSpinner,
  hairline,
  textWidth,
  toneColor,
  type DataIcon,
  type DataTone,
} from "./paint";
import { createScrollArea } from "./scroll-area";

interface FieldBase {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  /** Why the current value is refused. */
  readonly invalid?: string;
  /** Marks the field as changed and offers to put it back. */
  readonly onReset?: () => void;
  /** Several selected objects disagree. Editing sets them all. */
  readonly mixed?: boolean;
}
export type PropertyField = FieldBase &
  (
    | {
        readonly kind: "text";
        readonly value: string;
        readonly max?: number;
        readonly onChange: (value: string) => void;
      }
    | {
        readonly kind: "number";
        readonly value: number;
        readonly min?: number;
        readonly max?: number;
        readonly step?: number;
        readonly unit?: string;
        readonly onChange: (value: number) => void;
      }
    | {
        readonly kind: "slider";
        readonly value: number;
        readonly min: number;
        readonly max: number;
        readonly step?: number;
        readonly unit?: string;
        readonly format?: (value: number) => string;
        readonly onChange: (value: number) => void;
      }
    | {
        readonly kind: "toggle";
        readonly value: boolean;
        readonly onChange: (value: boolean) => void;
      }
    | {
        readonly kind: "choice";
        readonly value: string;
        readonly options: readonly {
          readonly value: string;
          readonly label: string;
        }[];
        readonly onChange: (value: string) => void;
      }
    | {
        readonly kind: "level";
        readonly value: number;
        readonly text?: string;
        readonly tone?: DataTone;
      }
    | {
        readonly kind: "fact";
        readonly value?: string | number;
        readonly tone?: DataTone;
      }
  );
export interface PropertyGroup {
  readonly id: string;
  readonly title: string;
  readonly icon?: DataIcon;
  readonly fields: readonly PropertyField[];
}
export interface PropertyGridProps {
  readonly groups: readonly PropertyGroup[];
  /** Show only fields whose name contains this. */
  readonly filter?: string;
}

/** More choices than this get a list with a search. */
const MANY = 12;
/** Named settings of the selected object, in groups that close. */
export function createPropertyGrid(
  ui: CanvasUI,
  id: string,
  options: {
    label: string;
    collapsed?: readonly string[];
    reducedMotion?: () => boolean;
  },
) {
  const area = createScrollArea(ui, id, {
    label: options.label,
    reducedMotion: options.reducedMotion ?? prefersReducedMotion,
  });
  const collapsed = new Set(options.collapsed);
  /** Text being typed. It is applied on Enter or when the field is left. */
  let draft: { id: string; text: string; error?: string } | undefined;
  let commit: (() => boolean) | undefined;
  const finders = new Map<string, ReturnType<typeof createCombobox>>();
  /** Finds one of many by typing. As a plain list they would not fit on a phone. */
  const finder = (fieldId: string) => {
    let box = finders.get(fieldId);
    if (!box) finders.set(fieldId, (box = createCombobox(ui, fieldId)));
    return box;
  };

  const edit = (
    fieldId: string,
    f: Extract<PropertyField, { kind: "text" | "number" }>,
    r: Rect,
  ) => {
    const current = f.mixed ? "" : String(f.value);
    const focused = ui.focus === fieldId;
    const text = draft?.id === fieldId ? draft.text : current;
    ui.input(
      fieldId,
      f.label,
      text,
      r,
      (next) => {
        draft = { id: fieldId, text: next };
      },
      f.kind === "text" ? (f.max ?? 60) : 14,
      { disabled: f.disabled || f.pending },
    );
    const apply = () => {
      if (draft?.id !== fieldId) return true;
      const typed = draft.text.trim();
      if (typed === current) {
        draft = undefined;
        return true;
      }
      if (f.kind === "text") f.onChange(typed);
      else {
        const n = Number(typed);
        if (!typed || !Number.isFinite(n)) {
          draft.error = "Enter a number";
          return false;
        }
        if (n < (f.min ?? -Infinity) || n > (f.max ?? Infinity)) {
          draft.error =
            f.min === undefined
              ? `At most ${f.max}`
              : f.max === undefined
                ? `At least ${f.min}`
                : `${f.min} to ${f.max}`;
          return false;
        }
        f.onChange(n);
      }
      draft = undefined;
      return true;
    };
    if (draft?.id === fieldId) commit = apply;
    ui.hits.at(-1)!.key = (e) => {
      if (isEnter(e)) {
        // The field is left, so that the next key is a command again.
        if (apply()) {
          ui.focus = "";
          ui.keyboard = false;
        }
        return true;
      }
      if (e.key === "Escape" && draft?.id === fieldId) {
        draft = undefined;
        return true;
      }
      if (f.kind === "number" && /^Arrow(Up|Down)$/.test(e.key)) {
        const step = (f.step ?? 1) * (e.shiftKey ? 10 : 1);
        const from =
          draft?.id === fieldId && Number.isFinite(Number(draft.text))
            ? Number(draft.text)
            : f.value;
        draft = undefined;
        // Rounding hides sums such as 0.1 + 0.2.
        f.onChange(
          clamp(
            Number((from + (e.key === "ArrowUp" ? step : -step)).toFixed(6)),
            f.min ?? -Infinity,
            f.max ?? Infinity,
          ),
        );
        return true;
      }
      return false;
    };
    if (f.mixed && !focused && draft?.id !== fieldId)
      boxText(ui, "Mixed", r, 14, colors.textMuted, "center");
    if (f.kind === "number" && f.unit)
      boxText(ui, f.unit, { ...r, w: r.w - 9 }, 12, colors.textMuted, "end");
  };

  const drawField = (
    group: PropertyGroup,
    f: PropertyField,
    r: Rect,
    y: number,
  ) => {
    const c = ui.ctx,
      fieldId = `${id}-${group.id}-${f.id}`;
    const h = targetSize(ui, 32),
      narrow = r.w < 260;
    const flat = f.kind === "fact" || f.kind === "level";
    const labelW = narrow ? r.w - 34 : clamp(r.w * 0.42, 100, 220);
    const stacked = narrow && !flat && f.kind !== "toggle";
    const error =
      (draft?.id === fieldId ? draft.error : undefined) ?? f.invalid;
    if (f.onReset) {
      c.fillStyle = colors.primary;
      c.fillRect(r.x, y + 7, 3, h - 14);
    }
    const reset = 28;
    boxText(
      ui,
      f.label,
      { x: r.x + 10, y, w: labelW - 14, h: stacked ? 24 : h },
      14,
      f.disabled ? colors.textMuted : colors.textSecondary,
    );
    const vy = stacked ? y + 24 : y,
      vx = stacked ? r.x + 10 : r.x + labelW,
      box = {
        x: vx,
        y: vy + 2,
        w: r.x + r.w - vx - reset,
        h: h - 4,
      };
    if (f.pending) drawSpinner(ui, box.x + box.w + 7, vy + (h - 14) / 2, 14);
    else if (f.onReset)
      drawGlyphButton(
        ui,
        `${fieldId}-reset`,
        "retry",
        `Reset ${f.label}`,
        { x: box.x + box.w + 2, y: vy + (h - 26) / 2, w: 26, h: 26 },
        () => {
          if (draft?.id === fieldId) draft = undefined;
          f.onReset!();
        },
        { disabled: f.disabled },
      );
    switch (f.kind) {
      case "text":
      case "number":
        edit(fieldId, f, box);
        break;
      case "slider": {
        const span = Math.max(1e-9, f.max - f.min);
        const norm = clamp((f.value - f.min) / span, 0, 1);
        const text = f.mixed
          ? "Mixed"
          : f.format
            ? f.format(f.value)
            : `${Number(f.value.toFixed(4))}${f.unit ? ` ${f.unit}` : ""}`;
        const tw = Math.min(
          box.w * 0.45,
          Math.max(44, textWidth(ui, text, 13) + 6),
        );
        const track = {
          x: box.x,
          y: box.y,
          w: Math.max(36, box.w - tw - 6),
          h: box.h,
        };
        const off = Boolean(f.disabled || f.pending);
        const innerW = Math.max(8, track.w - 16);
        const ty = track.y + Math.round(track.h / 2) - 2;
        c.save();
        c.fillStyle = colors.input;
        c.fillRect(track.x + 8, ty, innerW, 5);
        c.fillStyle = off ? colors.textMuted : colors.primary;
        c.fillRect(track.x + 8, ty, innerW * norm, 5);
        const thumbX = track.x + 4 + innerW * norm;
        c.fillStyle = off
          ? colors.textMuted
          : ui.focus === fieldId || ui.hover === fieldId
            ? colors.text
            : colors.primary;
        c.beginPath();
        c.roundRect(thumbX, track.y + 5, 8, Math.max(12, track.h - 10), 3);
        c.fill();
        c.restore();
        boxText(
          ui,
          text,
          {
            x: track.x + track.w + 4,
            y: box.y,
            w: Math.max(0, box.w - track.w - 4),
            h: box.h,
          },
          13,
          off || f.mixed ? colors.textMuted : colors.text,
          "end",
        );
        const applyNorm = (t: number) => {
          const raw = f.min + clamp(t, 0, 1) * span;
          const stepped =
            f.step && f.step > 0
              ? f.min + Math.round((raw - f.min) / f.step) * f.step
              : raw;
          const next = clamp(Number(stepped.toFixed(6)), f.min, f.max);
          if (next !== f.value) f.onChange(next);
        };
        ui.hits.push({
          id: fieldId,
          label: off ? `${f.label}, ${text}, disabled` : f.label,
          a11y: {
            role: "slider",
            label: f.label,
            valueText: text,
            disabled: off,
          },
          rect: track,
          value: norm,
          disabled: off,
          change: off ? undefined : applyNorm,
          key: off
            ? undefined
            : (e) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
                  return false;
                const step = (f.step ?? span / 20) * (e.shiftKey ? 5 : 1);
                const next =
                  e.key === "Home"
                    ? f.min
                    : e.key === "End"
                      ? f.max
                      : clamp(
                          Number(
                            (
                              f.value + (e.key === "ArrowRight" ? step : -step)
                            ).toFixed(6),
                          ),
                          f.min,
                          f.max,
                        );
                if (next !== f.value) f.onChange(next);
                return true;
              },
        });
        break;
      }
      case "toggle": {
        // The row already names it, so the switch sits at the value's end.
        const w = Math.min(box.w, 54);
        ui.toggle(
          fieldId,
          "",
          f.value,
          { ...box, x: box.x + box.w - w, w },
          f.onChange,
          { disabled: f.disabled, pending: f.pending },
        );
        const hit = ui.hits.at(-1)!;
        hit.label = f.label;
        hit.a11y = { ...hit.a11y, label: f.label, checked: f.value };
        boxText(
          ui,
          f.mixed ? "Mixed" : f.value ? "On" : "Off",
          { ...box, w: box.w - w - 4 },
          14,
          f.disabled ? colors.textMuted : colors.text,
          "end",
        );
        break;
      }
      case "choice":
        if (f.options.length > MANY) {
          finder(fieldId).draw(box, {
            label: f.label,
            options: f.options,
            value: f.mixed ? null : f.value,
            placeholder: f.mixed ? "Mixed" : undefined,
            disabled: f.disabled || f.pending,
            change: f.onChange,
          });
          break;
        }
        ui.select(
          fieldId,
          f.label,
          f.options.map((o) => o.value),
          f.value,
          box,
          f.onChange,
          {
            disabled: f.disabled || f.pending,
            format: (v) =>
              f.mixed && v === f.value
                ? "Mixed"
                : (f.options.find((o) => o.value === v)?.label ?? v),
          },
        );
        break;
      case "level": {
        const text = f.text ?? `${Math.round(f.value * 100)}%`,
          tw = Math.min(box.w - 40, textWidth(ui, text, 14) + 2); // A short bar, never one under its number.
        drawLevel(
          ui,
          { x: box.x, y: y + h / 2 - 2, w: box.w - tw - 10, h: 5 },
          f.value,
          f.tone,
        );
        boxText(ui, text, { ...box, x: box.x, w: box.w }, 14, undefined, "end");
        break;
      }
      case "fact":
        boxText(
          ui,
          f.mixed ? "Mixed" : f.value === undefined ? "—" : String(f.value),
          box,
          14,
          f.value === undefined || f.mixed
            ? colors.textMuted
            : f.tone
              ? toneColor(f.tone)
              : colors.text,
          "end",
        );
        break;
    }
    if (error && !flat) {
      c.strokeStyle = colors.danger;
      c.lineWidth = 1.5;
      framePath(ui, box);
      c.stroke();
    }
    let used = h + (stacked ? 24 : 0);
    const note = error ?? f.description;
    if (note) {
      if (error)
        drawGlyph(
          ui,
          { x: vx, y: y + used, w: 12, h: 15 },
          "warning",
          colors.danger,
        );
      // Cut off, a help line helps nobody. Two lines do for most, few need three.
      const left = vx + (error ? 17 : 0),
        w = r.x + r.w - left - 4,
        { lines } = clampLines(ui, note, w, 3, 12);
      lines.forEach((line, n) =>
        boxText(
          ui,
          line,
          { x: left, y: y + used + n * 15, w, h: 15 },
          12,
          error ? colors.danger : colors.textMuted,
        ),
      );
      used += 4 + lines.length * 15;
    }
    return used + 4;
  };

  return {
    /** For another object: its first setting comes first again. */
    toTop: () => area.scrollTo({ y: 0 }),
    area,
    get editing() {
      return draft?.id;
    },
    draw(r: Rect, p: PropertyGridProps) {
      // Leaving a field applies it, unless what was typed is refused.
      if (draft && ui.focus !== draft.id) {
        if (!commit?.()) draft = undefined;
      }
      commit = undefined;
      const words = p.filter?.trim().toLowerCase();
      const headH = targetSize(ui, 32);
      area.draw(r, (view) => {
        let y = view.y,
          shown = 0;
        for (const group of p.groups) {
          const fields = words
            ? group.fields.filter((f) => f.label.toLowerCase().includes(words))
            : group.fields;
          if (!fields.length) continue;
          shown++;
          const open = !!words || !collapsed.has(group.id);
          const headId = `${id}-${group.id}`,
            head = { x: view.x, y, w: view.w, h: headH };
          ui.button(
            headId,
            "",
            head,
            () => {
              if (!collapsed.delete(group.id)) collapsed.add(group.id);
            },
            {
              variant: "ghost",
              description: group.title,
              a11y: { role: "button", label: group.title, expanded: open },
            },
          );
          ui.onButton(() => {
            drawGlyph(
              ui,
              { x: head.x + 8, y, w: 12, h: headH },
              open ? "down" : "right",
              colors.primary,
            );
            const left = head.x + 28 + (group.icon ? 24 : 0);
            if (group.icon)
              drawDataIcon(
                ui,
                { x: head.x + 28, y: y + (headH - 16) / 2, w: 16, h: 16 },
                group.icon,
              );
            const changed = fields.filter((f) => f.onReset).length;
            const note = changed ? `${changed} changed` : "",
              nw = note ? textWidth(ui, note, 13) + 12 : 0;
            drawHeading(
              ui,
              group.title,
              left,
              y + (headH - 13) / 2,
              head.x + head.w - left - nw - 8,
            );
            if (note)
              boxText(
                ui,
                note,
                { ...head, w: head.w - 10 },
                13,
                colors.textMuted,
                "end",
              );
          });
          y += headH + 2;
          if (!open) continue;
          for (const f of fields) {
            y += drawField(
              group,
              f,
              { ...view.viewport, x: view.x, w: view.w },
              y,
            );
            hairline(ui, view.x + 10, y - 2, view.w - 10);
          }
          y += 8;
        }
        if (!shown)
          boxText(
            ui,
            "No matching fields",
            { x: view.x, y: view.y + 12, w: view.w, h: 20 },
            14,
            colors.textMuted,
            "center",
          );
        return y - view.y;
      });
    },
  };
}
