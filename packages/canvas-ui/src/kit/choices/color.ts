import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import {
  addGradientStop,
  formatHex,
  type Gradient,
  type Hsv,
  hsvToRgb,
  moveGradientStop,
  paintGradient,
  parseHex,
  readableOn,
  type Rgb,
  rgbToHsv,
} from "./color-math";
import { drawAngleDial, wrapDegrees } from "./dials";
import { control, dragControl, isPressed, roving, targetHeight } from "./input";
import {
  chamfer,
  colors,
  fade,
  focusRing,
  glyph,
  iconBox,
  inset,
  line,
  textWidth,
} from "./paint";
import { createPopover } from "./popover";
import { drawPickerField, drawPickerInput, type FieldState } from "./select";
import { clampTo } from "./sliders";
import { drawSegmented } from "./toggles";

/** Squares behind colours that let light through. */
export function checkerboard(ui: CanvasUI, r: Rect, size = 6) {
  const c = ui.ctx;
  c.fillStyle = colors.textSecondary;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = colors.textMuted;
  for (let y = 0; y * size < r.h; y++)
    for (let x = y % 2; x * size < r.w; x += 2)
      c.fillRect(
        r.x + x * size,
        r.y + y * size,
        Math.min(size, r.w - x * size),
        Math.min(size, r.h - y * size),
      );
}
function colorFill(ui: CanvasUI, r: Rect, color: string) {
  if (color.length > 7) checkerboard(ui, r);
  ui.ctx.fillStyle = color;
  ui.ctx.fillRect(r.x, r.y, r.w, r.h);
}

export interface Swatch {
  readonly color: string;
  readonly label: string;
}
export interface SwatchPickerProps {
  readonly label: string;
  readonly swatches: readonly Swatch[];
  /** Null when no swatch is chosen. Undefined colours use `none`. */
  readonly value: string | null;
  readonly change: (color: string | null) => void;
  /** Label of an extra first swatch that removes the paint. */
  readonly none?: string;
  readonly disabled?: boolean;
  readonly size?: number;
}
const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
/** A colour from a small authored set. The chosen one has a frame and a tick. Returns
 * the height used. */
export function drawSwatchPicker(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: SwatchPickerProps,
) {
  const all: readonly { color: string | null; label: string }[] = p.none
    ? [{ color: null, label: p.none }, ...p.swatches]
    : p.swatches;
  const gap = 6;
  const least = targetHeight(ui, p.size ?? 30);
  const columns = Math.max(
    1,
    Math.min(all.length, Math.floor((r.w + gap) / (least + gap))),
  );
  const w = Math.min((r.w - gap * (columns - 1)) / columns, least * 1.5);
  const items = all.map((s, i) => ({
    id: `${id}-${i}`,
    rect: {
      x: r.x + (i % columns) * (w + gap),
      y: r.y + Math.floor(i / columns) * (least + gap),
      w,
      h: least,
    },
    disabled: p.disabled,
  }));
  const current = all.findIndex((s) => same(s.color, p.value));
  const grid = roving(ui, items, items[current]?.id, {
    hint: "Arrow keys choose",
    follow: (item) => {
      const s = all[items.findIndex((i) => i.id === item.id)];
      if (!same(s.color, p.value)) p.change(s.color);
    },
  });
  const c = ui.ctx;
  all.forEach((s, i) => {
    const { id: itemId, rect } = items[i];
    const on = i === current;
    const hovered = !p.disabled && ui.hover === itemId;
    c.save();
    chamfer(c, inset(rect, on ? 3 : 1), 5);
    c.clip();
    c.globalAlpha = p.disabled ? 0.4 : 1;
    if (s.color) colorFill(ui, rect, s.color);
    else {
      c.fillStyle = colors.input;
      c.fillRect(rect.x, rect.y, rect.w, rect.h);
      c.strokeStyle = colors.danger;
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(rect.x + 3, rect.y + rect.h - 3);
      c.lineTo(rect.x + rect.w - 3, rect.y + 3);
      c.stroke();
    }
    c.restore();
    chamfer(c, inset(rect, on ? 0.5 : 1.5), 5);
    c.lineWidth = on ? 2 : 1;
    c.strokeStyle = on
      ? colors.primary
      : hovered || isPressed(ui, itemId)
        ? colors.text
        : fade(colors.textSecondary, 0.5);
    c.stroke();
    if (on)
      glyph(
        ui,
        "check",
        iconBox(rect, 15),
        s.color ? readableOn(parseHex(s.color)?.rgb ?? [0, 0, 0]) : colors.text,
        2.4,
      );
    focusRing(ui, itemId, rect, -2);
    control(ui, itemId, rect, {
      disabled: p.disabled,
      grid,
      action: () => {
        if (!on) p.change(s.color);
      },
      a11y: {
        role: "option",
        label: `${p.label}: ${s.label}`,
        selected: on,
        position: { index: i, total: all.length },
      },
    });
  });
  return Math.ceil(all.length / columns) * (least + gap) - gap;
}

export interface ColorPickerProps {
  readonly label: string;
  /** #rrggbb, or #rrggbbaa with `alpha`. */
  readonly value: string;
  readonly change: (color: string) => void;
  /** Runs once when a drag or an entry is finished. Use it to save and to remember
   * recent colours. */
  readonly commit?: (color: string) => void;
  readonly alpha?: boolean;
  readonly swatches?: readonly Swatch[];
  readonly recent?: readonly string[];
  readonly disabled?: boolean;
}
const hueStops = [0, 60, 120, 180, 240, 300, 360].map((h) => ({
  at: h / 360,
  color: formatHex(hsvToRgb({ h, s: 1, v: 1 })),
}));
/** Spectrum, hue, opacity, hex and channel values. */
export function createColorPicker(ui: CanvasUI, id: string) {
  let hsv: Hsv = { h: 0, s: 0, v: 0 },
    alpha = 1,
    shown = "";
  // Text being typed is kept until it is a whole colour.
  let draft: { field: string; text: string } | undefined;
  const sync = (value: string) => {
    if (value === shown) return;
    const read = parseHex(value);
    if (!read) return;
    const next = rgbToHsv(read.rgb);
    // Grey has no hue and black no saturation: keep the handles where they were.
    hsv = {
      h: next.s && next.v ? next.h : hsv.h,
      s: next.v ? next.s : hsv.s,
      v: next.v,
    };
    alpha = read.alpha;
    shown = value;
  };
  const height = (
    p: Pick<ColorPickerProps, "alpha" | "swatches" | "recent">,
    w: number,
  ) => {
    const tile = targetHeight(ui, 26) + 6;
    const columns = Math.max(1, Math.floor((w + 6) / tile));
    const rows = (n: number) => Math.ceil(n / columns) * tile;
    const bar = targetHeight(ui, 24) + 6;
    return (
      132 +
      bar * (p.alpha ? 2 : 1) +
      4 +
      targetHeight(ui, 32) +
      6 +
      targetHeight(ui, 30) +
      26 +
      (p.swatches?.length ? 22 + rows(p.swatches.length) : 0) +
      (p.recent?.length ? 22 + rows(p.recent.length) : 0)
    );
  };
  return {
    height,
    draw(r: Rect, p: ColorPickerProps) {
      sync(p.value);
      const c = ui.ctx;
      const emit = (next: Hsv, a = alpha) => {
        hsv = next;
        alpha = a;
        draft = undefined;
        shown = formatHex(hsvToRgb(next), p.alpha ? a : 1);
        p.change(shown);
      };
      const done = () => p.commit?.(shown);
      const rgb = hsvToRgb(hsv);
      const area = { x: r.x, y: r.y, w: r.w, h: 124 };
      const pure = formatHex(hsvToRgb({ h: hsv.h, s: 1, v: 1 }));
      c.save();
      chamfer(c, area, 6);
      c.clip();
      c.globalAlpha = p.disabled ? 0.35 : 1;
      const across = c.createLinearGradient(area.x, 0, area.x + area.w, 0);
      across.addColorStop(0, "#ffffff");
      across.addColorStop(1, pure);
      c.fillStyle = across;
      c.fillRect(area.x, area.y, area.w, area.h);
      const down = c.createLinearGradient(0, area.y, 0, area.y + area.h);
      down.addColorStop(0, "rgba(0,0,0,0)");
      down.addColorStop(1, "#000000");
      c.fillStyle = down;
      c.fillRect(area.x, area.y, area.w, area.h);
      c.restore();
      chamfer(c, inset(area, 0.5), 6);
      c.lineWidth = 1;
      c.strokeStyle =
        ui.hover === id + "-area" ? colors.primary : colors.border;
      c.stroke();
      const hx = area.x + hsv.s * area.w,
        hy = area.y + (1 - hsv.v) * area.h;
      const bead = (x: number, y: number, color: string) => {
        c.beginPath();
        c.arc(x, y, 7, 0, Math.PI * 2);
        c.fillStyle = color;
        c.fill();
        c.lineWidth = 3;
        c.strokeStyle = colors.background;
        c.stroke();
        c.lineWidth = 1.5;
        c.strokeStyle = colors.text;
        c.stroke();
      };
      bead(
        clampTo(hx, area.x + 7, area.x + area.w - 7),
        clampTo(hy, area.y + 7, area.y + area.h - 7),
        formatHex(rgb),
      );
      focusRing(ui, id + "-area", area);
      let px = hx,
        py = hy;
      const pickAt = () =>
        emit({
          ...hsv,
          s: clampTo((px - area.x) / area.w, 0, 1),
          v: 1 - clampTo((py - area.y) / area.h, 0, 1),
        });
      dragControl(ui, id + "-area", area, {
        disabled: p.disabled,
        a11y: {
          role: "slider",
          label: `${p.label}, saturation and brightness`,
          valueText: `${Math.round(hsv.s * 100)}%, ${Math.round(hsv.v * 100)}%`,
        },
        hint: "Left and Right change saturation. Up and Down change brightness",
        start: (x, y) => {
          px = x;
          py = y;
          pickAt();
        },
        move: (dx, dy) => {
          px += dx;
          py += dy;
          pickAt();
        },
        end: done,
        key: (e) => {
          const by = e.shiftKey ? 0.01 : 0.05;
          const d = arrow(e);
          if (!d) return false;
          emit({
            ...hsv,
            s: clampTo(hsv.s + d[0] * by, 0, 1),
            v: clampTo(hsv.v + d[1] * by, 0, 1),
          });
          done();
          return true;
        },
      });
      let y = area.y + area.h + 8;
      const rail = (
        key: string,
        label: string,
        value: number,
        text: string,
        step: number,
        fill: (box: Rect) => void,
        set: (v: number) => void,
        color: string,
      ) => {
        const railId = `${id}-${key}`;
        const box = { x: r.x, y, w: r.w, h: targetHeight(ui, 24) };
        const bar = { x: box.x, y: box.y + box.h / 2 - 7, w: box.w, h: 14 };
        c.save();
        chamfer(c, bar, 4);
        c.clip();
        c.globalAlpha = p.disabled ? 0.35 : 1;
        fill(bar);
        c.restore();
        chamfer(c, inset(bar, 0.5), 4);
        c.lineWidth = 1;
        c.strokeStyle = ui.hover === railId ? colors.primary : colors.border;
        c.stroke();
        const x0 = bar.x + 8,
          span = Math.max(1, bar.w - 16);
        bead(x0 + value * span, bar.y + 7, color);
        focusRing(ui, railId, { ...box, y: bar.y - 4, h: 22 }, 0);
        let x = x0 + value * span;
        dragControl(ui, railId, box, {
          disabled: p.disabled,
          a11y: {
            role: "slider",
            label: `${p.label}, ${label}`,
            valueText: text,
          },
          hint: "Left and Right adjust",
          start: (sx) => {
            x = sx;
            set(clampTo((x - x0) / span, 0, 1));
          },
          move: (dx) => {
            x += dx;
            set(clampTo((x - x0) / span, 0, 1));
          },
          end: done,
          key: (e) => {
            const d = arrow(e);
            const next =
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? 1
                  : d && value + (d[0] || d[1]) * step * (e.shiftKey ? 1 : 5);
            if (next === undefined) return false;
            set(clampTo(next, 0, 1));
            done();
            return true;
          },
        });
        y += box.h + 6;
      };
      rail(
        "hue",
        "hue",
        hsv.h / 360,
        `${Math.round(hsv.h)} degrees`,
        1 / 360,
        (bar) => {
          const g = c.createLinearGradient(bar.x + 8, 0, bar.x + bar.w - 8, 0);
          for (const s of hueStops) g.addColorStop(s.at, s.color);
          c.fillStyle = g;
          c.fillRect(bar.x, bar.y, bar.w, bar.h);
        },
        (v) => emit({ ...hsv, h: Math.min(359.9, v * 360) }),
        pure,
      );
      if (p.alpha)
        rail(
          "alpha",
          "opacity",
          alpha,
          `${Math.round(alpha * 100)}%`,
          0.01,
          (bar) => {
            checkerboard(ui, bar);
            const g = c.createLinearGradient(
              bar.x + 8,
              0,
              bar.x + bar.w - 8,
              0,
            );
            const solid = formatHex(rgb);
            g.addColorStop(0, solid + "00");
            g.addColorStop(1, solid);
            c.fillStyle = g;
            c.fillRect(bar.x, bar.y, bar.w, bar.h);
          },
          (v) => emit(hsv, v),
          formatHex(rgb),
        );
      y += 4;
      const text = shown || p.value;
      const chip = { x: r.x, y, w: 42, h: targetHeight(ui, 32) };
      c.save();
      chamfer(c, chip, 5);
      c.clip();
      colorFill(ui, chip, text);
      c.restore();
      chamfer(c, inset(chip, 0.5), 5);
      c.strokeStyle = colors.border;
      c.lineWidth = 1;
      c.stroke();
      const entry = (
        key: string,
        label: string,
        value: string,
        box: Rect,
        max: number,
        read: (text: string, entered?: boolean) => (() => void) | undefined,
      ) => {
        const editing = draft?.field === key && ui.focus === `${id}-${key}`;
        const now = editing ? draft!.text : value;
        const apply = read(now);
        drawPickerInput(ui, `${id}-${key}`, box, {
          label: `${p.label}, ${label}`,
          value: now,
          max,
          disabled: p.disabled,
          invalid: editing && !apply,
          change: (t) => {
            const valid = read(t);
            if (valid) valid();
            draft = { field: key, text: t };
            ui.invalidate();
          },
          submit: () => {
            read(now, true)?.();
            draft = undefined;
            done();
          },
        });
      };
      entry(
        "hex",
        "hex",
        text.toUpperCase(),
        { x: r.x + 50, y, w: r.w - 50, h: chip.h },
        9,
        (t, entered) => {
          const next = parseHex(t);
          // Short forms wait for Enter, so #abc does not jump while typing #abcdef.
          if (!next || (!entered && t.replace("#", "").length < 6)) return;
          return () => {
            hsv = rgbToHsv(next.rgb);
            emit(hsv, p.alpha ? next.alpha : 1);
          };
        },
      );
      y += chip.h + 6;
      const fields = p.alpha ? 4 : 3;
      const w = (r.w - (fields - 1) * 6) / fields;
      const number = (
        i: number,
        name: string,
        value: number,
        max: number,
        set: (v: number) => void,
      ) => {
        const x = r.x + i * (w + 6);
        line(
          ui,
          name,
          { x, y, w, h: 16 },
          { size: 12, align: "center", color: colors.textSecondary },
        );
        entry(
          name.toLowerCase(),
          name,
          String(value),
          { x, y: y + 17, w, h: targetHeight(ui, 30) },
          3,
          (t) => {
            const n = Number(t);
            if (!/^\d+$/.test(t) || n > max) return;
            return () => set(n);
          },
        );
      };
      ["Red", "Green", "Blue"].forEach((name, i) =>
        number(i, name, rgb[i], 255, (v) => {
          const next = [...rgb] as [number, number, number];
          next[i] = v;
          const to = rgbToHsv(next);
          emit({ ...to, h: to.s ? to.h : hsv.h });
        }),
      );
      if (p.alpha)
        number(3, "Opacity", Math.round(alpha * 100), 100, (v) =>
          emit(hsv, v / 100),
        );
      y += targetHeight(ui, 30) + 26;
      const set = (color: string | null) => {
        if (!color) return;
        shown = "";
        sync(color);
        p.change(color);
        p.commit?.(color);
      };
      const shelf = (
        key: string,
        title: string,
        swatches: readonly Swatch[],
      ) => {
        line(
          ui,
          title,
          { x: r.x, y, w: r.w, h: 16 },
          { size: 13, color: colors.textSecondary },
        );
        y +=
          20 +
          drawSwatchPicker(
            ui,
            `${id}-${key}`,
            { x: r.x, y: y + 20, w: r.w, h: 0 },
            {
              label: title,
              swatches,
              size: 26,
              value: text,
              change: set,
              disabled: p.disabled,
            },
          ) +
          8;
      };
      if (p.swatches?.length) shelf("swatch", "Palette", p.swatches);
      if (p.recent?.length)
        shelf(
          "recent",
          "Recent",
          p.recent.map((color) => ({ color, label: color.toUpperCase() })),
        );
      return y - r.y;
    },
  };
}
function arrow(e: CanvasKey): readonly [number, number] | undefined {
  return (
    {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    } as const
  )[e.key as "ArrowLeft"];
}

/** A closed field with the colour and its value. The picker opens beside it. */
export function createColorField(ui: CanvasUI, id: string) {
  const pop = createPopover(ui, id);
  const picker = createColorPicker(ui, id + "-picker");
  return {
    isOpen: pop.isOpen,
    draw(r: Rect, p: ColorPickerProps & FieldState) {
      const open = pop.isOpen() && !p.disabled;
      const name = p.swatches?.find((s) => same(s.color, p.value))?.label;
      drawPickerField(ui, id, r, {
        ...p,
        open,
        show: pop.show,
        text: name ?? p.value.toUpperCase(),
        detail: name && r.w > 210 ? p.value.toUpperCase() : undefined,
        icon: (_ui, box) => {
          const c = ui.ctx;
          c.save();
          chamfer(c, box, 4);
          c.clip();
          colorFill(ui, box, p.value);
          c.restore();
          chamfer(c, inset(box, 0.5), 4);
          c.strokeStyle = colors.textSecondary;
          c.lineWidth = 1;
          c.stroke();
        },
      });
      if (!open) return;
      const w = Math.min(ui.width - 16, Math.max(272, Math.min(r.w, 320)));
      // A short screen has no room for every shelf. The picker itself always stays.
      const fits = (q: ColorPickerProps) =>
        picker.height(q, w - 24) + 20 <= ui.height - 16;
      const shown = fits(p)
        ? p
        : fits({ ...p, recent: undefined })
          ? { ...p, recent: undefined }
          : { ...p, recent: undefined, swatches: undefined };
      pop.draw(
        r,
        { w, h: picker.height(shown, w - 24) + 20, rigid: true },
        {
          initialFocus: id + "-picker-area",
          draw: (box) => {
            picker.draw(inset(box, 12), shown);
          },
        },
      );
    },
  };
}

/** A hue and an amount around a neutral centre, for tints and light colour. */
export function drawColorWheel(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly label: string;
    /** Hue in degrees clockwise from the top, amount 0 to 1. */
    readonly value: { readonly hue: number; readonly amount: number };
    readonly change: (value: { hue: number; amount: number }) => void;
    readonly commit?: () => void;
    readonly disabled?: boolean;
  },
) {
  const c = ui.ctx;
  const radius = Math.max(16, Math.min(r.w / 2 - 2, (r.h - 22) / 2 - 2));
  const x = r.x + r.w / 2,
    y = r.y + radius + 2;
  c.save();
  c.globalAlpha = p.disabled ? 0.35 : 1;
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.clip();
  const hues = c.createConicGradient(-Math.PI / 2, x, y);
  for (const s of hueStops) hues.addColorStop(s.at, s.color);
  c.fillStyle = hues;
  c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  const centre = c.createRadialGradient(x, y, 0, x, y, radius);
  centre.addColorStop(0, "#ffffff");
  centre.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = centre;
  c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  c.restore();
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.lineWidth = 1;
  c.strokeStyle = ui.hover === id ? colors.primary : colors.border;
  c.stroke();
  const a = (p.value.hue * Math.PI) / 180;
  const far = clampTo(p.value.amount, 0, 1) * (radius - 8);
  let px = x + Math.sin(a) * far,
    py = y - Math.cos(a) * far;
  c.beginPath();
  c.arc(px, py, 7, 0, Math.PI * 2);
  c.fillStyle = formatHex(
    hsvToRgb({ h: p.value.hue, s: p.value.amount, v: 1 }),
  );
  c.fill();
  c.lineWidth = 3;
  c.strokeStyle = colors.background;
  c.stroke();
  c.lineWidth = 1.5;
  c.strokeStyle = colors.text;
  c.stroke();
  const text = p.value.amount
    ? `${Math.round(p.value.hue)}°  ${Math.round(p.value.amount * 100)}%`
    : "Neutral";
  line(
    ui,
    p.label,
    { x: r.x, y: y + radius + 3, w: r.w * 0.45, h: 18 },
    { size: 14, color: colors.textSecondary },
  );
  line(
    ui,
    text,
    { x: r.x + r.w * 0.45, y: y + radius + 3, w: r.w * 0.55, h: 18 },
    { size: 14, align: "right" },
  );
  const box = { x: x - radius, y: y - radius, w: radius * 2, h: radius * 2 };
  focusRing(ui, id, box, -2);
  const pickAt = () => {
    const d = Math.hypot(px - x, py - y);
    p.change({
      hue:
        d < 1
          ? p.value.hue
          : Math.round(
              wrapDegrees((Math.atan2(px - x, y - py) * 180) / Math.PI),
            ) % 360,
      amount: Math.round(clampTo(d / (radius - 8), 0, 1) * 100) / 100,
    });
  };
  dragControl(ui, id, box, {
    disabled: p.disabled,
    a11y: { role: "slider", label: p.label, valueText: text },
    hint: "Left and Right turn the hue. Up and Down change the amount",
    start: (sx, sy, repeated) => {
      px = repeated ? x : sx;
      py = repeated ? y : sy;
      pickAt();
    },
    move: (dx, dy) => {
      px += dx;
      py += dy;
      pickAt();
    },
    end: p.commit,
    key: (e) => {
      const d = arrow(e);
      if (!d && e.key !== "Home") return false;
      const many = e.shiftKey ? 1 : 5;
      p.change(
        d
          ? {
              hue: Math.round(wrapDegrees(p.value.hue + d[0] * many)),
              amount:
                Math.round(
                  clampTo(p.value.amount + (d[1] * many) / 100, 0, 1) * 100,
                ) / 100,
            }
          : { hue: p.value.hue, amount: 0 },
      );
      p.commit?.();
      return true;
    },
  });
}

export interface GradientPickerProps {
  readonly label: string;
  readonly value: Gradient;
  readonly change: (value: Gradient) => void;
  readonly swatches?: readonly Swatch[];
  readonly maxStops?: number;
  readonly disabled?: boolean;
}
/** Colours along a rail, for engine plumes, map ramps and hull fades. Returns the
 * height used. */
export function createGradientPicker(ui: CanvasUI, id: string) {
  let active = 0;
  const field = createColorField(ui, id + "-color");
  return {
    active: () => active,
    draw(r: Rect, p: GradientPickerProps) {
      const { stops } = p.value;
      const max = p.maxStops ?? 8;
      active = Math.min(active, stops.length - 1);
      const c = ui.ctx;
      const setStops = (next: { stops: Gradient["stops"]; index: number }) => {
        active = next.index;
        p.change({ ...p.value, stops: next.stops });
      };
      const preview = { x: r.x, y: r.y, w: r.w, h: 56 };
      c.save();
      chamfer(c, preview, 6);
      c.clip();
      c.fillStyle = paintGradient(c, preview, p.value);
      c.fillRect(preview.x, preview.y, preview.w, preview.h);
      c.restore();
      chamfer(c, inset(preview, 0.5), 6);
      c.lineWidth = 1;
      c.strokeStyle = colors.border;
      c.stroke();
      const rail = { x: r.x + 9, y: r.y + 70, w: r.w - 18, h: 14 };
      c.fillStyle = paintGradient(c, rail, {
        kind: "linear",
        angle: 90,
        stops,
      });
      c.fillRect(rail.x, rail.y, rail.w, rail.h);
      c.strokeStyle = colors.border;
      c.strokeRect(rail.x + 0.5, rail.y + 0.5, rail.w - 1, rail.h - 1);
      const railBox = { ...rail, y: rail.y - 6, h: 40 };
      control(ui, id + "-rail", railBox, {
        disabled: p.disabled || stops.length >= max,
        skipTab: true,
        action: () =>
          setStops(
            addGradientStop(
              stops,
              ((ui.pointerPosition().x - rail.x) / rail.w) * 100,
            ),
          ),
        a11y: { role: "button", label: "Add a colour here" },
      });
      const remove = (index: number) => {
        if (stops.length <= 2) return;
        setStops({
          stops: stops.filter((_, i) => i !== index),
          index: Math.max(0, index - 1),
        });
      };
      stops.forEach((s, i) => {
        const stopId = `${id}-stop-${i}`;
        const x = rail.x + (s.position / 100) * rail.w;
        const on = i === active;
        const y = rail.y + rail.h + 2;
        c.beginPath();
        c.moveTo(x, y - 3);
        c.lineTo(x + 8, y + 5);
        c.lineTo(x + 8, y + 18);
        c.lineTo(x - 8, y + 18);
        c.lineTo(x - 8, y + 5);
        c.closePath();
        c.fillStyle = s.color;
        c.fill();
        c.lineWidth = on ? 2 : 1;
        c.strokeStyle = on ? colors.primary : colors.textSecondary;
        c.stroke();
        const box = { x: x - 10, y: rail.y - 4, w: 20, h: 42 };
        focusRing(ui, stopId, box, -1);
        // The drag follows this stop as it passes its neighbours.
        let at = s.position,
          index = i,
          list = stops;
        const move = (to: number) => {
          const next = moveGradientStop(list, index, to);
          if (next.stops[next.index].position === list[index].position) return;
          index = next.index;
          list = next.stops;
          setStops(next);
        };
        dragControl(ui, stopId, box, {
          disabled: p.disabled,
          a11y: {
            role: "slider",
            label: `Colour ${i + 1}, ${s.color}`,
            valueText: `${s.position}%`,
          },
          hint: "Left and Right move the colour. Delete removes it",
          start: () => {
            active = i;
          },
          move: (dx) => {
            at += (dx / rail.w) * 100;
            move(at);
          },
          end: () => {
            ui.focus = `${id}-stop-${index}`;
          },
          key: (e) => {
            if (e.key === "Delete" || e.key === "Backspace") {
              remove(i);
              ui.focus = `${id}-stop-${active}`;
              return true;
            }
            const to =
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? 100
                  : e.key === "ArrowLeft"
                    ? s.position - (e.shiftKey ? 1 : 5)
                    : e.key === "ArrowRight"
                      ? s.position + (e.shiftKey ? 1 : 5)
                      : undefined;
            if (to === undefined) return false;
            move(to);
            active = index;
            ui.focus = `${id}-stop-${index}`;
            return true;
          },
        });
      });
      let y = rail.y + 46;
      const h = targetHeight(ui, 34);
      field.draw(
        { x: r.x, y, w: r.w - 166, h },
        {
          label: `Colour ${active + 1}`,
          value: stops[active].color,
          swatches: p.swatches,
          disabled: p.disabled,
          change: (color) =>
            p.change({
              ...p.value,
              stops: stops.map((s, i) => (i === active ? { ...s, color } : s)),
            }),
        },
      );
      ui.button(
        id + "-add",
        "Add",
        { x: r.x + r.w - 158, y, w: 72, h },
        () => setStops(addGradientStop(stops)),
        { variant: "secondary", disabled: p.disabled || stops.length >= max },
      );
      ui.button(
        id + "-remove",
        "Remove",
        { x: r.x + r.w - 80, y, w: 80, h },
        () => remove(active),
        { variant: "ghost", disabled: p.disabled || stops.length <= 2 },
      );
      y += h + 12;
      drawSegmented(
        ui,
        id + "-kind",
        { x: r.x, y: y + 16, w: Math.max(120, r.w - 118), h: 36 },
        {
          label: "Shape",
          disabled: p.disabled,
          value: p.value.kind,
          options: [
            { value: "linear", label: "Linear" },
            { value: "radial", label: "Radial" },
          ],
          change: (kind) => p.change({ ...p.value, kind }),
        },
      );
      drawAngleDial(
        ui,
        id + "-angle",
        { x: r.x + r.w - 96, y, w: 96, h: 90 },
        {
          label: "Angle",
          value: p.value.angle,
          step: 5,
          disabled: p.disabled || p.value.kind === "radial",
          change: (angle) => p.change({ ...p.value, angle }),
        },
      );
      return y + 90 - r.y;
    },
  };
}
