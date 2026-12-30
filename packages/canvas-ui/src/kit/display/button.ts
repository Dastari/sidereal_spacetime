import { uiTheme, type ControlVariant } from "@sidereal/ui/theme";
import type { CanvasControlState } from "../../component-state";
import {
  createGlassFocusRing,
  type GlassA11yMeta,
  type GlassFocusItem,
} from "../../glass-focus";
import type { GlassMediaSource } from "../../glass-media";
import { drawGlassMedia } from "../../glass-media";
import { shapeRoom } from "../../later-builds";
import { contains, type Rect } from "../../layout";
import { palette, type CanvasUI, type GridNavigation } from "../../toolkit";
import { drawIcon, type KitIcon } from "./icon";
import {
  drawInputHint,
  hintLabel,
  hintWidth,
  type InputHint,
} from "./input-hint";
import { controlHeight, type ControlSize } from "./layout";
import {
  alpha,
  chamfer,
  clampLines,
  drawText,
  drawTextTip,
  textWidth,
} from "./text";

const { colors } = uiTheme;

export interface KitButtonOptions extends Pick<
  CanvasControlState,
  | "selected"
  | "disabled"
  | "pending"
  | "variant"
  | "focused"
  /** What it is for, and how it is built in place of what the theme says. */
  | "part"
  | "build"
  | "shape"
  | "over"
> {
  readonly icon?: KitIcon;
  readonly trailingIcon?: KitIcon;
  /** Shows the key or controller button that also triggers it. */
  readonly hint?: InputHint;
  /** Capitals with open spacing, for the main actions of a screen. */
  readonly uppercase?: boolean;
  /** `spread` puts the icon in its own column and centres the label beside it. */
  /** Centre a balanced label on the whole control while keeping its key at the edge. */
  readonly align?: "center" | "start" | "spread" | "balanced";
  readonly size?: ControlSize;
  /** No box in any theme, for a sign or a quiet word straight on the picture. */
  readonly bare?: boolean;
  /** Label size, when a row of buttons must match. */
  readonly fontSize?: number;
  /** Full accessible name when the label is short. */
  readonly description?: string;
  /** Why it is disabled, shown on hover and part of its spoken name. */
  readonly reason?: string;
  readonly confirmation?: Parameters<CanvasUI["button"]>[4] extends infer O
    ? O extends { confirmation?: infer C }
      ? C
      : never
    : never;
  readonly a11y?: Partial<GlassA11yMeta>;
  readonly grid?: GridNavigation;
}

/** Label height for a button of this height. */
export const labelSize = (h: number) =>
  h >= 50 ? 20 : h >= 40 ? 17 : h < 32 ? 14 : 16;

/** One tip at a time: focus wins while a key or controller moves it. A tap
 * leaves nothing hovering, so its tip would stay and cover the next control. */
const showsTip = (ui: CanvasUI, id: string) =>
  ui.inputModality === "pointer"
    ? ui.pointerType !== "touch" && ui.hover === id
    : ui.focus === id;

/** Width that fits the label, icons and hint without truncating. */
export function buttonWidth(
  ui: CanvasUI,
  label: string,
  options: KitButtonOptions = {},
) {
  const h = controlHeight(ui, options.size);
  const size = labelSize(h);
  const mark = size + 2;
  const text = options.uppercase ? label.toUpperCase() : label;
  return Math.ceil(
    (label
      ? textWidth(ui, text, size, "label", options.uppercase ? 1 : 0)
      : 0) +
      (options.icon || options.pending ? mark + (label ? 8 : 0) : 0) +
      (options.trailingIcon ? mark + 8 : 0) +
      (options.hint ? hintWidth(ui, options.hint, mark + 4) + 10 : 0) +
      (label ? Math.max(24, h * 0.7) : h - mark),
  );
}

/** Text button with optional icons, key hint, pending state and reason. */
export function drawButton(
  ui: CanvasUI,
  id: string,
  label: string,
  r: Rect,
  action: () => void,
  options: KitButtonOptions = {},
) {
  let size = options.fontSize ?? labelSize(r.h);
  const mark = Math.min(size + 2, r.h - 6);
  const text = options.uppercase ? label.toUpperCase() : label;
  const spacing = options.uppercase ? 1 : 0;
  ui.button(id, label, r, action, {
    variant: options.variant ?? "secondary",
    selected: options.selected,
    disabled: options.disabled,
    pending: options.pending,
    focused: options.focused,
    part: options.part,
    build: options.build,
    shape: options.shape,
    bare: options.bare,
    over: options.over,
    description: options.description,
    confirmation: options.confirmation,
    grid: options.grid,
    a11y: {
      role: "button",
      ...options.a11y,
      description: options.a11y?.description ?? options.reason,
    },
    content: ({ style, offset }) => {
      const whole = r.w;
      r = shapeRoom(r, style.shape);
      const y = r.y + offset;
      const pad =
        ui.phone && r.w < 110 && !options.icon
          ? Math.max(4, r.w * 0.08)
          : Math.max(8, Math.min(14, r.h * 0.3));
      const middle = (h: number) => y + (r.h - h) / 2;
      const lead = !!(options.icon || options.pending);
      const drawLead = (x: number, s: number, weight?: number) => {
        const box = { x, y: middle(s), w: s, h: s };
        if (options.pending) ui.spinner(box, style.rim);
        else
          drawIcon(ui, box, options.icon!, {
            weight,
            color:
              options.variant === "ghost" && !options.disabled
                ? style.rim === palette.blue
                  ? palette.blue
                  : style.text
                : style.text,
          });
      };
      // A slanted end is air enough.
      let right = r.x + r.w - (r.w < whole ? 4 : pad);
      if (options.hint && r.w > 90) {
        const s = Math.min(mark + 4, r.h - 8);
        right -= hintWidth(ui, options.hint, s);
        drawInputHint(ui, right, middle(s), options.hint, {
          size: s,
          disabled: options.disabled,
        });
        right -= 10;
      }
      if (options.trailingIcon) {
        right -= mark;
        drawIcon(
          ui,
          { x: right, y: middle(mark), w: mark, h: mark },
          options.trailingIcon,
          { color: style.text },
        );
        right -= 8;
      }
      let left = r.x + pad;
      const align =
        options.align ??
        (options.hint || options.trailingIcon ? "start" : "center");
      if (!label) {
        if (lead) drawLead(left + (right - left - mark) / 2, mark);
        return;
      }
      if (align === "spread" && lead && r.w >= 150) {
        const s = Math.min(26, r.h * 0.46);
        // The icon keeps its column while the label fits. A tight button moves
        // it to the edge, then closes the tracking and reduces the size.
        let at = r.x + r.w * 0.2 - s / 2,
          fit = size,
          track = spacing;
        const over = () =>
          textWidth(ui, text, fit, "label", track) > right - at - s - 8;
        if (over()) at = left;
        if (over()) track = Math.min(track, 0.3);
        while (fit > 13 && over()) fit--;
        drawLead(at, s, 1.5);
        left = at + s + 8;
        drawText(ui, text, (left + right) / 2, middle(fit), {
          size: fit,
          color: style.text,
          tracking: track,
          width: right - left,
          align: "center",
        });
        return;
      }
      const reserve = lead ? mark + 8 : 0;
      const room = Math.max(0, right - left - reserve);
      // Rather a little smaller than cut.
      while (size > 13 && textWidth(ui, text, size, "label", spacing) > room)
        size--;
      const width = Math.min(room, textWidth(ui, text, size, "label", spacing));
      let x =
        align === "start" ? left : left + (right - left - reserve - width) / 2;
      if (align === "balanced" && !lead)
        x = Math.max(left, Math.min(right - width, r.x + (r.w - width) / 2));
      if (lead) {
        drawLead(room < 14 ? left + (right - left - mark) / 2 : x, mark);
        if (room < 14) return;
        x += reserve;
      }
      drawText(ui, text, x, middle(size), {
        size,
        color: style.text,
        tracking: spacing,
        width: width + 1,
      });
    },
  });
  if (options.hint) ui.hits.at(-1)!.label += `, ${hintLabel(options.hint)} key`;
  if (options.disabled && options.reason) {
    ui.hits.at(-1)!.label += `, unavailable. ${options.reason}`;
    if (ui.hover === id) drawTextTip(ui, id + "-reason", r, options.reason);
  }
}

/** Square button with only an icon. The label names it and shows on hover. */
export function drawIconButton(
  ui: CanvasUI,
  id: string,
  icon: KitIcon,
  label: string,
  r: Rect,
  action: () => void,
  options: Omit<KitButtonOptions, "icon" | "align"> & {
    /** Hide the hover label when the text is already beside it. */
    readonly quiet?: boolean;
    /** Small count or state mark in the corner. */
    readonly badge?: number | boolean;
  } = {},
) {
  drawButton(ui, id, "", r, action, {
    variant: "ghost",
    ...options,
    icon,
    description: label,
    a11y: { label, ...options.a11y },
  });
  if (options.badge) {
    const c = ui.ctx;
    const text =
      typeof options.badge === "number"
        ? options.badge > 99
          ? "99+"
          : String(options.badge)
        : "";
    const w = text ? Math.max(16, textWidth(ui, text, 11) + 8) : 9;
    const h = text ? 16 : 9;
    const box = { x: r.x + r.w - w * 0.7, y: r.y - h * 0.3, w, h };
    c.save();
    c.fillStyle = colors.signalRed;
    c.beginPath();
    c.roundRect(box.x, box.y, box.w, box.h, h / 2);
    c.fill();
    if (text)
      drawText(ui, text, box.x + w / 2, box.y + 3, {
        size: 11,
        align: "center",
      });
    c.restore();
  }
  if (!options.quiet && !options.reason && showsTip(ui, id))
    drawTextTip(ui, id + "-tip", r, label);
}

/** Stays pressed. The icon can change with the value, so colour is not the only cue. */
export function drawToggleButton(
  ui: CanvasUI,
  id: string,
  label: string,
  value: boolean,
  r: Rect,
  change: (value: boolean) => void,
  options: KitButtonOptions & {
    readonly iconOn?: KitIcon;
    readonly iconOnly?: boolean;
  } = {},
) {
  const icon = value ? (options.iconOn ?? options.icon) : options.icon;
  const shared = {
    ...options,
    selected: value,
    a11y: { role: "toggle" as const, checked: value, ...options.a11y },
  };
  if (options.iconOnly)
    drawIconButton(
      ui,
      id,
      icon ?? "check",
      label,
      r,
      () => change(!value),
      shared,
    );
  else drawButton(ui, id, label, r, () => change(!value), { ...shared, icon });
  ui.hits.at(-1)!.label += value ? ", on" : ", off";
}

export interface ButtonGroupItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: KitIcon;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  readonly action: () => void;
}
/** Related actions as one tab stop; arrow keys move between them. */
export function drawButtonGroup(
  ui: CanvasUI,
  id: string,
  r: Rect,
  items: readonly ButtonGroupItem[],
  options: {
    readonly iconOnly?: boolean;
    readonly variant?: ControlVariant;
    readonly vertical?: boolean;
  } = {},
) {
  if (!items.length) return;
  const n = items.length;
  const gap = 3;
  const step = ((options.vertical ? r.h : r.w) - gap * (n - 1)) / n + gap;
  const cells: GlassFocusItem[] = items.map((item, i) => ({
    id: `${id}-${item.id}`,
    label: item.label,
    disabled: item.disabled,
    rect: options.vertical
      ? { x: r.x, y: r.y + i * step, w: r.w, h: step - gap }
      : { x: r.x + i * step, y: r.y, w: step - gap, h: r.h },
  }));
  const grid = createGlassFocusRing(
    ui,
    () => cells,
    () => ui.invalidate(),
    { orientation: options.vertical ? "vertical" : "horizontal" },
  );
  items.forEach((item, i) => {
    const shared = {
      variant: options.variant ?? ("secondary" as const),
      selected: item.selected,
      disabled: item.disabled,
      grid,
      a11y: { position: { index: i, total: n } },
    };
    if (options.iconOnly && item.icon)
      drawIconButton(
        ui,
        cells[i].id,
        item.icon,
        item.label,
        cells[i].rect,
        item.action,
        shared,
      );
    else
      drawButton(ui, cells[i].id, item.label, cells[i].rect, item.action, {
        ...shared,
        icon: item.icon,
      });
  });
}

export interface SplitAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: KitIcon;
  readonly disabled?: boolean;
  readonly variant?: ControlVariant;
  readonly action: () => void;
}
/** A main action beside a menu of related ones. */
export function createSplitButton(ui: CanvasUI) {
  let open = false;
  const set = (value: boolean) => {
    open = value;
    ui.invalidate();
  };
  return {
    isOpen: () => open,
    draw(
      id: string,
      label: string,
      r: Rect,
      action: () => void,
      items: readonly SplitAction[],
      options: KitButtonOptions = {},
    ) {
      const side = Math.min(44, Math.max(30, r.h));
      drawButton(ui, id, label, { ...r, w: r.w - side - 3 }, action, options);
      const more = { x: r.x + r.w - side, y: r.y, w: side, h: r.h };
      drawButton(ui, id + "-more", "", more, () => set(!open), {
        variant: options.variant,
        disabled: options.disabled || !items.length,
        selected: open,
        icon: open ? "chevron-up" : "chevron-down",
        description: `More options for ${label}`,
        a11y: { label: `More options for ${label}`, expanded: open },
      });
      if (!open) return;
      const h = ui.pointerType === "touch" ? 44 : 34;
      const w = Math.min(
        ui.width - 16,
        Math.max(
          r.w,
          ...items.map((item) => buttonWidth(ui, item.label, item) + 14),
        ),
      );
      const height = items.length * (h + 2) + 10;
      const below = r.y + r.h + 4;
      const rect = {
        x: Math.max(8, Math.min(r.x, ui.width - w - 8)),
        y: below + height <= ui.height ? below : Math.max(8, r.y - height - 4),
        w,
        h: height,
      };
      const cells = items.map((item, i) => ({
        id: `${id}-${item.id}`,
        disabled: item.disabled,
        rect: {
          x: rect.x + 5,
          y: rect.y + 6 + i * (h + 2),
          w: rect.w - 10,
          h,
        },
      }));
      ui.overlay({
        id: id + "-menu",
        rect,
        dismiss: () => set(false),
        initialFocus: cells.find((cell) => !cell.disabled)?.id,
        draw: () => {
          ui.panel(rect, true);
          const grid = createGlassFocusRing(
            ui,
            () => cells,
            () => ui.invalidate(),
            { orientation: "vertical" },
          );
          items.forEach((item, i) =>
            drawButton(
              ui,
              cells[i].id,
              item.label,
              cells[i].rect,
              () => {
                set(false);
                item.action();
              },
              {
                variant: item.variant ?? "ghost",
                icon: item.icon,
                disabled: item.disabled,
                align: "start",
                grid,
                a11y: {
                  role: "option",
                  position: { index: i, total: items.length },
                },
              },
            ),
          );
        },
      });
    },
  };
}

/** Inline text link. The underline marks it without relying on colour.
 * Returns the width used. */
export function drawLink(
  ui: CanvasUI,
  id: string,
  label: string,
  x: number,
  y: number,
  action: () => void,
  options: {
    readonly size?: number;
    readonly width?: number;
    readonly icon?: KitIcon;
    readonly disabled?: boolean;
  } = {},
) {
  const size = options.size ?? 15;
  const c = ui.ctx;
  const active = !options.disabled && (ui.hover === id || ui.focus === id);
  const color = options.disabled
    ? colors.textMuted
    : active
      ? palette.text
      : palette.blue;
  const mark = options.icon ? size + 5 : 0;
  const w = drawText(ui, label, x, y, {
    size,
    color,
    width: options.width === undefined ? undefined : options.width - mark,
  });
  c.save();
  c.fillStyle = alpha(color, active ? 1 : 0.45);
  c.fillRect(x, y + size + 1, w, 1);
  c.restore();
  if (options.icon)
    drawIcon(ui, { x: x + w + 5, y, w: size, h: size }, options.icon, {
      color,
    });
  const rect = { x: x - 4, y: y - 5, w: w + mark + 8, h: size + 12 };
  if (ui.focus === id && ui.inputModality !== "pointer") {
    c.save();
    chamfer(ui, rect, 4);
    c.strokeStyle = palette.text;
    c.lineWidth = 1.5;
    c.stroke();
    c.restore();
  }
  ui.hits.push({
    id,
    rect,
    label: label + ", link",
    disabled: options.disabled,
    action,
  });
  return w + mark;
}

/** The one floating action of a screen. Shows its label when there is room. */
export function drawFloatingAction(
  ui: CanvasUI,
  id: string,
  anchor: { readonly right: number; readonly bottom: number },
  icon: KitIcon,
  label: string,
  action: () => void,
  options: {
    readonly extended?: boolean;
    readonly pending?: boolean;
    readonly disabled?: boolean;
  } = {},
): Rect {
  const h = 52;
  const w = options.extended ? textWidth(ui, label, 17) + 72 : h;
  const r = { x: anchor.right - w, y: anchor.bottom - h, w, h };
  const c = ui.ctx;
  c.save();
  c.shadowColor = alpha(uiTheme.surface.scrim, 0.9);
  c.shadowBlur = 14;
  c.shadowOffsetY = 4;
  chamfer(ui, r, 10);
  c.fillStyle = uiTheme.surface.panel;
  c.fill();
  c.restore();
  const shared = {
    variant: "primary" as const,
    pending: options.pending,
    disabled: options.disabled,
  };
  if (options.extended)
    drawButton(ui, id, label, r, action, { ...shared, icon });
  else drawIconButton(ui, id, icon, label, r, action, shared);
  return r;
}

/** Confirm by holding. A controller has no key release event here, so it
 * confirms with a second press instead. */
export function createHoldButton(ui: CanvasUI) {
  let started = 0,
    by: "pointer" | "key" | undefined,
    done = false,
    armedUntil = 0;
  const stop = () => {
    if (by === "key") globalThis.window?.removeEventListener("keyup", stop);
    by = undefined;
    started = 0;
    ui.invalidate();
  };
  const start = (source: "pointer" | "key") => {
    if (by) return;
    by = source;
    started = performance.now();
    done = false;
    if (source === "key") window.addEventListener("keyup", stop);
    ui.invalidate();
  };
  return {
    holding: () => !!by,
    draw(
      id: string,
      label: string,
      r: Rect,
      confirm: () => void,
      options: KitButtonOptions & {
        /** Milliseconds to hold. */
        readonly duration?: number;
      } = {},
    ) {
      const duration = options.duration ?? 900;
      const now = performance.now();
      const blocked = !!options.disabled || !!options.pending;
      if (by && (blocked || (by === "key" && ui.focus !== id))) stop();
      if (
        by === "pointer" &&
        !contains(r, ui.pointerPosition().x, ui.pointerPosition().y)
      )
        stop();
      const progress = by ? Math.min(1, (now - started) / duration) : 0;
      const armed = now < armedUntil && ui.focus === id;
      const variant = options.variant ?? "danger";
      drawButton(
        ui,
        id,
        armed ? "Press again to confirm" : label,
        r,
        () => {},
        {
          ...options,
          variant,
          selected: armed,
          description: `${label}. Hold to confirm`,
        },
      );
      const hit = ui.hits.at(-1)!;
      if (!blocked) {
        hit.action = undefined;
        hit.press = () => start("pointer");
        hit.cancel = stop;
        hit.key = (event) => {
          if (event.key !== "Enter" && event.key !== " ") return false;
          if (ui.inputModality === "gamepad") {
            if (performance.now() < armedUntil) {
              armedUntil = 0;
              confirm();
            } else {
              armedUntil = performance.now() + 3000;
              ui.wake(3010);
            }
          } else if (!event.repeat) start("key");
          return true;
        };
      }
      if (!by) return;
      const c = ui.ctx;
      const tone = variant === "ghost" ? palette.blue : colors[variant];
      c.save();
      chamfer(ui, r, 8, 2);
      c.clip();
      c.fillStyle = alpha(tone, 0.34);
      c.fillRect(r.x, r.y, r.w * progress, r.h);
      c.fillStyle = tone;
      c.fillRect(r.x, r.y + r.h - 5, r.w * progress, 3);
      c.restore();
      if (progress >= 1 && !done) {
        done = true;
        stop();
        confirm();
      } else ui.invalidate();
    },
  };
}

export interface CooldownOptions {
  readonly icon: KitIcon;
  readonly label: string;
  readonly hint?: InputHint;
  /** Seconds left, and the full length of the wait. */
  readonly remaining?: number;
  readonly duration?: number;
  readonly charges?: number;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly variant?: ControlVariant;
}
/** The clockwise sweep and seconds of a wait, over any square control or item slot. */
export function drawCooldownSweep(
  ui: CanvasUI,
  r: Rect,
  remaining: number,
  duration: number,
) {
  if (!(remaining > 0) || !(duration > 0)) return;
  const shown =
    remaining >= 10 ? String(Math.ceil(remaining)) : remaining.toFixed(1);
  const c = ui.ctx;
  const left = Math.min(1, remaining / duration);
  const wedge = (from: number, to: number, inset: number, fill: string) => {
    c.save();
    chamfer(ui, r, 8, inset);
    c.clip();
    c.beginPath();
    c.moveTo(r.x + r.w / 2, r.y + r.h / 2);
    c.arc(r.x + r.w / 2, r.y + r.h / 2, r.w, from, to);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    c.restore();
  };
  const hand = -Math.PI / 2 + (1 - left) * Math.PI * 2;
  wedge(hand, Math.PI * 1.5, 2, alpha(uiTheme.surface.scrim, 0.62));
  wedge(-Math.PI / 2, hand, 0.5, alpha(palette.blue, 0.2));
  drawText(ui, shown, r.x + r.w / 2, r.y + r.h / 2 - 9, {
    size: 18,
    align: "center",
  });
}

/** Square ability with a clockwise sweep and the seconds left. */
export function drawCooldownButton(
  ui: CanvasUI,
  id: string,
  r: Rect,
  action: () => void,
  options: CooldownOptions,
) {
  const remaining = Math.max(0, options.remaining ?? 0);
  const waiting = remaining > 0;
  const empty = options.charges === 0;
  // Tenths of a second show below ten, so repaint at that rate.
  if (waiting) ui.wake(100);
  const shown =
    remaining >= 10 ? String(Math.ceil(remaining)) : remaining.toFixed(1);
  ui.button(id, options.label, r, action, {
    variant: options.variant ?? "secondary",
    selected: options.active,
    disabled: options.disabled || waiting || empty,
    a11y: {
      role: "button",
      label: options.label,
      valueText: waiting
        ? `ready in ${shown} seconds`
        : empty
          ? "no charges"
          : options.active
            ? "active"
            : "ready",
      disabled: options.disabled,
    },
    content: ({ style, offset }) => {
      const s = Math.min(30, r.w * 0.5);
      drawIcon(
        ui,
        {
          x: r.x + (r.w - s) / 2,
          y: r.y + (r.h - s) / 2 + offset,
          w: s,
          h: s,
        },
        options.icon,
        {
          color:
            waiting || empty || options.disabled
              ? alpha(colors.textMuted, waiting ? 0.3 : 0.6)
              : options.active
                ? palette.text
                : palette.blue,
          glow: options.active,
        },
      );
      if (waiting && options.duration)
        drawCooldownSweep(ui, r, remaining, options.duration);
      if (options.hint) {
        const size = Math.min(18, r.w * 0.34);
        drawInputHint(ui, r.x + 4, r.y + 4, options.hint, {
          size,
          disabled: options.disabled || empty,
        });
      }
      if (options.charges !== undefined)
        drawText(ui, String(options.charges), r.x + r.w - 6, r.y + r.h - 18, {
          size: 14,
          align: "right",
          color: empty ? colors.danger : style.text,
        });
    },
  });
  ui.hits.at(-1)!.label = `${options.label}, ${
    waiting
      ? `ready in ${shown} seconds`
      : empty
        ? "no charges"
        : options.active
          ? "active"
          : "ready"
  }`;
}

export async function copyToClipboard(text: string) {
  if (!globalThis.navigator?.clipboard?.writeText)
    throw new Error("Clipboard is unavailable");
  await navigator.clipboard.writeText(text);
}
/** Copies a value and confirms in place, without changing size. */
export function createCopyButton(
  ui: CanvasUI,
  write: (text: string) => Promise<void> = copyToClipboard,
) {
  let state: "idle" | "copied" | "failed" = "idle",
    until = 0,
    request = 0;
  const finish = (next: "copied" | "failed", id: number) => {
    if (id !== request) return;
    state = next;
    until = performance.now() + 1600;
    ui.invalidate();
  };
  return {
    state: () => state,
    draw(
      id: string,
      value: string | (() => string),
      r: Rect,
      options: {
        readonly label?: string;
        readonly iconOnly?: boolean;
        readonly disabled?: boolean;
        readonly variant?: ControlVariant;
      } = {},
    ) {
      const left = until - performance.now();
      if (state !== "idle" && left <= 0) state = "idle";
      if (state !== "idle") ui.wake(left);
      const label = options.label ?? "Copy";
      const run = () => {
        const mine = ++request;
        write(typeof value === "function" ? value() : value).then(
          () => finish("copied", mine),
          () => finish("failed", mine),
        );
      };
      const result =
        state === "copied" ? "Copied" : state === "failed" ? "Not copied" : "";
      const shared = {
        variant:
          state === "copied"
            ? ("success" as const)
            : state === "failed"
              ? ("danger" as const)
              : (options.variant ?? ("ghost" as const)),
        disabled: options.disabled,
      };
      const icon =
        state === "copied" ? "check" : state === "failed" ? "close" : "copy";
      if (options.iconOnly)
        drawIconButton(ui, id, icon, result || label, r, run, shared);
      else drawButton(ui, id, result || label, r, run, { ...shared, icon });
    },
  };
}

/** Compact pressable summary: a caption, its value and where it leads. */
export function drawActionTile(
  ui: CanvasUI,
  id: string,
  r: Rect,
  options: {
    readonly label: string;
    readonly value?: string;
    readonly detail?: string;
    readonly icon?: KitIcon;
    readonly media?: GlassMediaSource;
    /** `tile` stacks a picture over a centred label. */
    readonly layout?: "row" | "tile";
    readonly selected?: boolean;
    readonly disabled?: boolean;
    readonly pending?: boolean;
    readonly variant?: ControlVariant;
    readonly action: () => void;
  },
) {
  const tile = options.layout === "tile";
  ui.button(id, options.label, r, options.action, {
    variant: options.variant ?? "secondary",
    selected: options.selected,
    disabled: options.disabled,
    pending: options.pending,
    description: [options.label, options.value, options.detail]
      .filter(Boolean)
      .join(", "),
    content: ({ style, offset }) => {
      const y = r.y + offset;
      const picture = (box: Rect) => {
        if (options.pending) ui.spinner(box, style.rim);
        else if (options.media)
          drawGlassMedia(ui, box, options.media, {
            disabled: options.disabled,
          });
        else if (options.icon)
          drawIcon(ui, box, options.icon, {
            color: options.disabled ? colors.textMuted : palette.blue,
          });
      };
      if (tile) {
        const lines = clampLines(
          ui,
          options.label,
          r.w - 12,
          2,
          13,
          "label",
        ).lines;
        const text = lines.length * 16;
        // Sized for two lines, so pictures match across a row of tiles.
        const s = Math.max(16, Math.min(r.w - 20, r.h - 50));
        const top = y + Math.max(5, (r.h - s - 40) / 2);
        picture({ x: r.x + (r.w - s) / 2, y: top, w: s, h: s });
        lines.forEach((line, i) =>
          drawText(
            ui,
            line,
            r.x + r.w / 2,
            top + s + 8 + i * 16 + (32 - text) / 2,
            {
              size: 13,
              align: "center",
              color: style.text,
            },
          ),
        );
        return;
      }
      const s = Math.min(28, r.h * 0.45);
      const hasMark = !!(options.icon || options.media || options.pending);
      let x = r.x + 14;
      if (hasMark) {
        picture({ x, y: y + (r.h - s) / 2, w: s, h: s });
        x += s + 12;
      }
      const room = r.x + r.w - 38 - x;
      const rows = [
        { text: options.label, size: 13, color: palette.muted },
        { text: options.value, size: 20, color: style.text },
        { text: options.detail, size: 12, color: palette.muted },
      ].filter((line) => line.text);
      const total = rows.reduce((sum, line) => sum + line.size + 4, -4);
      let top = y + (r.h - total) / 2;
      for (const line of rows) {
        drawText(ui, line.text!, x, top, {
          size: line.size,
          color: options.disabled ? colors.textMuted : line.color,
          width: room,
        });
        top += line.size + 4;
      }
      if (!options.disabled)
        drawIcon(
          ui,
          { x: r.x + r.w - 30, y: y + (r.h - 18) / 2, w: 18, h: 18 },
          "chevron-right",
          { color: palette.muted },
        );
    },
  });
}
