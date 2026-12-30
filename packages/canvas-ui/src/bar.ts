import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "./layout";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import {
  drawInputHint,
  hintWidth,
  type InputHint,
} from "./kit/display/input-hint";
import { drawShade } from "./kit/display/hud";
import { drawTooltip } from "./kit/overlays/popover";
import {
  drawRingTimerArc,
  drawRingTimerLabel,
  sampleRingTimer,
  type RingTimer,
} from "./kit/display/ring-timer";
import { alpha, drawText, textWidth } from "./kit/display/text";
import { slotTone, type SlotFeedback } from "./slot-grid";
import { palette, type CanvasUI } from "./toolkit";

/** Compact status readout on a round cell (rounds loaded, tubes ready/total, capacitor share). */
export interface BarBadge {
  readonly text: string;
  readonly tone?: "normal" | "low" | "empty";
}

/** The bar of a wide screen: what the hands can do now, as rings of light. Nothing else stands in it,
 * so an empty or locked place shows only while the player arranges it. */
export interface BarPlace {
  readonly id: string;
  /** What the player hears and reads about it. */
  readonly label: string;
  readonly hint: InputHint;
  readonly icon?: KitIcon;
  /** A picture instead of a sign. */
  readonly picture?: (box: Rect) => void;
  /** Nothing lies there: a broken ring that takes something. */
  readonly empty?: boolean;
  /** In the hands, or set in advance. */
  readonly on?: boolean;
  /** What is left in the thing in the hands, as the ring around it. */
  readonly part?: number;
  readonly low?: boolean;
  readonly count?: number;
  /** Short figure shown in the lower rim of the cell (e.g. ammo, tubes, capacitor %). */
  readonly badge?: BarBadge;
  /** Upper warning stays visible with a timer and a lower supply badge. */
  readonly warning?: BarBadge;
  /** Legacy whole-seconds wait when no `timer` span is given. */
  readonly wait?: number;
  /** Server-derived recharge or reload span for the clockwise ring timer. */
  readonly timer?: RingTimer;
  /** Disable activation while `timer` is running; unlocks automatically when ready. */
  readonly lockWhileWaiting?: boolean;
  /** The colour of its quality. */
  readonly tint?: string;
  readonly feedback?: SlotFeedback;
  readonly disabled?: boolean;
  /** A switch: smaller than what the hands hold. */
  readonly small?: boolean;
  /** Told beside it while the pointer is on it. */
  readonly tip?: {
    readonly title: string;
    readonly text?: string;
    /** Replaces `text` while the ring timer is running (default: "READY IN X S"). */
    readonly waitPrefix?: boolean;
  };
  /** Begins another group. */
  readonly apart?: boolean;
  readonly action?: () => void;
}
const { colors, surface } = uiTheme,
  TURN = Math.PI * 2,
  SWITCH = 19,
  SWITCH_TOUCH = 23,
  SMALL = 26,
  BIG = 31,
  GAP = 13,
  APART = 20,
  KEY = 15;
/** A finger needs more of a switch than the pointer does. */
const radiusOf = (p: BarPlace, touch: boolean) =>
    p.small ? (touch ? SWITCH_TOUCH : SWITCH) : p.on ? BIG : SMALL,
  before = (p: BarPlace) => (p.apart ? APART + GAP : GAP),
  widthOf = (places: readonly BarPlace[], touch: boolean) =>
    places.reduce(
      (sum, p, i) => sum + 2 * radiusOf(p, touch) + (i ? before(p) : 0),
      0,
    );

/** Of so many places in two groups, one of them in the hands. */
export const barWidth = (places: number) =>
  places * 2 * SMALL + 2 * (BIG - SMALL) + (places - 1) * GAP + APART;

/** Draws the compact ammo / tubes / energy pill at the lower rim of a circular cell. */
export function drawBarBadge(
  ui: CanvasUI,
  cx: number,
  cy: number,
  maxW: number,
  badge: BarBadge,
) {
  const c = ui.ctx;
  const tone = badge.tone ?? "normal";
  const size = badge.text.length > 4 ? 10 : 11;
  const pip = tone === "low" ? 6 : 0;
  const textW = Math.min(maxW - 10 - pip, textWidth(ui, badge.text, size));
  const pillW = Math.max(22, Math.min(maxW, textW + 10 + pip));
  const pillH = 15;
  const px = cx - pillW / 2;
  const py = cy - pillH / 2;
  const color =
    tone === "empty"
      ? palette.red
      : tone === "low"
        ? palette.gold
        : palette.text;
  c.save();
  c.lineJoin = "round";
  c.fillStyle = alpha(surface.scrim, 0.9);
  c.beginPath();
  c.roundRect(px, py, pillW, pillH, pillH / 2);
  c.fill();
  c.strokeStyle =
    tone === "empty"
      ? palette.red
      : tone === "low"
        ? palette.gold
        : alpha(palette.line, 0.45);
  c.lineWidth = tone === "normal" ? 1 : 1.4;
  c.stroke();
  if (tone === "low") {
    // Small warning diamond beside the figure so low supply never depends on colour alone.
    const dx = px + 6.5;
    c.fillStyle = palette.gold;
    c.beginPath();
    c.moveTo(dx, cy - 3);
    c.lineTo(dx + 3, cy);
    c.lineTo(dx, cy + 3);
    c.lineTo(dx - 3, cy);
    c.closePath();
    c.fill();
  }
  c.restore();
  drawText(ui, badge.text, cx + pip / 2, py + 1.5, {
    size,
    least: 9,
    align: "center",
    width: pillW - 6 - pip,
    color,
  });
}

/** Paints the places centred in `r`, their keys on its lower edge. Each cell is its own
 * `CanvasUI.piece` with non-overlapping ink so a running ring timer repaints only that cell. */
export function drawBar(
  ui: CanvasUI,
  r: Rect,
  places: readonly BarPlace[],
  /** Below 1 the bar rests. */
  strength = 1,
): Rect | undefined {
  if (!places.length) return undefined;
  const touch = ui.pointerType === "touch",
    full = widthOf(places, touch),
    scale = Math.min(1, r.w / full),
    w = full * scale,
    // A finger has no keys, so the rings stand where those were.
    key = touch ? 0 : KEY + 5,
    middle = r.y + r.h - key - BIG,
    taken = {
      x: r.x + (r.w - w) / 2,
      y: middle - BIG,
      w,
      h: 2 * BIG + key,
    };
  let left = taken.x;
  const ring = (
    c: CanvasRenderingContext2D,
    x: number,
    radius: number,
    from: number,
    to: number,
  ) => {
    c.beginPath();
    c.arc(x, middle, radius, from, to);
    c.stroke();
  };
  // Keep every cell's soft shadow strictly inside half the gap so adjacent pieces never overlap.
  const haloPad = Math.max(2, Math.min(4, Math.floor((GAP * scale - 4) / 2)));
  places.forEach((place, i) => {
    if (i) left += before(place) * scale;
    const radius = radiusOf(place, touch) * scale,
      x = left + radius,
      box = { x: x - radius, y: middle - radius, w: 2 * radius, h: 2 * radius };
    left += 2 * radius;
    const drawCell = () => {
      const c = ui.ctx;
      const { id, on, empty, feedback, badge } = place;
      const timerState = sampleRingTimer(ui, id, place.timer);
      const waiting =
        timerState.phase === "waiting" || (!place.timer && !!place.wait);
      const locked = !!place.lockWhileWaiting && waiting;
      const disabled = !!place.disabled || locked;
      const held = ui.hover === id || ui.focus === id;
      const off = (disabled && !waiting) || feedback === "disabled";
      const outOfAmmo = (place.warning ?? badge)?.tone === "empty";
      const warning =
        place.warning?.tone === "low"
          ? palette.gold
          : place.warning
            ? palette.red
            : undefined;
      c.save();
      c.lineJoin = "round";
      c.globalAlpha *= strength * (off ? 0.45 : 1);
      // Local soft dark backing inside this cell's lane (keeps ink disjoint from neighbours).
      const shadeR = radius + haloPad;
      const shade = c.createRadialGradient(
        x,
        middle,
        radius * 0.4,
        x,
        middle,
        shadeR,
      );
      shade.addColorStop(0, alpha(uiTheme.open.ground, 0.56));
      shade.addColorStop(0.72, alpha(uiTheme.open.ground, 0.34));
      shade.addColorStop(1, alpha(uiTheme.open.ground, 0));
      c.fillStyle = shade;
      c.beginPath();
      c.arc(x, middle, shadeR, 0, TURN);
      c.fill();
      const disc = c.createRadialGradient(x, middle, 0, x, middle, radius);
      disc.addColorStop(0, alpha(surface.panelTop, empty ? 0.5 : 0.9));
      disc.addColorStop(
        1,
        warning
          ? alpha(warning, 0.55)
          : alpha(surface.panelBottom, empty ? 0.5 : 0.92),
      );
      c.fillStyle = disc;
      c.beginPath();
      c.arc(x, middle, radius, 0, TURN);
      c.fill();
      const color =
        feedback === "reject"
          ? slotTone.reject
          : feedback === "accept"
            ? slotTone.accept
            : held
              ? palette.text
              : outOfAmmo
                ? palette.red
                : (warning ??
                  place.tint ??
                  (on ? palette.blue : colors.border));
      c.strokeStyle = color;
      c.lineWidth = held || on || feedback === "accept" ? 2.5 : 1.5;
      if (empty || (outOfAmmo && timerState.phase !== "waiting")) {
        // Broken ring without relying on colour. A refused place is crossed out.
        c.setLineDash([radius * 0.32, radius * 0.2]);
        ring(c, x, radius - 1, 0, TURN);
        c.setLineDash([]);
      } else if (timerState.phase === "waiting") {
        // Ring timer replaces the static border while recharging.
        drawRingTimerArc(ui, x, middle, radius, timerState);
      } else if (on && place.part !== undefined) {
        const mark = place.low ? palette.gold : palette.blue;
        c.strokeStyle = place.low
          ? alpha(palette.gold, 0.4)
          : alpha(palette.text, 0.22);
        c.lineWidth = 4;
        ring(c, x, radius - 2, 0, TURN);
        const end = Math.max(0, Math.min(1, place.part)) * TURN;
        if (end) {
          c.strokeStyle = alpha(mark, 0.25);
          c.lineWidth = 9;
          ring(c, x, radius - 2, -TURN / 4, end - TURN / 4);
          c.strokeStyle = mark;
          c.lineWidth = 4;
          ring(c, x, radius - 2, -TURN / 4, end - TURN / 4);
        }
      } else {
        if (on) {
          c.strokeStyle = alpha(color, 0.25);
          c.lineWidth = 8;
          ring(c, x, radius - 1, 0, TURN);
          c.strokeStyle = color;
          c.lineWidth = 2.5;
        }
        ring(c, x, radius - 1, 0, TURN);
      }
      if (timerState.phase === "done")
        drawRingTimerArc(ui, x, middle, radius, timerState);
      if (feedback === "reject") {
        const d = radius * 0.7;
        c.beginPath();
        c.moveTo(x - d, middle + d);
        c.lineTo(x + d, middle - d);
        c.stroke();
      }
      const iconY = badge && !warning ? middle - radius * 0.18 : middle;
      c.save();
      if (waiting) c.globalAlpha *= 0.26;
      else if (outOfAmmo) c.globalAlpha *= 0.48;
      if (place.picture) {
        const side = radius * (badge ? 1.25 : 1.5);
        place.picture({
          ...{ x: x - side / 2, y: iconY - side / 2 },
          ...{ w: side, h: side },
        });
      } else if (place.icon) {
        const side = empty
          ? 16
          : radius * (place.small ? 1.15 : badge ? 0.8 : 1);
        drawIcon(
          ui,
          { x: x - side / 2, y: iconY - side / 2, w: side, h: side },
          place.icon,
          {
            color: empty
              ? colors.border
              : outOfAmmo
                ? palette.red
                : on
                  ? palette.text
                  : palette.blue,
          },
        );
      }
      c.restore();
      if (timerState.phase === "waiting") {
        drawRingTimerLabel(ui, x, middle, radius, timerState, {
          yOffset: badge && !warning ? -radius * 0.18 : 0,
        });
        ui.wake(timerState.wakeMs);
      } else if (timerState.phase === "done") {
        ui.wake(timerState.wakeMs);
      } else if (!place.timer && place.wait) {
        drawText(ui, String(place.wait), x, middle - 13, {
          ...{ size: 24, align: "center", width: 2 * radius },
        });
        ui.wake(250);
      }
      if (place.warning)
        drawBarBadge(
          ui,
          x,
          middle - radius * 0.72,
          2 * radius - 2,
          place.warning,
        );
      if (badge) {
        drawBarBadge(
          ui,
          x,
          middle + radius * (warning ? 0.72 : 0.62),
          2 * radius - 2,
          badge,
        );
      } else if ((place.count ?? 0) > 1) {
        const text = place.count! > 999 ? "999+" : String(place.count),
          half = textWidth(ui, text, 14) / 2 + 5,
          at = Math.min(x + radius * 0.72, x + radius + haloPad - half - 2);
        c.fillStyle = alpha(surface.scrim, 0.88);
        c.beginPath();
        c.ellipse(at, middle + radius * 0.68, half + 2, 10, 0, 0, TURN);
        c.fill();
        drawText(ui, text, at, middle + radius * 0.68 - 9, {
          ...{ size: 14, align: "center" },
        });
      }
      if (!touch) {
        const keyW = hintWidth(ui, place.hint, KEY + 3, true);
        const pillHalf = Math.min(radius + haloPad - 1, keyW / 2 + 6);
        // Its own shadow: a white floor would swallow the figure.
        c.fillStyle = alpha(surface.scrim, 0.5);
        c.beginPath();
        c.ellipse(x, middle + BIG + 11, pillHalf, 9, 0, 0, TURN);
        c.fill();
        drawInputHint(ui, x - keyW / 2, middle + BIG + 3, place.hint, {
          ...{ size: KEY + 3, bare: true },
          color: on || held ? palette.text : palette.muted,
        });
      }
      c.restore();
      const label =
        timerState.phase === "waiting" &&
        !place.label.includes(timerState.readyIn)
          ? `${place.label} · ${timerState.readyIn}`
          : place.label;
      ui.hits.push({
        ...{ id, label, rect: box },
        ...{ disabled, action: locked ? undefined : place.action },
      });
      if (place.tip) {
        const tipText =
          timerState.phase === "waiting"
            ? place.tip.waitPrefix && place.tip.text
              ? `${timerState.readyIn} · ${place.tip.text}`
              : timerState.readyIn
            : place.tip.text;
        drawTooltip(
          ui,
          id,
          { title: place.tip.title, text: tipText },
          { side: "top" },
        );
      }
    };
    ui.piece(`bar-cell-${place.id}`, drawCell);
  });
  return taken;
}

export interface BarTitle {
  /** The figure one looks for: the rounds in the gun. */
  readonly count?: string;
  readonly name: string;
  readonly rest?: string;
  readonly low?: boolean;
  /** The colour of `rest`, where it says more than that little is left. */
  readonly tone?: string;
  /** What must be known before that, such as a missile on its way. */
  readonly news?: { readonly text: string; readonly color: string };
}
/** One line over the bar about what is in the hands, centred in `r`. */
export function drawBarTitle(
  ui: CanvasUI,
  r: Rect,
  title: BarTitle,
  strength = 1,
) {
  if (strength <= 0) return;
  const parts = [
    ...(title.count
      ? [
          {
            text: title.count,
            size: 22,
            color: title.low ? palette.gold : palette.text,
          },
        ]
      : []),
    { text: title.name, size: 16, color: palette.text },
    ...(title.rest
      ? [
          {
            text: title.rest,
            size: 14,
            color: title.tone ?? (title.low ? palette.gold : palette.muted),
          },
        ]
      : []),
    ...(title.news ? [{ ...title.news, size: 16 }] : []),
  ].map((p) => ({ ...p, w: textWidth(ui, p.text, p.size) }));
  const w = parts.reduce((sum, p, i) => sum + p.w + (i ? 11 : 0), 0),
    low = r.y + r.h - 4;
  let x = r.x + (r.w - w) / 2;
  ui.ctx.save();
  ui.ctx.globalAlpha *= strength;
  // Keep the title backing strictly inside `r` so it never overlaps the bar cells below `r.y + r.h`.
  const sx = x - 18,
    sw = w + 36,
    cx = sx + sw / 2,
    cy = r.y + r.h / 2,
    rx = Math.max(1, sw / 2),
    ry = Math.max(1, r.h / 2);
  ui.ctx.save();
  ui.ctx.translate(cx, cy);
  ui.ctx.scale(1, ry / rx);
  const fill = ui.ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  fill.addColorStop(0, alpha(uiTheme.open.ground, 0.62));
  fill.addColorStop(0.55, alpha(uiTheme.open.ground, 0.48));
  fill.addColorStop(1, alpha(uiTheme.open.ground, 0));
  ui.ctx.globalCompositeOperation = "destination-over";
  ui.ctx.fillStyle = fill;
  ui.ctx.fillRect(-rx, -rx, 2 * rx, 2 * rx);
  ui.ctx.restore();
  for (const { text, size, color, w } of parts) {
    drawText(ui, text, x, low - size, { size, color });
    x += w + 11;
  }
  ui.ctx.restore();
}

/** A bar where nothing happens steps back, and returns at once when something does. */
export const REST = { afterMs: 6000, fadeMs: 400, strength: 0.65 } as const;
export function createRest() {
  let last = "",
    since = -Infinity;
  /** How strong the bar stands now, and in how many ms that changes again. */
  return (now: number, sign: string, busy: boolean, still = false) => {
    if (busy || sign !== last) {
      last = sign;
      since = now;
    }
    const over = now - since - REST.afterMs;
    if (over < 0) return { strength: 1, next: busy ? undefined : -over };
    const part = still ? 1 : Math.min(1, over / REST.fadeMs);
    return {
      strength: 1 - (1 - REST.strength) * part,
      next: part < 1 ? 60 : undefined,
    };
  };
}
