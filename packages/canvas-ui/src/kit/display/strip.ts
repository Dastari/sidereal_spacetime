/**
 * Slim strips at the edge of the game: one plate, no boxes inside it. A cell is a command with its
 * icon and its key beside it, quiet until it is on. A line says what goes on now, with the time
 * that is left as a thin bar. They repaint only when their owner does.
 */
import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { drawTooltip } from "../overlays/popover";
import { drawIcon, type KitIcon } from "./icon";
import {
  drawInputHint,
  hintWidth,
  hintWords,
  type InputHint,
} from "./input-hint";
import { sampleRingTimer, type RingTimer } from "./ring-timer";
import { alpha, chamfer, drawText, textWidth } from "./text";

const { colors, surface } = uiTheme;

/** `charging` fills up to `on`. `blocked` cannot be used now, and its tooltip says why. */
export type StripState = "off" | "charging" | "on" | "blocked";
export interface StripCell {
  readonly id: string;
  readonly label: string;
  /** Without it the key stands alone: a place with nothing in it. */
  readonly icon?: KitIcon;
  readonly hint?: InputHint;
  readonly state?: StripState;
  /** How far it has charged, 0 to 1. */
  readonly progress?: number;
  /** A page or a switch: darker than the others, and on it is only lit from below. */
  readonly quiet?: boolean;
  /** A bigger sign, for what stands alone at the edge of the picture. */
  readonly large?: boolean;
  /** Written beside the icon, where it earns its room. */
  readonly text?: string;
  /** What it does, or why it cannot be used now. */
  readonly note?: string;
  /** Server-derived recharge/reload span. */
  readonly timer?: RingTimer;
  /** Disable clicking while `timer` is running. */
  readonly lockWhileWaiting?: boolean;
  /** Compact ammo/tubes/capacitor readout. */
  readonly badge?: {
    readonly text: string;
    readonly tone?: "normal" | "low" | "empty";
  };
  readonly warning?: StripCell["badge"];
  /** Prefix tooltip with "READY IN X S" instead of replacing `note`. */
  readonly waitPrefix?: boolean;
  readonly action?: () => void;
}
const said: Record<StripState, string> = {
  off: "",
  charging: "charging",
  on: "active",
  blocked: "not possible now",
};
/** What the player hears of it: key, name, state and what it does. */
export const stripCellLabel = (ui: CanvasUI, cell: StripCell) =>
  [
    cell.hint && hintWords(ui, cell.hint),
    ...[cell.label, said[cell.state ?? "off"], cell.note],
  ]
    .filter(Boolean)
    .join(" · ");
const signOf = (cell: StripCell) => (cell.large ? 24 : 20),
  /** Clear of the icon: its lines go to its very edge. */
  KEY_GAP = 2;
/** What a cell needs with its key, and its text if it has one. */
export function stripCellWidth(ui: CanvasUI, cell: StripCell, least = 34) {
  const key = cell.hint ? hintWidth(ui, cell.hint, 16, true) : 0,
    text = cell.text ? textWidth(ui, cell.text, 14) + (cell.icon ? 5 : 0) : 0;
  return Math.max(
    least,
    Math.ceil(
      (cell.icon ? signOf(cell) : 0) + text + (key && key + KEY_GAP) + 8,
    ),
  );
}
/** A command of a strip. On: a solid block with dark signs, so it stands out without its colour
 * too. */
export function drawStripCell(ui: CanvasUI, r: Rect, cell: StripCell) {
  const c = ui.ctx,
    { id, state = "off" } = cell,
    timerState = sampleRingTimer(ui, id, cell.timer),
    waiting = timerState.phase === "waiting",
    locked = !!cell.lockWhileWaiting && waiting,
    dead = state === "blocked" || locked || !cell.action,
    lit = ui.hover === id || (ui.keyboard && ui.focus === id),
    // On the picture itself a solid block would be the loudest thing: there it is lit from below too.
    lamp = state === "on" && (!!cell.quiet || ui.bare),
    on = state === "on" && !lamp,
    // Too narrow for both, a cell keeps its icon.
    hint = r.w >= stripCellWidth(ui, cell, 0) - 6 ? cell.hint : undefined,
    box = { x: r.x, y: r.y + 2, w: r.w, h: r.h - 4 };
  c.save();
  if (
    on ||
    lamp ||
    state === "charging" ||
    waiting ||
    timerState.phase === "done" ||
    (lit && !dead)
  ) {
    chamfer(ui, box, 6);
    c.fillStyle = on
      ? palette.blue
      : alpha(palette.blue, lit ? 0.26 : lamp ? 0.18 : 0.1);
    c.fill();
    if (lamp) {
      c.save();
      c.clip();
      c.fillStyle = palette.blue;
      c.fillRect(box.x, box.y + box.h - 3, box.w, 3);
      c.restore();
    }
    if (state === "charging" || waiting) {
      const progress = waiting ? timerState.progress : (cell.progress ?? 0);
      c.save();
      c.clip();
      c.fillStyle = alpha(waiting ? timerState.color : palette.blue, 0.42);
      c.fillRect(
        box.x,
        box.y,
        box.w * Math.max(0.04, Math.min(1, progress)),
        box.h,
      );
      c.restore();
    }
    if (timerState.phase === "done") {
      c.save();
      c.clip();
      c.fillStyle = alpha(palette.text, 0.2 * timerState.flash);
      c.fillRect(box.x, box.y, box.w, box.h);
      c.restore();
    }
  }
  const outOfAmmo = cell.badge?.tone === "empty";
  const warning = cell.warning;
  if (
    warning ||
    state === "charging" ||
    (outOfAmmo && !waiting) ||
    (ui.keyboard && ui.focus === id)
  ) {
    chamfer(ui, box, 6);
    if (warning && ui.focus !== id) {
      c.strokeStyle = warning.tone === "low" ? palette.gold : palette.red;
      c.lineWidth = 2;
      c.stroke();
    } else if (outOfAmmo && !waiting && ui.focus !== id) {
      c.strokeStyle = palette.red;
      c.lineWidth = 1.5;
      c.setLineDash([4, 3]);
      c.stroke();
      c.setLineDash([]);
    } else {
      c.strokeStyle = on ? palette.text : palette.blue;
      c.lineWidth = ui.focus === id ? 2 : 1;
      c.stroke();
    }
  }
  c.restore();
  const hasBadge = !!warning || (!!cell.badge && !waiting),
    ink = on
      ? surface.panelBottom
      : dead
        ? alpha(colors.textMuted, 0.7)
        : lit || lamp || state === "charging"
          ? palette.text
          : cell.quiet
            ? palette.muted
            : palette.blue,
    baseSize = cell.icon
      ? signOf(cell) - (cell.quiet && !cell.large ? 2 : 0)
      : 0,
    size = hasBadge && cell.icon ? Math.max(14, baseSize - 4) : baseSize,
    key = hint ? hintWidth(ui, hint, 16, true) + KEY_GAP : 0,
    text = cell.text ? textWidth(ui, cell.text, 14) + (cell.icon ? 5 : 0) : 0;
  let x = r.x + (r.w - size - text - key) / 2;
  if (cell.icon) {
    c.save();
    if (waiting) c.globalAlpha *= 0.28;
    else if (outOfAmmo) c.globalAlpha *= 0.52;
    drawIcon(
      ui,
      {
        x,
        y: hasBadge ? r.y + 3 : r.y + (r.h - size) / 2,
        w: size,
        h: size,
      },
      cell.icon,
      { color: ink },
    );
    c.restore();
  }
  x += size;
  if (cell.text)
    drawText(ui, cell.text, x + (cell.icon ? 5 : 0), r.y + r.h / 2 - 6, {
      size: 14,
      color: ink,
    });
  if (hint)
    drawInputHint(ui, x + text + KEY_GAP, r.y + r.h / 2 - 6, hint, {
      ...{ size: 16, bare: true },
      color: on || dead ? ink : lit ? palette.text : palette.muted,
    });
  if (waiting) {
    drawText(
      ui,
      timerState.text,
      r.x + r.w / 2,
      r.y + (warning ? 2 : r.h / 2 - 7),
      {
        size: 13,
        least: 10,
        align: "center",
        width: r.w - 4,
        color: palette.text,
      },
    );
    ui.wake(timerState.wakeMs);
  } else if (timerState.phase === "done") {
    ui.wake(timerState.wakeMs);
  }
  const badge = warning ?? (!waiting ? cell.badge : undefined);
  if (badge) {
    const tone = badge.tone ?? "normal",
      badgeText = tone === "low" ? "!" + badge.text : badge.text,
      fg =
        tone === "empty"
          ? palette.red
          : tone === "low"
            ? palette.gold
            : palette.text,
      outline =
        tone === "empty"
          ? palette.red
          : tone === "low"
            ? palette.gold
            : alpha(colors.border, 0.9),
      pillW = Math.min(r.w - 2, Math.max(18, textWidth(ui, badgeText, 10) + 6)),
      pillH = 12,
      pillBox = {
        x: r.x + (r.w - pillW) / 2,
        y: r.y + r.h - pillH - 2,
        w: pillW,
        h: pillH,
      };
    c.save();
    chamfer(ui, pillBox, 3);
    c.fillStyle = alpha(surface.scrim, 0.92);
    c.fill();
    c.strokeStyle = outline;
    c.lineWidth = 1;
    c.stroke();
    c.restore();
    drawText(ui, badgeText, r.x + r.w / 2, pillBox.y + 1, {
      size: 10,
      least: 8,
      align: "center",
      width: pillW - 2,
      color: fg,
    });
  }
  const tipText = waiting
    ? cell.waitPrefix && cell.note
      ? `${timerState.readyIn} · ${cell.note}`
      : timerState.readyIn
    : cell.note;
  ui.hits.push({
    id,
    rect: r,
    label: waiting
      ? `${stripCellLabel(ui, cell)} · ${timerState.readyIn}`
      : stripCellLabel(ui, cell),
    disabled: dead,
    action: locked ? undefined : () => cell.action?.(),
  });
  // Not when it only repeats the word on the button.
  if (tipText || cell.label !== cell.text)
    drawTooltip(
      ui,
      id,
      { title: cell.label, text: tipText },
      { side: r.y > ui.height / 2 ? "top" : "bottom" },
    );
}
/** Every cell at least `least` wide and with room for what is on it, all of them in `room`. */
export function stripWidths(
  ui: CanvasUI,
  cells: readonly StripCell[],
  least: number,
  room = Infinity,
  gap = 2,
) {
  const widths = cells.map((cell) => stripCellWidth(ui, cell, least)),
    sum = widths.reduce((a, b) => a + b, 0),
    fits = room - gap * (cells.length - 1);
  return sum <= fits ? widths : widths.map((w) => (w * fits) / sum);
}
/** Cells side by side, `r.w` wide or more each. Returns where they end. */
export function drawStripCells(
  ui: CanvasUI,
  r: Rect,
  cells: readonly StripCell[],
  gap = 2,
  widths: readonly number[] = stripWidths(ui, cells, r.w),
) {
  let x = r.x;
  cells.forEach((cell, i) => {
    drawStripCell(ui, { x, y: r.y, w: widths[i]!, h: r.h }, cell);
    x += widths[i]! + gap;
  });
  return x - gap;
}
/** Between two groups of a strip. */
export function drawStripRule(ui: CanvasUI, x: number, y: number, h: number) {
  ui.ctx.fillStyle = alpha(palette.line, 0.55);
  ui.ctx.fillRect(Math.round(x), y, 1, h);
}

export type StripTone = "run" | "warn" | "danger";
/** What goes on now, in one line. */
export interface StripLine {
  readonly text: string;
  /** Behind it, bright: the time or the speed. */
  readonly value?: string;
  readonly tone?: StripTone;
  readonly icon?: KitIcon;
  /** 0 to 1. Without it there is no bar. */
  readonly progress?: number;
}
export const stripTone = (tone: StripTone = "run") =>
  tone === "danger"
    ? palette.red
    : tone === "warn"
      ? palette.gold
      : palette.green;
export const stripLineWidth = (ui: CanvasUI, line: StripLine, size = 14) =>
  (line.icon ? 20 : 0) +
  textWidth(ui, line.text, size) +
  (line.value ? 8 + textWidth(ui, line.value, size) : 0);
/** The words end at the right edge of `r`. A warning has its sign before them. */
export function drawStripLine(
  ui: CanvasUI,
  r: Rect,
  line: StripLine,
  size = 14,
) {
  const color = stripTone(line.tone),
    y = r.y + (r.h - size) / 2 - 1,
    value = line.value ? textWidth(ui, line.value, size) + 8 : 0,
    icon = line.icon ? 20 : 0,
    text = Math.min(textWidth(ui, line.text, size), r.w - value - icon),
    x = r.x + r.w - value - text;
  if (line.icon)
    drawIcon(
      ui,
      { x: x - 20, y: r.y + (r.h - 16) / 2 - 2, w: 16, h: 16 },
      line.icon,
      {
        color,
      },
    );
  drawText(ui, line.text, x, y, { size, color, width: text + 1, least: 11 });
  if (line.value)
    drawText(ui, line.value, r.x + r.w, y, { size, align: "right" });
}
/** The thin bar of a line: its whole length is the rule under the name. */
export function drawStripProgress(
  ui: CanvasUI,
  r: Rect,
  line: StripLine | undefined,
) {
  const c = ui.ctx,
    runs = line?.progress !== undefined && Number.isFinite(line.progress);
  // On the picture itself there is no rule: only the bar while something runs.
  if (ui.bare && !runs) return;
  c.fillStyle = alpha(palette.line, 0.45);
  c.fillRect(r.x, r.y + (r.h - 1) / 2, r.w, 1);
  if (!runs) return;
  c.fillStyle = stripTone(line!.tone);
  c.fillRect(r.x, r.y, r.w * Math.max(0, Math.min(1, line!.progress!)), r.h);
}
