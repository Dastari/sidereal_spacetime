import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasKey, type CanvasUI } from "../../toolkit";
import { canvasFont } from "../../typography";
import {
  boxProps,
  chamfer,
  fieldControlHeight,
  drawBoxAction,
  drawField,
  drawTextBox,
  memoryOf,
  type BoxAction,
  type FieldProps,
} from "./field";
import { bindingKeys } from "./parse";

type Row = Pick<Rect, "x" | "y" | "w">;

/** One setting: its name and meaning on the left, its control on the right,
 * or below when the row is narrow. Returns the height used. */
export function drawSettingRow(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: {
    readonly label: string;
    readonly description?: string;
    /** Why the control cannot be used right now. Replaces the description. */
    readonly blocked?: string;
    /** Offers a way back when the value differs from the default. */
    readonly reset?: () => void;
    readonly controlWidth?: number;
    readonly fieldControlHeight?: number;
    readonly control: (r: Rect) => void;
  },
) {
  const { label, reset, blocked } = props;
  const note = blocked ?? props.description;
  const phone = !!ui.phone;
  const h = phone
    ? Math.max(48, props.fieldControlHeight ?? 0)
    : (props.fieldControlHeight ?? fieldControlHeight(ui));
  const wanted = props.controlWidth ?? 220;
  const beside = r.w >= wanted + 200;
  const slot = reset ? (phone ? 48 : ui.pointerType === "touch" ? 44 : 32) : 0;
  const resetSpace = phone ? 56 : 38;
  const textWidth = beside ? r.w - wanted - 20 - resetSpace : r.w - slot;
  const font = phone ? 14 : 13;
  const lines = note ? ui.wrap(note, textWidth, font, "body") : [];
  const words = 18 + lines.length * 17;
  const text = Math.max(phone ? slot : 0, words);
  const body = beside ? Math.max(h, text) : text + 8 + h;
  const top = r.y + 9;
  let y = beside ? top + (body - words) / 2 : top;
  ui.text(label, r.x, y, 15, blocked ? palette.muted : palette.text, textWidth);
  y += 20;
  for (const line of lines) {
    ui.text(
      line.trimEnd(),
      r.x,
      y,
      font,
      blocked ? palette.gold : uiTheme.colors.textMuted,
      textWidth,
      false,
      "body",
    );
    y += 17;
  }
  const control: Rect = beside
    ? { x: r.x + r.w - wanted, y: top + (body - h) / 2, w: wanted, h }
    : { x: r.x, y: top + text + 8, w: r.w, h };
  if (reset)
    drawBoxAction(
      ui,
      beside
        ? { x: control.x - resetSpace, y: control.y, w: phone ? 48 : 32, h }
        : { x: r.x + r.w - slot, y: r.y, w: slot, h: slot },
      {
        id: `${id}-default`,
        icon: "reset",
        label: `Reset ${label} to its default`,
        run: reset,
      },
    );
  props.control(control);
  const bottom = top + body + 9;
  ui.ctx.save();
  ui.ctx.globalAlpha = 0.35;
  ui.ctx.fillStyle = palette.line;
  ui.ctx.fillRect(r.x, bottom, r.w, 1);
  ui.ctx.restore();
  return bottom + 1 - r.y;
}

export interface TextMatch {
  /** Index of the searched line. */
  readonly line: number;
  readonly start: number;
  readonly end: number;
}
/** Every place a phrase occurs, ignoring case. */
export function findMatches(
  lines: readonly string[],
  query: string,
  limit = 500,
) {
  const found: TextMatch[] = [];
  const q = query.toLowerCase();
  if (!q.trim()) return found;
  for (let line = 0; line < lines.length; line++) {
    const text = lines[line].toLowerCase();
    // A letter that changes length in lower case would shift every position.
    if (text.length !== lines[line].length) continue;
    for (
      let at = text.indexOf(q);
      at >= 0;
      at = text.indexOf(q, at + q.length)
    ) {
      found.push({ line, start: at, end: at + q.length });
      if (found.length >= limit) return found;
    }
  }
  return found;
}
/** Find in a log or document. Enter goes on, Shift+Enter goes back and Escape
 * closes. The caller owns the matches, so it can highlight and scroll to them. */
export function drawFindBar(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: {
    readonly query: string;
    readonly change: (query: string) => void;
    readonly total: number;
    /** Zero-based index of the current match. */
    readonly current: number;
    readonly go: (index: number) => void;
    readonly close?: () => void;
    readonly label?: string;
  },
) {
  const { query, total, current, close } = props;
  const step = (by: number) =>
    total && props.go((current + by + total) % total);
  const key = (e: CanvasKey) => {
    if (e.key === "Enter" || e.key === "F3") step(e.shiftKey ? -1 : 1);
    else if (e.key === "Escape" && close) close();
    else return false;
    return true;
  };
  const none = !!query.trim() && !total;
  const actions: BoxAction[] = [
    {
      id: `${id}-previous`,
      icon: "up",
      label: "Previous match",
      disabled: !total,
      keepFocus: true,
      run: () => step(-1),
    },
    {
      id: `${id}-next`,
      icon: "down",
      label: "Next match",
      disabled: !total,
      keepFocus: true,
      run: () => step(1),
    },
    ...(close
      ? [
          {
            id: `${id}-close`,
            icon: "close",
            label: "Close search",
            run: close,
          } satisfies BoxAction,
        ]
      : []),
  ];
  const count = !query.trim()
    ? undefined
    : none
      ? "No matches"
      : `${Math.min(current, total - 1) + 1} of ${total}`;
  const h = fieldControlHeight(ui);
  drawTextBox(
    ui,
    id,
    { ...r, h },
    {
      label: props.label ?? "Find",
      value: query,
      change: props.change,
      max: 80,
      icon: "search",
      placeholder: "Find",
      unit: count,
      keyboard: "search",
      tone: none ? "warning" : undefined,
      description: count,
      key,
      actions,
    },
  );
  return h;
}

/** Draw key caps for a binding. Returns the width used. */
export function drawKeyCaps(
  ui: CanvasUI,
  x: number,
  y: number,
  binding: string,
  options: { readonly dim?: boolean; readonly room?: number } = {},
) {
  const c = ui.ctx;
  const start = x;
  const right = x + (options.room ?? Infinity);
  bindingKeys(binding).forEach((name, i) => {
    if (i) x += 5;
    const w = Math.min(
      right - x,
      Math.max(24, ui.measureWidth(canvasFont(14), name) + 14),
    );
    if (w < 20) return;
    c.save();
    if (options.dim) c.globalAlpha = 0.5;
    chamfer(c, { x, y, w, h: 24 }, 4);
    c.fillStyle = uiTheme.colors.raised;
    c.fill();
    c.strokeStyle = palette.line;
    c.lineWidth = 1;
    c.stroke();
    // The lower lip is what makes it read as a key.
    c.fillStyle = palette.line;
    c.fillRect(x + 4, y + 21, w - 8, 1.5);
    c.textAlign = "center";
    ui.text(name, x + w / 2, y + 4, 14, palette.text, w - 8);
    c.restore();
    x += w;
  });
  return x - start;
}

const modifiers = ["Control", "Shift", "Alt", "Meta"];
/** The stored form of a key press: "KeyR", "ShiftLeft" or "Ctrl+KeyK". */
export function bindingOf(e: CanvasKey, chords: boolean) {
  if (!chords) return e.code;
  if (modifiers.includes(e.key)) return;
  return [
    e.ctrlKey && "Ctrl",
    e.altKey && "Alt",
    e.shiftKey && "Shift",
    e.metaKey && "Meta",
    e.code,
  ]
    .filter(Boolean)
    .join("+");
}
/** Which other actions share each action's binding. */
export function bindingConflicts(
  bindings: Readonly<Record<string, readonly (string | null)[]>>,
) {
  const users = new Map<string, string[]>();
  for (const [action, keys] of Object.entries(bindings))
    for (const key of keys)
      if (key) users.set(key, [...(users.get(key) ?? []), action]);
  const conflicts = new Map<string, string[]>();
  for (const actions of users.values())
    for (const action of actions) {
      const others = actions.filter((a) => a !== action);
      if (others.length)
        conflicts.set(action, [
          ...new Set([...(conflicts.get(action) ?? []), ...others]),
        ]);
    }
  return conflicts;
}

/** How long a rebind waits. A controller has no spare button to cancel with. */
const CAPTURE_MS = 8000;
/** Records the next key, and optionally mouse or controller button, for an
 * action. Escape cancels; Delete on the resting field clears it. */
export function drawKeybindField(
  ui: CanvasUI,
  id: string,
  r: Row,
  props: FieldProps & {
    readonly value: string | null;
    readonly change: (value: string | null) => void;
    /** Allow Ctrl, Shift and Alt with a key. Alone they do not count then. */
    readonly chords?: boolean;
    /** Allow mouse buttons and the wheel. */
    readonly mouse?: boolean;
    /** Read controller buttons instead of keys. */
    readonly gamepad?: boolean;
    /** With `gamepad`: a button that only counts together with another one. */
    readonly layer?: string;
    readonly clearable?: boolean;
    readonly reset?: () => void;
  },
) {
  const memory = memoryOf(ui);
  const { value, change, chords = false, mouse, gamepad } = props;
  const locked = !!(props.disabled || props.readOnly || props.pending);
  let live = memory.capture?.id === id ? memory.capture : undefined;
  const stop = () => {
    clearTimeout(memory.capture?.timer);
    memory.capture = undefined;
    ui.invalidate();
  };
  const now = performance.now();
  if (live && (ui.focus !== id || locked || now - live.since > CAPTURE_MS)) {
    stop();
    live = undefined;
  }
  const accept = (binding: string) => {
    stop();
    if (binding !== value) change(binding);
  };
  const start = () => {
    stop();
    ui.focus = id;
    ui.keyboard = true;
    memory.capture = { id, since: performance.now(), armed: false };
  };
  if (live) {
    if (gamepad) {
      const pressed = Array.from(
        globalThis.navigator?.getGamepads?.() ?? [],
      ).flatMap(
        (pad) =>
          pad?.buttons.flatMap((b, i) => (b.pressed ? [`Pad${i}`] : [])) ?? [],
      );
      // The button that opened the field has to be let go first.
      if (!pressed.length) live.armed = true;
      const others = pressed.filter((button) => button !== props.layer);
      if (live.armed && others.length) {
        const button =
          (others.length < pressed.length ? `${props.layer}+` : "") + others[0];
        queueMicrotask(() => memory.capture === live && accept(button));
      }
    }
    live.timer ??= setTimeout(
      () => {
        if (memory.capture) memory.capture.timer = undefined;
        ui.invalidate();
      },
      gamepad ? 40 : 500,
    );
  }
  const key = (e: CanvasKey) => {
    if (!live) {
      if (locked || !value || !props.clearable) return false;
      if (e.key !== "Delete" && e.key !== "Backspace") return false;
      change(null);
      return true;
    }
    const fromPad =
      (e as { isTrusted?: boolean }).isTrusted === false &&
      ui.inputModality === "gamepad";
    if (fromPad) {
      // Navigation made from controller buttons. Only its Back can cancel.
      if (!gamepad && e.key === "Escape") stop();
      return true;
    }
    if (e.key === "Escape") stop();
    else if (!gamepad && !e.repeat) {
      const binding = bindingOf(e, chords);
      if (binding) accept(binding);
    }
    return true;
  };
  return drawField(ui, id, r, props, fieldControlHeight(ui), (box) => {
    const actions: BoxAction[] = locked
      ? []
      : live
        ? [{ id: `${id}-cancel`, icon: "close", label: "Cancel", run: stop }]
        : [
            ...(props.reset
              ? [
                  {
                    id: `${id}-reset`,
                    icon: "reset",
                    label: `Reset ${props.label}`,
                    run: props.reset,
                  } satisfies BoxAction,
                ]
              : []),
            ...(props.clearable && value
              ? [
                  {
                    id: `${id}-clear`,
                    icon: "close",
                    label: `Clear ${props.label}`,
                    skipTab: true,
                    run: () => change(null),
                  } satisfies BoxAction,
                ]
              : []),
          ];
    const field = boxProps(props);
    ui.fieldFrame(box, {
      focused: ui.focus === id,
      hovered: ui.hover === id,
      disabled: props.disabled,
      readOnly: props.readOnly,
      tone: field.tone,
    });
    const room = box.w - 20 - actions.length * 30;
    const y = box.y + (box.h - 14) / 2;
    if (live) {
      const waiting = gamepad
        ? "Press a button"
        : mouse
          ? "Press a key or click"
          : "Press a key";
      ui.text(waiting, box.x + 11, y, 14, palette.blue, room);
      // Time left before the old binding is kept.
      ui.ctx.fillStyle = palette.blue;
      ui.ctx.fillRect(
        box.x + 11,
        box.y + box.h - 4,
        (box.w - 22) * Math.max(0, 1 - (now - live.since) / CAPTURE_MS),
        2,
      );
    } else if (value)
      drawKeyCaps(ui, box.x + 8, box.y + (box.h - 24) / 2, value, {
        dim: props.disabled,
        room,
      });
    else ui.text("Not set", box.x + 11, y, 14, uiTheme.colors.textMuted, room);
    const names = value ? bindingKeys(value).join(" + ") : "Not set";
    ui.hits.push({
      id,
      label: live
        ? `${props.label}. Waiting for input. Escape cancels`
        : `${props.label}, ${names}. Change`,
      a11y: {
        role: "button",
        label: props.label,
        valueText: live ? "Waiting for input" : names,
        description: field.description,
        disabled: props.disabled,
      },
      rect: box,
      disabled: locked,
      key,
      action: () => {
        // The second click of a double-click is not a binding.
        if (live && mouse && performance.now() - live.since > 400)
          accept("MouseLeft");
        else if (!live) start();
      },
      context: live && mouse ? () => accept("MouseRight") : undefined,
      wheel:
        live && mouse
          ? (dy) => {
              if (dy) accept(dy < 0 ? "WheelUp" : "WheelDown");
              return true;
            }
          : undefined,
    });
    actions.forEach((action, i) =>
      drawBoxAction(
        ui,
        {
          x: box.x + box.w - 4 - (actions.length - i) * 30,
          y: box.y,
          w: 30,
          h: box.h,
        },
        action,
      ),
    );
  });
}

/** The small key legend shown beside an action, such as "R  Reload". */
export function drawKeyHint(
  ui: CanvasUI,
  x: number,
  y: number,
  binding: string,
  label: string,
  room = Infinity,
) {
  const w = drawKeyCaps(ui, x, y, binding, { room });
  const left = x + w + 8;
  ui.text(label, left, y + 5, 14, palette.muted, room - w - 8);
  return w + 8 + Math.min(room - w - 8, ui.measureWidth(canvasFont(14), label));
}
