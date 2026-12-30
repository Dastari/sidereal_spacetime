import { parseHex, readableOn } from "../choices/color-math";
import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { alpha, chamfer, drawText, textWidth } from "./text";
import { drawIcon, type KitIcon } from "./icon";
import { actionRow, type ActionId } from "../../input/actions";

export type PadButton =
  | "a"
  | "b"
  | "x"
  | "y"
  | "lb"
  | "rb"
  | "lt"
  | "rt"
  | "ls"
  | "rs"
  | "dpad"
  | "up"
  | "down"
  | "left"
  | "right"
  | "menu"
  | "view";
export type MouseButton = "left" | "right" | "middle" | "wheel";
/** What a player presses: a key, a mouse button or a controller button. An
 * `action` shows whatever the player has bound to it on the device in use. */
export type InputHint =
  | string
  | { readonly action: ActionId }
  | { readonly key: string }
  | { readonly mouse: MouseButton }
  | { readonly pad: PadButton };

const keyIcons: Readonly<Record<string, KitIcon>> = {
  ArrowUp: "arrow-up",
  ArrowDown: "arrow-down",
  ArrowLeft: "arrow-left",
  ArrowRight: "arrow-right",
  Meta: "command",
};
const keyNames: Readonly<Record<string, string>> = {
  " ": "Space",
  Escape: "Esc",
  Control: "Ctrl",
  ControlLeft: "Ctrl",
  ControlRight: "Ctrl",
  ShiftLeft: "Shift",
  ShiftRight: "Shift",
  AltLeft: "Alt",
  AltRight: "Alt",
  Delete: "Del",
  PageUp: "PgUp",
  PageDown: "PgDn",
  Backspace: "Bksp",
  BracketLeft: "[",
  BracketRight: "]",
  Comma: ",",
  Period: ".",
  Slash: "/",
};
/** "KeyR" and "Digit4" are key codes; players read "R" and "4". */
const keyName = (key: string) =>
  keyNames[key] ?? key.replace(/^(Key|Digit)(?=.$)/, "");
const padNames: Readonly<Record<PadButton, string>> = {
  a: "A button",
  b: "B button",
  x: "X button",
  y: "Y button",
  lb: "Left bumper",
  rb: "Right bumper",
  lt: "Left trigger",
  rt: "Right trigger",
  ls: "Left stick",
  rs: "Right stick",
  dpad: "D-pad",
  up: "D-pad up",
  down: "D-pad down",
  left: "D-pad left",
  right: "D-pad right",
  menu: "Menu button",
  view: "View button",
};

/** Every window answers these the same way on a controller. */
const windowButtons: Readonly<Record<string, PadButton>> = {
  Enter: "a",
  Escape: "b",
  Esc: "b",
  Space: "x",
};
/** While a player points into the room, these buttons stand for the keys. */
const sceneButtons: Readonly<Record<string, PadButton>> = {
  R: "x",
  F: "y",
  X: "rs",
};
/** And these, with the left bumper held, where parts are edited. */
const editButtons: Readonly<Record<string, PadButton>> = {
  M: "y",
  Delete: "x",
  "Ctrl+Z": "left",
  "Ctrl+Shift+Z": "right",
};
type ShownHint = Exclude<InputHint, { readonly action: ActionId }>;
/** What to draw for a hint now. Nothing on a touch screen, where the button
 * itself is the way. */
export function shownHints(
  ui: CanvasUI,
  hint: InputHint,
): readonly ShownHint[] {
  if (typeof hint !== "string" && "action" in hint)
    return (ui.actionHints?.(hint.action) ?? [
      actionRow(hint.action).hint ?? "",
    ]) as readonly ShownHint[];
  // Numbers choose a line on a keyboard. The D-pad and A do it here.
  if (
    ui.inputModality === "gamepad" &&
    typeof hint === "string" &&
    /^\d$/.test(hint)
  )
    return [];
  const points = !!ui.sceneKeyCodes || !!ui.padPoints?.();
  if (
    ui.inputModality === "gamepad" &&
    ui.padEdits &&
    typeof hint === "string" &&
    editButtons[hint]
  )
    return [{ pad: "lb" }, { pad: editButtons[hint] }];
  const button =
    ui.inputModality === "gamepad" &&
    typeof hint === "string" &&
    (windowButtons[hint] ?? (points && sceneButtons[hint]));
  if (
    ui.inputModality === "gamepad" &&
    points &&
    typeof hint !== "string" &&
    "mouse" in hint
  )
    return [{ pad: hint.mouse === "right" ? "lt" : "rt" }];
  return [button ? { pad: button } : (hint as ShownHint)];
}
const JOIN = 3;

export function hintLabel(hint: InputHint): string {
  if (typeof hint === "string") return keyName(hint);
  if ("action" in hint) return actionRow(hint.action).label;
  if ("key" in hint) return keyName(hint.key);
  if ("pad" in hint) return padNames[hint.pad];
  return hint.mouse === "wheel"
    ? "Mouse wheel"
    : hint.mouse[0].toUpperCase() + hint.mouse.slice(1) + " mouse button";
}
/** What a hint shows now, in words. The name of the action on a touch screen. */
export const hintWords = (ui: CanvasUI, hint: InputHint) =>
  shownHints(ui, hint).map(hintLabel).join(" + ") || hintLabel(hint);
const isRound = (pad: PadButton) => "abxy".includes(pad) || /^[lr]s$/.test(pad);

export function hintWidth(
  ui: CanvasUI,
  hint: InputHint,
  size = 22,
  bare = false,
): number {
  const shown = shownHints(ui, hint);
  return shown.reduce(
    (sum, one, i) => sum + (i ? JOIN : 0) + oneWidth(ui, one, size, bare),
    0,
  );
}
function oneWidth(ui: CanvasUI, hint: ShownHint, size: number, bare = false) {
  if (typeof hint !== "string" && "mouse" in hint) return size * 0.8;
  if (typeof hint !== "string" && "pad" in hint)
    return /^[lr][bt]$/.test(hint.pad) ? size * 1.35 : size;
  const key = typeof hint === "string" ? hint : hint.key;
  if (keyIcons[key]) return size;
  if (bare)
    return Math.ceil(textWidth(ui, keyName(key), Math.round(size * 0.76))) + 3;
  return Math.max(
    size,
    textWidth(ui, keyName(key), Math.round(size * 0.62)) + size * 0.55,
  );
}

/** Paint a key, mouse or controller glyph with its left edge at `x`.
 * Returns its width. */
export function drawInputHint(
  ui: CanvasUI,
  x: number,
  y: number,
  hint: InputHint,
  options: {
    readonly size?: number;
    readonly pressed?: boolean;
    readonly disabled?: boolean;
    readonly color?: string;
    /** The letter alone, without the cap of its key. */
    readonly bare?: boolean;
  } = {},
) {
  const start = x;
  shownHints(ui, hint).forEach((one, i) => {
    if (i) x += JOIN;
    x += drawOneHint(ui, x, y, one, options);
  });
  return x - start;
}
/** On a light button the letters around the key are dark, the top of the key stays dark. */
function keyInk() {
  const top = parseHex(uiTheme.surface.inset)?.rgb,
    ink = parseHex(palette.text)?.rgb;
  if (!top || !ink) return palette.text;
  const on = readableOn(top);
  return readableOn(ink) === on ? on : palette.text;
}
function drawOneHint(
  ui: CanvasUI,
  x: number,
  y: number,
  hint: ShownHint,
  options: NonNullable<Parameters<typeof drawInputHint>[4]>,
) {
  const size = options.size ?? 22;
  const w = oneWidth(ui, hint, size, options.bare);
  const c = ui.ctx;
  const color =
    options.color ??
    (options.disabled
      ? uiTheme.colors.textMuted
      : options.bare
        ? palette.text
        : keyInk());
  const rim = options.pressed
    ? palette.blue
    : options.disabled
      ? alpha(palette.line, 0.5)
      : palette.line;
  c.save();
  c.lineWidth = 1;
  if (typeof hint !== "string" && "mouse" in hint) {
    drawMouse(ui, { x, y, w, h: size }, hint.mouse, rim, color);
  } else if (typeof hint !== "string" && "pad" in hint) {
    drawPad(ui, { x, y, w, h: size }, hint.pad, rim, color);
  } else {
    const key = typeof hint === "string" ? hint : hint.key;
    const down = options.pressed ? 1.5 : 0;
    if (!options.bare) {
      // The lower lip reads as a key top; it disappears while pressed.
      chamfer(ui, { x, y: y + 2, w, h: size - 1 }, 3);
      c.fillStyle = alpha(rim, 0.45);
      c.fill();
      chamfer(ui, { x, y: y + down, w, h: size - 2 }, 3);
      c.fillStyle = options.pressed
        ? uiTheme.surface.raised
        : uiTheme.surface.inset;
      c.fill();
      c.strokeStyle = rim;
      c.stroke();
    }
    const icon = keyIcons[key];
    if (icon) {
      const s = size * 0.66;
      drawIcon(
        ui,
        { x: x + (w - s) / 2, y: y + down + (size - 2 - s) / 2, w: s, h: s },
        icon,
        { color },
      );
    } else {
      const text = Math.round(size * (options.bare ? 0.76 : 0.62));
      drawText(ui, keyName(key), x + w / 2, y + down + (size - text) / 2 - 1, {
        size: text,
        color,
        align: "center",
      });
    }
  }
  c.restore();
  return w;
}

function drawMouse(
  ui: CanvasUI,
  r: Rect,
  button: MouseButton,
  rim: string,
  color: string,
) {
  const c = ui.ctx;
  const cx = r.x + r.w / 2,
    split = r.y + r.h * 0.42;
  c.fillStyle = uiTheme.surface.inset;
  c.beginPath();
  c.roundRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, r.w * 0.45);
  c.fill();
  c.save();
  c.clip();
  c.fillStyle = palette.blue;
  if (button === "left") c.fillRect(r.x, r.y, r.w / 2, split - r.y);
  if (button === "right") c.fillRect(cx, r.y, r.w / 2, split - r.y);
  c.restore();
  c.strokeStyle = rim === palette.line ? color : rim;
  c.stroke();
  c.beginPath();
  c.moveTo(r.x + 1, split);
  c.lineTo(r.x + r.w - 1, split);
  c.moveTo(cx, r.y + 1);
  c.lineTo(cx, split);
  c.stroke();
  if (button === "middle" || button === "wheel") {
    c.fillStyle = palette.blue;
    c.fillRect(cx - 2, r.y + r.h * 0.14, 4, r.h * 0.26);
  }
  if (button === "wheel") {
    const y = r.y + r.h * 0.7;
    c.beginPath();
    c.moveTo(cx - 3, y - 1);
    c.lineTo(cx, y - 4);
    c.lineTo(cx + 3, y - 1);
    c.moveTo(cx - 3, y + 2);
    c.lineTo(cx, y + 5);
    c.lineTo(cx + 3, y + 2);
    c.stroke();
  }
}

function drawPad(
  ui: CanvasUI,
  r: Rect,
  pad: PadButton,
  rim: string,
  color: string,
) {
  const c = ui.ctx;
  const cx = r.x + r.w / 2,
    cy = r.y + r.h / 2;
  c.fillStyle = uiTheme.surface.inset;
  c.strokeStyle = rim;
  const face: Partial<Record<PadButton, string>> = {
    a: uiTheme.colors.success,
    b: uiTheme.colors.danger,
    x: uiTheme.colors.shield,
    y: uiTheme.colors.warning,
  };
  if (["dpad", "up", "down", "left", "right"].includes(pad)) {
    const arm = r.w / 6,
      reach = r.w / 2 - 0.5;
    c.beginPath();
    const at = [
      [-arm, -reach],
      [arm, -reach],
      [arm, -arm],
      [reach, -arm],
      [reach, arm],
      [arm, arm],
      [arm, reach],
      [-arm, reach],
      [-arm, arm],
      [-reach, arm],
      [-reach, -arm],
      [-arm, -arm],
    ];
    at.forEach(([x, y], i) =>
      i ? c.lineTo(cx + x, cy + y) : c.moveTo(cx + x, cy + y),
    );
    c.closePath();
    c.fill();
    c.strokeStyle = rim === palette.line ? color : rim;
    c.stroke();
    const [dx, dy] =
      { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[
        pad as string
      ] ?? [];
    if (dx !== undefined) {
      c.fillStyle = palette.blue;
      const d = (reach + arm) / 2,
        s = arm * 1.1;
      c.fillRect(cx + dx * d - s, cy + dy * d - s, s * 2, s * 2);
    }
    return;
  }
  if (isRound(pad)) {
    c.beginPath();
    c.arc(cx, cy, r.h / 2 - 0.5, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = face[pad] ?? rim;
    c.stroke();
    if (pad === "ls" || pad === "rs") {
      c.beginPath();
      c.arc(cx, cy, r.h / 2 - 3.5, 0, Math.PI * 2);
      c.stroke();
    }
  } else {
    c.beginPath();
    const trigger = pad === "lt" || pad === "rt";
    c.roundRect(
      r.x + 0.5,
      r.y + (trigger ? 0.5 : r.h * 0.14),
      r.w - 1,
      trigger ? r.h - 1 : r.h * 0.72,
      trigger ? [r.h * 0.42, r.h * 0.42, 3, 3] : 4,
    );
    c.fill();
    c.stroke();
  }
  if (pad === "menu" || pad === "view") {
    drawIcon(
      ui,
      { x: cx - r.h * 0.3, y: cy - r.h * 0.3, w: r.h * 0.6, h: r.h * 0.6 },
      pad === "menu" ? "menu" : "copy",
      { color },
    );
    return;
  }
  const label = pad.toUpperCase();
  const size = Math.round(r.h * (label.length > 1 ? 0.5 : 0.62));
  drawText(ui, label, cx, cy - size / 2 - 0.5, {
    size,
    color: face[pad] ?? color,
    align: "center",
  });
}

/** Key and controller hints for the current screen, dropping those that do not
 * fit. Returns the width used. */
export function drawHintRow(
  ui: CanvasUI,
  r: Rect,
  items: readonly {
    readonly hint: InputHint | readonly InputHint[];
    readonly label: string;
    readonly disabled?: boolean;
  }[],
  options: { readonly size?: number; readonly align?: "left" | "right" } = {},
) {
  const size = options.size ?? 22;
  const list = items.map((item) => {
    const hints = (
      Array.isArray(item.hint) ? item.hint : [item.hint]
    ) as readonly InputHint[];
    const keys = hints.reduce<number>(
      (sum, h) => sum + hintWidth(ui, h, size) + 3,
      0,
    );
    return { item, hints, w: keys + 5 + textWidth(ui, item.label, 13) };
  });
  let used = 0;
  const shown = list.filter(({ w }) => {
    if (used + w > r.w) return false;
    used += w + 18;
    return true;
  });
  let x = options.align === "right" ? r.x + r.w - Math.max(0, used - 18) : r.x;
  const y = r.y + (r.h - size) / 2;
  for (const { item, hints, w } of shown) {
    let at = x;
    for (const hint of hints)
      at +=
        drawInputHint(ui, at, y, hint, { size, disabled: item.disabled }) + 3;
    drawText(ui, item.label, at + 5, r.y + (r.h - 13) / 2, {
      size: 13,
      color: item.disabled ? uiTheme.colors.textMuted : palette.muted,
    });
    x += w + 18;
  }
  return Math.max(0, used - 18);
}
