import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  addMonths,
  dayNumber,
  dayParts,
  type DurationUnit,
  formatDay,
  formatDuration,
  isoDay,
  MONTHS,
  monthStart,
  parseTime,
  splitDuration,
  timeMinutes,
  timeText,
  unitSeconds,
  weekday,
  WEEKDAYS,
} from "./date-math";
import { control, isPressed, roving, targetHeight } from "./input";
import { type ChoiceOption, createOptionList } from "./options";
import {
  cell,
  type ChoiceIcon,
  chamfer,
  colors,
  fade,
  focusRing,
  inset,
  line,
  well,
} from "./paint";
import { createPopover } from "./popover";
import { drawPickerField, drawPickerInput, type FieldState } from "./select";
import { clampTo } from "./sliders";
import { drawChips } from "./toggles";

const calendarIcon: ChoiceIcon = (ui, r, color) => {
  const c = ui.ctx;
  c.strokeStyle = c.fillStyle = color;
  c.lineWidth = 1.3;
  c.strokeRect(r.x + 1.5, r.y + 3, r.w - 3, r.h - 4.5);
  c.fillRect(r.x + 1.5, r.y + 3, r.w - 3, 3.5);
  c.fillRect(r.x + 4, r.y + 0.5, 1.5, 3);
  c.fillRect(r.x + r.w - 5.5, r.y + 0.5, 1.5, 3);
};
const clockIcon: ChoiceIcon = (ui, r, color) => {
  const c = ui.ctx,
    x = r.x + r.w / 2,
    y = r.y + r.h / 2;
  c.strokeStyle = color;
  c.lineWidth = 1.4;
  c.beginPath();
  c.arc(x, y, r.w / 2 - 1.5, 0, Math.PI * 2);
  c.moveTo(x, y - r.h / 4);
  c.lineTo(x, y);
  c.lineTo(x + r.w / 5, y + r.h / 8);
  c.stroke();
};

export interface DayRange {
  readonly from: string;
  /** Null while only the first day is chosen. */
  readonly to: string | null;
}
export interface DayLimits {
  /** Today in the calendar shown, for example the station's day. */
  readonly today?: string;
  readonly min?: string;
  readonly max?: string;
  readonly unavailable?: (day: string) => boolean;
  /** Put a dot under days that have something on them. */
  readonly marked?: (day: string) => boolean;
}
/** The next range when a day is pressed. The days may be chosen in either order. */
export function extendRange(range: DayRange | null, day: string): DayRange {
  if (!range || range.to !== null) return { from: day, to: null };
  return day < range.from
    ? { from: day, to: range.from }
    : { from: range.from, to: day };
}
export const calendarHeight = (ui: CanvasUI) =>
  targetHeight(ui, 34) + 24 + 6 * targetHeight(ui, 30);

/** A month grid. Arrow keys move by day and week, Page Up and Page Down by month. */
export function createCalendar(ui: CanvasUI, id: string) {
  let active = 0,
    months = false;
  return {
    /** Open on this day. */
    reset(day?: string | null, today?: string) {
      active =
        dayNumber(day) ??
        dayNumber(today) ??
        Math.floor(Date.now() / 86_400_000);
      months = false;
    },
    draw(
      r: Rect,
      p: DayLimits & {
        readonly label: string;
        readonly value: string | DayRange | null;
        readonly pick: (day: string) => void;
      },
    ) {
      if (!active)
        this.reset(
          typeof p.value === "string" ? p.value : p.value?.from,
          p.today,
        );
      const min = dayNumber(p.min) ?? -Infinity,
        max = dayNumber(p.max) ?? Infinity;
      const closed = (n: number) =>
        n < min || n > max || !!p.unavailable?.(isoDay(n));
      const go = (n: number) => {
        active = clampTo(n, min, max);
        ui.invalidate();
      };
      const { year, month } = dayParts(active);
      const head = targetHeight(ui, 34),
        // A short screen squeezes the weeks instead of cutting off the last one.
        rowH = Math.min(targetHeight(ui, 30), (r.h - head - 24) / 6);
      const press = (key: string, run: () => void) => () => {
        run();
        ui.focus = id;
      };
      control(ui, id, r, {
        a11y: {
          role: "region",
          label: p.label,
          valueText: months
            ? `${MONTHS[month]} ${year}`
            : `${formatDay(isoDay(active))}${closed(active) ? ", unavailable" : ""}`,
        },
        hint: "Arrow keys move. Page Up and Page Down change month. Enter chooses",
        key: (e) => {
          const step = months
            ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }
            : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
          const by = step[e.key as "ArrowUp"];
          if (by !== undefined)
            go(months ? addMonths(active, by) : active + by);
          else if (e.key === "PageUp" || e.key === "PageDown") {
            const n = e.key === "PageUp" ? -1 : 1;
            go(addMonths(active, n * (months || e.shiftKey ? 12 : 1)));
          } else if (e.key === "Home" && !months) go(active - weekday(active));
          else if (e.key === "End" && !months) go(active + 6 - weekday(active));
          else if (e.key === "Enter" || e.key === " ") {
            if (e.repeat) return true;
            if (months) months = false;
            else if (!closed(active)) p.pick(isoDay(active));
          } else return false;
          return true;
        },
        wheel: (dy) => {
          go(addMonths(active, dy > 0 ? 1 : -1));
          return true;
        },
      });
      ui.button(
        id + "-previous",
        "‹",
        { x: r.x, y: r.y, w: 36, h: head - 4 },
        press("previous", () => go(addMonths(active, months ? -12 : -1))),
        {
          variant: "ghost",
          a11y: { label: months ? "Previous year" : "Previous month" },
        },
      );
      ui.button(
        id + "-next",
        "›",
        { x: r.x + r.w - 36, y: r.y, w: 36, h: head - 4 },
        press("next", () => go(addMonths(active, months ? 12 : 1))),
        {
          variant: "ghost",
          a11y: { label: months ? "Next year" : "Next month" },
        },
      );
      const title = months ? String(year) : `${MONTHS[month]} ${year}`;
      const titleBox = { x: r.x + 40, y: r.y, w: r.w - 80, h: head - 4 };
      cell(ui, titleBox, { hovered: ui.hover === id + "-title" });
      line(ui, title, titleBox, { size: 16, align: "center" });
      control(ui, id + "-title", titleBox, {
        skipTab: true,
        action: press("title", () => {
          months = !months;
        }),
        a11y: {
          role: "button",
          label: months ? "Show days" : "Choose a month",
        },
      });
      // The surface receives keys, so skip the arrows when tabbing.
      for (const hit of ui.hits.slice(-3)) hit.skipTab = true;
      const top = r.y + head + 2;
      if (months) {
        const h = (r.y + r.h - top) / 4,
          w = r.w / 3;
        MONTHS.forEach((name, i) => {
          const box = {
            x: r.x + (i % 3) * w + 2,
            y: top + Math.floor(i / 3) * h + 2,
            w: w - 4,
            h: h - 4,
          };
          const key = `${id}-month-${i}`;
          const n = addMonths(active, i - month);
          const { year: y0, month: m0 } = dayParts(n);
          const first = Date.UTC(y0, m0, 1) / 86_400_000,
            last = Date.UTC(y0, m0 + 1, 0) / 86_400_000;
          const disabled = last < min || first > max;
          cell(ui, box, {
            selected: i === month,
            hovered: !disabled && ui.hover === key,
            outline: true,
            disabled,
          });
          line(ui, name.slice(0, 3), box, {
            align: "center",
            color: disabled ? colors.textMuted : colors.text,
          });
          control(ui, key, box, {
            skipTab: true,
            disabled,
            action: press("month", () => {
              go(n);
              months = false;
            }),
            a11y: { role: "option", label: `${name} ${year}` },
          });
        });
        return;
      }
      const w = r.w / 7;
      WEEKDAYS.forEach((name, i) =>
        line(
          ui,
          name,
          { x: r.x + i * w, y: top, w, h: 20 },
          { size: 12, align: "center", color: colors.textMuted },
        ),
      );
      const start = monthStart(year, month);
      const range = typeof p.value === "string" ? null : p.value;
      const from = dayNumber(
          typeof p.value === "string" ? p.value : range?.from,
        ),
        to = dayNumber(range?.to);
      const today = dayNumber(p.today);
      const hoverDay = ui.hover.startsWith(id + "-day-")
        ? Number(ui.hover.slice(id.length + 5))
        : undefined;
      // While a range is half chosen, show where it would end.
      const end =
        to ??
        (range
          ? (hoverDay ?? (ui.inputModality === "pointer" ? from : active))
          : undefined);
      const low = Math.min(from ?? NaN, end ?? NaN),
        high = Math.max(from ?? NaN, end ?? NaN);
      const c = ui.ctx;
      for (let i = 0; i < 42; i++) {
        const n = start + i;
        const { day, month: m } = dayParts(n);
        const outside = m !== month;
        const box = {
          x: r.x + (i % 7) * w + 1,
          y: top + 22 + Math.floor(i / 7) * rowH,
          w: w - 2,
          h: rowH - 2,
        };
        const key = `${id}-day-${n}`;
        const off = closed(n);
        const picked = n === from || (range !== null && n === to);
        if (n > low && n < high) {
          c.fillStyle = fade(colors.glow, to === undefined ? 0.16 : 0.26);
          c.fillRect(box.x - 1, box.y + 2, w, box.h - 4);
        }
        cell(ui, box, {
          selected: picked,
          hovered: !off && ui.hover === key,
          active:
            n === active && ui.focus === id && ui.inputModality !== "pointer",
          pressed: isPressed(ui, key),
        });
        if (n === today && !picked) {
          chamfer(c, inset(box, 1.5), 4);
          c.lineWidth = 1;
          c.strokeStyle = colors.warning;
          c.stroke();
        }
        line(ui, String(day), box, {
          size: 14,
          align: "center",
          color: off
            ? fade(colors.textMuted, 0.55)
            : outside
              ? colors.textMuted
              : colors.text,
        });
        if (off && !outside) {
          c.strokeStyle = fade(colors.textMuted, 0.7);
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(box.x + box.w / 2 - 8, box.y + box.h / 2);
          c.lineTo(box.x + box.w / 2 + 8, box.y + box.h / 2);
          c.stroke();
        }
        if (p.marked?.(isoDay(n))) {
          c.fillStyle = off ? colors.textMuted : colors.primary;
          c.fillRect(box.x + box.w / 2 - 2, box.y + box.h - 5, 4, 2);
        }
        control(ui, key, box, {
          skipTab: true,
          disabled: off,
          action: press("day", () => {
            active = n;
            p.pick(isoDay(n));
          }),
          a11y: {
            role: "option",
            label: formatDay(isoDay(n)),
            selected: picked,
          },
        });
      }
    },
  };
}

export type DateFieldProps = FieldState &
  DayLimits & {
    readonly value: string | null;
    readonly change: (day: string | null) => void;
    readonly clearable?: boolean;
  };
const CALENDAR_W = 276;
function footerButtons(
  ui: CanvasUI,
  box: Rect,
  buttons: readonly {
    id: string;
    label: string;
    run: () => void;
    disabled?: boolean;
  }[],
) {
  const w = (box.w - (buttons.length - 1) * 6) / buttons.length;
  buttons.forEach((b, i) =>
    ui.button(b.id, b.label, { ...box, x: box.x + i * (w + 6), w }, b.run, {
      variant: "secondary",
      disabled: b.disabled,
    }),
  );
}
/** One calendar day. */
export function createDateField(ui: CanvasUI, id: string) {
  const pop = createPopover(ui, id);
  const calendar = createCalendar(ui, id + "-calendar");
  return {
    isOpen: pop.isOpen,
    draw(r: Rect, p: DateFieldProps) {
      const open = pop.isOpen() && !p.disabled;
      drawPickerField(ui, id, r, {
        ...p,
        open,
        show: () => {
          calendar.reset(p.value, p.today);
          pop.show();
        },
        text: formatDay(p.value) || undefined,
        placeholder: p.placeholder ?? "Choose a date",
        trailing: calendarIcon,
        clear: p.clearable && p.value ? () => p.change(null) : undefined,
      });
      if (!open) return;
      const pick = (day: string) => {
        pop.hide();
        if (day !== p.value) p.change(day);
      };
      const foot = p.today ? targetHeight(ui, 30) + 6 : 0;
      const today = dayNumber(p.today);
      pop.draw(
        r,
        { w: CALENDAR_W + 20, h: calendarHeight(ui) + 20 + foot, rigid: true },
        {
          initialFocus: id + "-calendar",
          draw: (box) => {
            const body = inset(box, 10);
            calendar.draw({ ...body, h: body.h - foot }, { ...p, pick });
            if (p.today)
              footerButtons(
                ui,
                { ...body, y: body.y + body.h - foot + 6, h: foot - 6 },
                [
                  {
                    id: id + "-today",
                    label: "Today",
                    run: () => pick(p.today!),
                    disabled:
                      today === undefined ||
                      p.unavailable?.(p.today) ||
                      today < (dayNumber(p.min) ?? -Infinity) ||
                      today > (dayNumber(p.max) ?? Infinity),
                  },
                ],
              );
          },
        },
      );
    },
  };
}

export type DateRangeFieldProps = FieldState &
  DayLimits & {
    readonly value: { readonly from: string; readonly to: string } | null;
    readonly change: (value: { from: string; to: string } | null) => void;
    /** Common ranges, such as the last week. */
    readonly presets?: readonly {
      readonly id: string;
      readonly label: string;
      readonly from: string;
      readonly to: string;
    }[];
    readonly clearable?: boolean;
  };
/** A first and last day, chosen in either order. */
export function createDateRangeField(ui: CanvasUI, id: string) {
  const pop = createPopover(ui, id);
  const calendar = createCalendar(ui, id + "-calendar");
  let draft: DayRange | null = null;
  return {
    isOpen: pop.isOpen,
    draw(r: Rect, p: DateRangeFieldProps) {
      const open = pop.isOpen() && !p.disabled;
      const show = (v: { from: string; to: string | null }) => {
        const to = v.to ? formatDay(v.to) : "…";
        const from = formatDay(v.from);
        // Leave out a year that both days share.
        return v.to && v.from.slice(0, 4) === v.to.slice(0, 4)
          ? `${from.slice(0, -5)} – ${to}`
          : `${from} – ${to}`;
      };
      drawPickerField(ui, id, r, {
        ...p,
        open,
        show: () => {
          draft = p.value;
          calendar.reset(p.value?.to, p.today);
          pop.show();
        },
        text: p.value ? show(p.value) : undefined,
        placeholder: p.placeholder ?? "Choose dates",
        trailing: calendarIcon,
        clear: p.clearable && p.value ? () => p.change(null) : undefined,
      });
      if (!open) return;
      const finish = (from: string, to: string) => {
        pop.hide();
        p.change({ from, to });
      };
      const chips = p.presets?.length ? targetHeight(ui, 28) + 10 : 0;
      pop.draw(
        r,
        { w: CALENDAR_W + 20, h: calendarHeight(ui) + 42 + chips, rigid: true },
        {
          initialFocus: id + "-calendar",
          draw: (box) => {
            const body = inset(box, 10);
            if (p.presets?.length)
              drawChips(ui, id + "-preset", body, {
                label: "Ranges",
                lines: 1,
                items: p.presets.map((q) => ({ value: q.id, label: q.label })),
                press: (key) => {
                  const q = p.presets!.find((o) => o.id === key)!;
                  finish(q.from, q.to);
                },
              });
            calendar.draw(
              { ...body, y: body.y + chips, h: body.h - chips - 22 },
              {
                ...p,
                value: draft,
                pick: (day) => {
                  draft = extendRange(draft, day);
                  if (draft.to) finish(draft.from, draft.to);
                  ui.invalidate();
                },
              },
            );
            line(
              ui,
              draft && !draft.to
                ? `${formatDay(draft.from)} – choose the last day`
                : draft
                  ? show(draft)
                  : "Choose the first day",
              { x: body.x + 2, y: body.y + body.h - 20, w: body.w - 4, h: 20 },
              { size: 13, color: colors.textSecondary },
            );
          },
        },
      );
    },
  };
}

const slots = new Map<string, readonly ChoiceOption[]>();
/** Times of day, spaced by `step` minutes. The same array is returned each time. */
export function timeSlots(step = 15, min = "00:00", max = "23:59") {
  const key = `${step}/${min}/${max}`;
  let list = slots.get(key);
  if (!list) {
    const made: ChoiceOption[] = [];
    const last = timeMinutes(max) ?? 1439;
    for (
      let m = timeMinutes(min) ?? 0;
      m <= last && m < 1440;
      m += Math.max(1, step)
    )
      made.push({ value: timeText(m), label: timeText(m) });
    if (slots.size > 24) slots.clear();
    slots.set(key, (list = made));
  }
  return list;
}
export type TimeFieldProps = FieldState & {
  readonly value: string | null;
  readonly change: (time: string | null) => void;
  readonly step?: number;
  readonly min?: string;
  readonly max?: string;
  readonly clearable?: boolean;
};
const nearest = (options: readonly ChoiceOption[], time?: string | null) => {
  const at = timeMinutes(time) ?? 0;
  let best: ChoiceOption | undefined;
  for (const o of options)
    if (
      !best ||
      Math.abs(timeMinutes(o.value)! - at) <
        Math.abs(timeMinutes(best.value)! - at)
    )
      best = o;
  return best?.value;
};
/** A time of day, typed as people write it (930, 9:30, 9pm) or picked from a list. */
export function createTimeField(ui: CanvasUI, id: string) {
  const pop = createPopover(ui, id);
  const list = createOptionList(ui, id + "-list");
  let draft = "";
  return {
    isOpen: pop.isOpen,
    draw(r: Rect, p: TimeFieldProps) {
      const open = pop.isOpen() && !p.disabled;
      const options = timeSlots(p.step, p.min, p.max);
      const allowed = (t: string | undefined) =>
        t !== undefined && t >= (p.min ?? "00:00") && t <= (p.max ?? "23:59");
      const show = (text = "") => {
        // A second key can arrive before the panel is painted and takes focus.
        if (pop.pending()) {
          draft += text;
          return ui.invalidate();
        }
        draft = text;
        list.reset(nearest(options, p.value ?? "12:00"));
        pop.show();
      };
      const choose = (time: string) => {
        pop.hide();
        if (time !== p.value) p.change(time);
      };
      drawPickerField(ui, id, r, {
        ...p,
        open,
        show: () => show(),
        text: p.value ?? undefined,
        placeholder: p.placeholder ?? "Choose a time",
        trailing: clockIcon,
        clear: p.clearable && p.value ? () => p.change(null) : undefined,
        key: (e) => {
          if (!/^\d$/.test(e.key)) return false;
          show(e.key);
          return true;
        },
      });
      if (!open) return;
      const typed = parseTime(draft);
      const props = {
        label: p.label,
        options,
        focusId: id + "-text",
        selected: (v: string) => v === p.value,
        pick: (o: ChoiceOption) => choose(o.value),
      };
      pop.draw(
        r,
        { w: Math.max(150, r.w), h: Math.min(230, list.height(props) + 12) },
        {
          field: true,
          initialFocus: id + "-text",
          draw: (box) => {
            drawPickerInput(ui, id + "-text", r, {
              label: p.label,
              value: draft,
              max: 8,
              placeholder: p.value ?? "HH:MM",
              invalid: !!draft && draft.length > 2 && !allowed(typed),
              change: (text) => {
                draft = text;
                const t = parseTime(text);
                if (allowed(t)) list.reset(nearest(options, t));
                ui.invalidate();
              },
              key: (e) => {
                if (e.key === "Enter" && draft) {
                  if (allowed(typed)) choose(typed!);
                  return true;
                }
                if (e.key.startsWith("Arrow")) draft = "";
                return list.key(e, props);
              },
              valueText: typed ?? list.activeLabel(props),
            });
            list.draw(inset(box, 6), props);
          },
        },
      );
    },
  };
}

export type DateTimeFieldProps = FieldState &
  DayLimits & {
    /** "YYYY-MM-DDTHH:mm" */
    readonly value: string | null;
    readonly change: (value: string) => void;
    readonly step?: number;
    /** The clock these times belong to, shown in the field. */
    readonly zone?: string;
  };
/** A day and a time in one panel. */
export function createDateTimeField(ui: CanvasUI, id: string) {
  const pop = createPopover(ui, id);
  const calendar = createCalendar(ui, id + "-calendar");
  const list = createOptionList(ui, id + "-times");
  return {
    isOpen: pop.isOpen,
    draw(r: Rect, p: DateTimeFieldProps) {
      const open = pop.isOpen() && !p.disabled;
      const day = p.value?.slice(0, 10) ?? null,
        time = p.value?.slice(11, 16) ?? null;
      const options = timeSlots(p.step);
      drawPickerField(ui, id, r, {
        ...p,
        open,
        show: () => {
          calendar.reset(day, p.today);
          list.reset(nearest(options, time ?? "09:00"));
          pop.show();
        },
        text: p.value ? `${formatDay(day)}, ${time}` : undefined,
        placeholder: p.placeholder ?? "Choose a date and time",
        detail: p.zone,
        trailing: calendarIcon,
      });
      if (!open) return;
      const side = ui.width >= 440;
      const times = side ? 108 : 0;
      const under = side ? 0 : 118;
      pop.draw(
        r,
        {
          w: CALENDAR_W + 20 + times,
          h: calendarHeight(ui) + 20 + under,
          rigid: true,
        },
        {
          initialFocus: id + "-calendar",
          draw: (box) => {
            const body = inset(box, 10);
            calendar.draw(
              { ...body, w: body.w - times, h: body.h - under },
              {
                ...p,
                value: day,
                pick: (d) => {
                  p.change(`${d}T${time ?? "09:00"}`);
                  // Go on to the time, as the day alone is not the answer. The
                  // calendar takes focus back after a press, so wait for it.
                  queueMicrotask(() => {
                    ui.focus = id + "-times";
                    ui.invalidate();
                  });
                },
              },
            );
            const props = {
              label: p.label + ", time",
              options,
              selected: (v: string) => v === time,
              pick: (o: ChoiceOption) => {
                pop.hide();
                p.change(
                  `${day ?? p.today ?? isoDay(Math.floor(Date.now() / 86_400_000))}T${o.value}`,
                );
              },
            };
            const at: Rect = side
              ? {
                  x: body.x + body.w - times + 10,
                  y: body.y,
                  w: times - 10,
                  h: body.h,
                }
              : {
                  ...body,
                  y: body.y + body.h - under + 8,
                  h: under - 8,
                };
            ui.ctx.fillStyle = fade(colors.border, 0.5);
            if (side) ui.ctx.fillRect(at.x - 6, at.y, 1, at.h);
            else ui.ctx.fillRect(at.x, at.y - 5, at.w, 1);
            list.draw(at, props);
            focusRing(ui, id + "-times", at, -2);
          },
        },
      );
    },
  };
}

const unitNames: Record<DurationUnit, string> = {
  d: "Days",
  h: "Hours",
  m: "Minutes",
  s: "Seconds",
};
export interface DurationPickerProps {
  readonly label: string;
  readonly seconds: number;
  readonly change: (seconds: number) => void;
  readonly units?: readonly DurationUnit[];
  readonly min?: number;
  readonly max?: number;
  /** Seconds. Shown as quick choices. */
  readonly presets?: readonly number[];
  readonly disabled?: boolean;
}
/** Days, hours and minutes, one box each. Up and Down change a box, digits type
 * into it. Returns the height used. */
export function createDurationPicker(ui: CanvasUI, id: string) {
  let typedIn = "",
    typedAt = -1e9,
    typed = "";
  return {
    draw(r: Rect, p: DurationPickerProps) {
      const units = p.units ?? ["d", "h", "m"];
      const parts = splitDuration(p.seconds, units);
      const lo = p.min ?? 0,
        hi = p.max ?? 100 * 86400 - 1;
      const set = (seconds: number) => {
        const next = clampTo(Math.round(seconds), lo, hi);
        if (next !== p.seconds) p.change(next);
      };
      const gap = 8;
      const w = Math.min(92, (r.w - gap * (units.length - 1)) / units.length);
      const arrow = targetHeight(ui, 24);
      const h = arrow * 2 + 40;
      const items = units.map((u, i) => ({
        id: `${id}-${u}`,
        rect: { x: r.x + i * (w + gap), y: r.y, w, h },
        disabled: p.disabled,
      }));
      const nav = roving(ui, items, undefined, { orientation: "horizontal" });
      units.forEach((u, i) => {
        const { id: boxId, rect } = items[i];
        const one = unitSeconds(u);
        well(ui, rect, { disabled: p.disabled, cut: 7 });
        const middle = { ...rect, y: rect.y + arrow, h: 40 };
        line(
          ui,
          String(parts[i]).padStart(2, "0"),
          { ...middle, h: 24 },
          {
            size: 22,
            align: "center",
            color: p.disabled ? colors.textMuted : colors.text,
          },
        );
        line(
          ui,
          unitNames[u],
          { ...middle, y: middle.y + 23, h: 15 },
          { size: 12, align: "center", color: colors.textSecondary },
        );
        control(ui, boxId, rect, {
          disabled: p.disabled,
          a11y: {
            role: "slider",
            label: `${p.label}, ${unitNames[u].toLowerCase()}`,
            valueText: String(parts[i]),
          },
          grid: {
            hint: "Up and Down change it. Digits type a value. Left and Right change box",
            enter: nav.enter,
            key: (code) => {
              if (code === "ArrowUp" || code === "ArrowDown") {
                set(p.seconds + (code === "ArrowUp" ? one : -one));
                return true;
              }
              return nav.key(code);
            },
          },
          key: (e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              set(p.seconds + (e.key === "ArrowUp" ? one : -one));
              return true;
            }
            if (!/^\d$/.test(e.key)) return false;
            const now = performance.now();
            typed =
              typedIn === boxId && now - typedAt < 900
                ? (typed + e.key).slice(-2)
                : e.key;
            typedIn = boxId;
            typedAt = now;
            const cap = u === "d" ? 99 : u === "h" ? 23 : 59;
            // The first unit may hold more than a clock would show.
            const n = i ? Math.min(cap, Number(typed)) : Number(typed);
            set(p.seconds + (n - parts[i]) * one);
            return true;
          },
        });
        for (const up of [true, false]) {
          const key = `${boxId}-${up ? "up" : "down"}`;
          const box = {
            x: rect.x + 3,
            y: up ? rect.y + 2 : rect.y + rect.h - arrow - 1,
            w: rect.w - 6,
            h: arrow - 1,
          };
          const disabled =
            p.disabled || (up ? p.seconds >= hi : p.seconds <= lo);
          cell(ui, box, {
            hovered: !disabled && ui.hover === key,
            pressed: isPressed(ui, key),
          });
          line(ui, up ? "▲" : "▼", box, {
            size: 10,
            align: "center",
            color: disabled ? fade(colors.textMuted, 0.5) : colors.primary,
          });
          control(ui, key, box, {
            disabled,
            skipTab: true,
            action: () => {
              set(p.seconds + (up ? one : -one));
              ui.focus = boxId;
            },
            a11y: {
              label: `${up ? "More" : "Fewer"} ${unitNames[u].toLowerCase()}`,
            },
          });
        }
        focusRing(ui, boxId, rect);
      });
      if (!p.presets?.length) return h;
      return (
        h +
        10 +
        drawChips(
          ui,
          id + "-preset",
          { x: r.x, y: r.y + h + 10, w: r.w, h: 0 },
          {
            label: p.label,
            disabled: p.disabled,
            items: p.presets.map((s) => ({
              value: String(s),
              label: formatDuration(s, units),
            })),
            single: true,
            selected: [String(p.seconds)],
            press: (s) => set(Number(s)),
          },
        )
      );
    },
  };
}
