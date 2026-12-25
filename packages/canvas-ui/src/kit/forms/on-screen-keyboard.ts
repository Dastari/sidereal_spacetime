import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import type { TextCommand, TextKeyboard } from "../../text-input";
import {
  palette,
  type CanvasKey,
  type CanvasUI,
  type GridNavigation,
} from "../../toolkit";
import type { PadCommand } from "../../gamepad";
import { canvasFont } from "../../typography";
import { drawInputHint, type PadButton } from "../display/input-hint";
import { chamfer, holdable } from "./field";
import { drawFormIcon, type FormIcon } from "./icons";
import { drawPopup } from "./suggestions";

type Run = TextCommand | "shift" | "letters" | "symbols" | "done";
interface Key {
  readonly label: string;
  readonly text?: string;
  readonly run?: Run;
  readonly icon?: FormIcon;
  /** Width in key units. */
  readonly w: number;
}
const text = (characters: string): Key[] =>
  Array.from(characters, (c) => ({ label: c, text: c, w: 1 }));
const key = (label: string, run: Run, w = 1, icon?: FormIcon): Key => ({
  label,
  run,
  w,
  icon,
});
/** Keys that have a button of their own on a controller. */
const PAD_KEYS: Readonly<
  Partial<Record<PadCommand, { button: PadButton; run: Run | "space" }>>
> = {
  alternate: { button: "x", run: "backspace" },
  "page-down": { button: "rt", run: "space" },
  previous: { button: "lb", run: "left" },
  next: { button: "rb", run: "right" },
  menu: { button: "menu", run: "done" },
};
const backspace = key("Backspace", "backspace", 1.5, "backspace");

/** Rows for a keyboard kind. Every row adds up to the same width. */
export function keyboardRows(
  kind: TextKeyboard,
  page: "letters" | "symbols",
  multiline = false,
): Key[][] {
  if (kind === "numeric" || kind === "decimal" || kind === "tel")
    return [
      text("123"),
      text("456"),
      text("789"),
      [
        ...(kind === "tel"
          ? text("+")
          : kind === "decimal"
            ? text(".")
            : [key("Clear", "clear")]),
        ...text("0"),
        { ...backspace, w: 1 },
      ],
      kind === "decimal"
        ? [...text("-"), key("Done", "done", 2)]
        : [key("Done", "done", 3)],
    ];
  const last = [
    key(
      page === "letters" ? "123" : "ABC",
      page === "letters" ? "symbols" : "letters",
      1.5,
    ),
    key("Left", "left", 1, "left"),
    ...(kind === "email" || kind === "url"
      ? [
          {
            label: kind === "email" ? "@" : "/",
            text: kind === "email" ? "@" : "/",
            w: 1,
          },
          { label: "Space", text: " ", w: 2.5 },
          { label: ".", text: ".", w: 1 },
        ]
      : multiline
        ? [
            { label: "Space", text: " ", w: 3 },
            key("New line", "enter", 1.5, "enter"),
          ]
        : [{ label: "Space", text: " ", w: 4.5 }]),
    key("Right", "right", 1, "right"),
    key("Done", "done", 2),
  ];
  const width = last.reduce((sum, k) => sum + k.w, 0);
  // Give the space bar whatever the special keys left over.
  const space = last.findIndex((k) => k.text === " ");
  last[space] = { ...last[space], w: last[space].w + 10 - width };
  return page === "letters"
    ? [
        text("1234567890"),
        text("qwertyuiop"),
        [...text("asdfghjkl"), { label: "'", text: "'", w: 1 }],
        [key("Shift", "shift", 1.5, "shift"), ...text("zxcvbnm"), backspace],
        last,
      ]
    : [
        text("1234567890"),
        text('-/:;()&@"+'),
        text(".,?!'#%*=_"),
        [key("Undo", "undo", 1.5, "reset"), ...text("[]<>~^|"), backspace],
        last,
      ];
}

/** Type without a physical keyboard. It sits at the bottom of the canvas while
 * the page goes on showing the field; one Tab stop holds every key. */
export function createOnScreenKeyboard(
  ui: CanvasUI,
  options: {
    /** Told when it opens or closes, so the page can scroll the field clear. */
    readonly change?: (open: boolean, height: number) => void;
  } = {},
) {
  const id = "keyboard";
  let target = "",
    kind: TextKeyboard = "text",
    multiline = false,
    page: "letters" | "symbols" = "letters",
    shift: "off" | "once" | "lock" = "off",
    at = { row: 1, x: 0.5 },
    height = 0;
  const edit = () => ui.hits.find((h) => h.id === target && !h.disabled)?.edit;
  const close = () => {
    if (!target) return;
    const field = target;
    target = "";
    ui.setTextTarget("");
    options.change?.(false, 0);
    ui.focus = field;
    ui.keyboard = true;
    ui.invalidate();
  };
  const open = (field: string) => {
    const live = ui.hits.find((h) => h.id === field && !h.disabled)?.edit;
    if (!live || live.readOnly) return false;
    target = field;
    kind = live.keyboard ?? "text";
    multiline = !!live.multiline;
    page = "letters";
    // A name or a sentence starts with a capital; an address does not.
    shift = kind === "text" && !live.value && !live.masked ? "once" : "off";
    at = { row: 1, x: 0.5 };
    ui.setTextTarget(field);
    options.change?.(true, height);
    ui.invalidate();
    return true;
  };
  const pad = (command: PadCommand) => {
    const run = target && PAD_KEYS[command]?.run;
    if (!run) return false;
    if (run === "space") ui.insertText(" ", target);
    else if (run === "done") close();
    else ui.editText(run as TextCommand, target);
    return true;
  };
  const upper = () => shift !== "off" && page === "letters";
  const press = (k: Key) => {
    if (k.text !== undefined) {
      ui.insertText(upper() ? k.text.toUpperCase() : k.text, target);
      if (shift === "once") shift = "off";
    } else if (k.run === "shift")
      shift = shift === "off" ? "once" : shift === "once" ? "lock" : "off";
    else if (k.run === "letters" || k.run === "symbols") page = k.run;
    else if (k.run === "done") close();
    else if (k.run) ui.editText(k.run, target);
    ui.invalidate();
  };
  /** Which key covers a horizontal position, in key units. */
  const indexAt = (row: readonly Key[], x: number) => {
    let edge = 0;
    for (let i = 0; i < row.length; i++) if (x < (edge += row[i].w)) return i;
    return row.length - 1;
  };
  const middle = (row: readonly Key[], index: number) =>
    row.slice(0, index).reduce((sum, k) => sum + k.w, 0) + row[index].w / 2;
  const move = (rows: readonly Key[][], dx: number, dy: number) => {
    const from = rows[Math.min(at.row, rows.length - 1)];
    if (dx) {
      const next = (indexAt(from, at.x) + dx + from.length) % from.length;
      at = { row: at.row, x: middle(from, next) };
    } else at = { row: (at.row + dy + rows.length) % rows.length, x: at.x };
  };

  const draw = (box: Rect, rows: readonly Key[][], line: number) => {
    const live = edit();
    // The field may have been removed or locked by the page.
    if (!live) return close();
    drawPopup(ui, box);
    const numeric = rows[0].length === 3;
    const gap = ui.width < 560 ? 4 : 6;
    const inner = { x: box.x + 10, w: box.w - 20 };
    preview({ x: inner.x, y: box.y + 9, w: inner.w, h: 30 }, live);
    const units = rows[0].reduce((sum, k) => sum + k.w, 0);
    const pad = numeric ? Math.max(0, inner.w - 330) / 2 : 0;
    const unit = (inner.w - pad * 2 + gap) / units;
    at.row = Math.min(at.row, rows.length - 1);
    const current = `${id}-${at.row}-${indexAt(rows[at.row], at.x)}`;
    const select = () => {
      ui.focus = `${id}-${at.row}-${indexAt(rows[at.row], at.x)}`;
      ui.keyboard = true;
    };
    const grid: GridNavigation = {
      enter: select,
      key: (code) => {
        const d = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
        }[code];
        if (d) {
          move(rows, d[0], d[1]);
          select();
        } else if (code === "Enter")
          press(rows[at.row][indexAt(rows[at.row], at.x)]);
        else if (code === "Escape") close();
        else return false;
        return true;
      },
      hint: "Arrows move, Enter types, Escape closes",
    };
    // A physical keyboard keeps working while this one is open.
    const typed = (e: CanvasKey) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Enter") return false;
      if (Array.from(e.key).length === 1) ui.insertText(e.key, target);
      else if (e.key === "Backspace") ui.editText("backspace", target);
      else if (e.key === "Delete") ui.editText("delete", target);
      else return false;
      return true;
    };
    let y = box.y + 47;
    rows.forEach((row, r) => {
      let x = inner.x + pad;
      row.forEach((k, i) => {
        const rect = { x, y, w: k.w * unit - gap, h: line - gap };
        x += k.w * unit;
        const keyId = `${id}-${r}-${i}`;
        const label =
          k.text === " "
            ? "Space"
            : k.text && upper()
              ? k.text.toUpperCase()
              : k.label;
        paintKey(rect, k, label, keyId, keyId === current);
        const run = () => {
          at = { row: r, x: middle(row, i) };
          press(k);
        };
        ui.hits.push({
          id: keyId,
          label:
            k.run === "shift"
              ? { off: "Shift", once: "Shift on", lock: "Caps lock on" }[shift]
              : label,
          rect,
          grid,
          key: typed,
          ...(k.run === "backspace" || k.run === "left" || k.run === "right"
            ? holdable(ui, keyId, run)
            : { action: run }),
        });
      });
      y += line;
    });
    // Another page or layout may not have the key that had focus.
    if (!ui.hits.some((h) => h.id === ui.focus && h.grid === grid)) select();
  };
  const preview = (r: Rect, live: ReturnType<typeof edit>) => {
    const c = ui.ctx;
    const label = ui.hits.find((h) => h.id === target)?.label ?? "";
    const w = Math.min(r.w * 0.35, ui.measureWidth(canvasFont(13), label) + 14);
    ui.text(label, r.x + 2, r.y + 9, 13, uiTheme.colors.textMuted, w - 10);
    const view = { x: r.x + w, w: r.w - w - 4 };
    const value = live
      ? live.masked
        ? "•".repeat(live.value.length)
        : live.value
      : "";
    const caret = ui.textSelection(target)?.end ?? value.length;
    // One line around the caret is enough to see what is being typed.
    const from = value.lastIndexOf("\n", caret - 1) + 1;
    const end = value.indexOf("\n", caret);
    const row = value.slice(from, end < 0 ? undefined : end);
    const font = canvasFont(17);
    const offset = ui.measureWidth(font, row.slice(0, caret - from));
    const slide = Math.max(0, offset - view.w + 12);
    c.save();
    c.beginPath();
    c.rect(view.x, r.y, view.w, r.h);
    c.clip();
    ui.text(row, view.x - slide, r.y + 6, 17, palette.text);
    c.fillStyle = palette.blue;
    c.fillRect(view.x - slide + offset, r.y + 4, 2, 21);
    c.restore();
  };
  const paintKey = (
    r: Rect,
    k: Key,
    label: string,
    keyId: string,
    current: boolean,
  ) => {
    const c = ui.ctx;
    const on = k.run === "shift" && shift !== "off";
    const focused = current && ui.keyboard && ui.inputModality !== "pointer";
    const lit = ui.hover === keyId && ui.pointerType === "mouse";
    const strong = k.run === "done";
    c.save();
    chamfer(c, r, 6);
    c.fillStyle =
      focused || lit || on
        ? uiTheme.colors.raised
        : k.run && !strong
          ? uiTheme.colors.background
          : uiTheme.colors.input;
    c.fill();
    if (focused) {
      c.shadowColor = palette.blue;
      c.shadowBlur = 8;
    }
    c.strokeStyle = focused || on || strong ? palette.blue : palette.line;
    c.lineWidth = focused ? 2 : 1;
    c.stroke();
    c.shadowBlur = 0;
    if (k.icon)
      drawFormIcon(ui, r, k.icon, on ? palette.blue : palette.text, 18);
    else {
      const size = k.run || label.length > 1 ? 14 : 18;
      c.textAlign = "center";
      ui.text(
        label,
        r.x + r.w / 2,
        r.y + (r.h - size) / 2,
        size,
        strong ? palette.blue : palette.text,
        r.w - 6,
      );
    }
    const own = Object.values(PAD_KEYS).find(
      ({ run }) => run === (k.text === " " ? "space" : k.run),
    );
    if (own && ui.inputModality === "gamepad" && r.w >= 44)
      drawInputHint(
        ui,
        r.x + r.w - 20,
        r.y + 3,
        { pad: own.button },
        { size: 15 },
      );
    if (on && shift === "lock") {
      c.fillStyle = palette.blue;
      c.fillRect(r.x + r.w / 2 - 8, r.y + r.h - 6, 16, 2);
    }
    c.restore();
  };
  const show = () => {
    if (!target) return;
    const rows = keyboardRows(kind, page, multiline);
    const line = Math.max(
      36,
      Math.min(50, (ui.height * 0.5 - 60) / rows.length),
    );
    height = 47 + rows.length * line + 8;
    const w = Math.min(ui.width - 8, rows[0].length === 3 ? 380 : 760);
    const box = {
      x: (ui.width - w) / 2,
      y: ui.height - height - 4,
      w,
      h: height,
    };
    ui.overlay({
      id,
      rect: box,
      dismiss: close,
      // A dialog with the field in it is an overlay too.
      above: true,
      initialFocus: `${id}-${at.row}-${indexAt(rows[Math.min(at.row, rows.length - 1)], at.x)}`,
      draw: () => draw(box, rows, line),
    });
  };
  const previous = ui.textKeyboard;
  return {
    open,
    close,
    isOpen: () => !!target,
    height: () => height,
    /** Open for a controller's confirm button on any field of this canvas. */
    attach() {
      ui.textKeyboard = { open, pad, draw: show };
      return () => {
        ui.textKeyboard = previous;
        close();
      };
    },
    /** Call last in every paint, unless it is attached. */
    draw: show,
  };
}
