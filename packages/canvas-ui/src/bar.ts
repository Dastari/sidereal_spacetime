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
import { alpha, drawText, textWidth } from "./kit/display/text";
import { slotTone, type SlotFeedback } from "./slot-grid";
import { palette, type CanvasUI } from "./toolkit";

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
  /** Seconds until it can be used again. */
  readonly wait?: number;
  /** The colour of its quality. */
  readonly tint?: string;
  readonly feedback?: SlotFeedback;
  readonly disabled?: boolean;
  /** A switch: smaller than what the hands hold. */
  readonly small?: boolean;
  /** Told beside it while the pointer is on it. */
  readonly tip?: { readonly title: string; readonly text?: string };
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

/** Paints the places centred in `r`, their keys on its lower edge. Returns what they take. */
export function drawBar(
  ui: CanvasUI,
  r: Rect,
  places: readonly BarPlace[],
  /** Below 1 the bar rests. */
  strength = 1,
): Rect | undefined {
  if (!places.length) return undefined;
  const c = ui.ctx,
    touch = ui.pointerType === "touch",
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
  // The shade stays in the room of the bar: whoever stands beside it is painted alone.
  const dim = Math.min(w, (r.w / 2 - 24) / 0.7);
  drawShade(
    ui,
    { ...taken, x: r.x + (r.w - dim) / 2, w: dim },
    0.62 * strength,
  );
  let left = taken.x;
  const ring = (x: number, radius: number, from: number, to: number) => {
    c.beginPath();
    c.arc(x, middle, radius, from, to);
    c.stroke();
  };
  places.forEach((place, i) => {
    if (i) left += before(place) * scale;
    const { id, on, empty, feedback, wait } = place,
      radius = radiusOf(place, touch) * scale,
      x = left + radius,
      held = ui.hover === id || ui.focus === id,
      off = (!!place.disabled && !wait) || feedback === "disabled",
      box = { x: x - radius, y: middle - radius, w: 2 * radius, h: 2 * radius };
    left += 2 * radius;
    c.save();
    c.globalAlpha *= strength * (off ? 0.45 : 1);
    const disc = c.createRadialGradient(x, middle, 0, x, middle, radius);
    disc.addColorStop(0, alpha(surface.panelTop, empty ? 0.5 : 0.9));
    disc.addColorStop(1, alpha(surface.panelBottom, empty ? 0.5 : 0.92));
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
            : (place.tint ?? (on ? palette.blue : colors.border));
    c.strokeStyle = color;
    c.lineWidth = held || on || feedback === "accept" ? 2.5 : 1.5;
    if (empty) {
      // Broken without relying on colour. A refused place is crossed out.
      c.setLineDash([radius * 0.32, radius * 0.2]);
      ring(x, radius - 1, 0, TURN);
      c.setLineDash([]);
    } else if (on && place.part !== undefined) {
      const mark = place.low ? palette.gold : palette.blue;
      c.strokeStyle = place.low
        ? alpha(palette.gold, 0.4)
        : alpha(palette.text, 0.22);
      c.lineWidth = 4;
      ring(x, radius - 2, 0, TURN);
      const end = Math.max(0, Math.min(1, place.part)) * TURN;
      if (end) {
        c.strokeStyle = alpha(mark, 0.25);
        c.lineWidth = 9;
        ring(x, radius - 2, -TURN / 4, end - TURN / 4);
        c.strokeStyle = mark;
        c.lineWidth = 4;
        ring(x, radius - 2, -TURN / 4, end - TURN / 4);
      }
    } else {
      if (on) {
        c.strokeStyle = alpha(color, 0.25);
        c.lineWidth = 8;
        ring(x, radius - 1, 0, TURN);
        c.strokeStyle = color;
        c.lineWidth = 2.5;
      }
      ring(x, radius - 1, 0, TURN);
    }
    if (feedback === "reject") {
      const d = radius * 0.7;
      c.beginPath();
      c.moveTo(x - d, middle + d);
      c.lineTo(x + d, middle - d);
      c.stroke();
    }
    c.save();
    if (wait) c.globalAlpha *= 0.3;
    if (place.picture) {
      const side = radius * 1.5;
      place.picture({
        ...{ x: x - side / 2, y: middle - side / 2 },
        ...{ w: side, h: side },
      });
    } else if (place.icon) {
      const side = empty ? 16 : radius * (place.small ? 1.15 : 1);
      drawIcon(
        ui,
        { x: x - side / 2, y: middle - side / 2, w: side, h: side },
        place.icon,
        { color: empty ? colors.border : on ? palette.text : palette.blue },
      );
    }
    c.restore();
    if (wait) {
      drawText(ui, String(wait), x, middle - 13, {
        ...{ size: 24, align: "center", width: 2 * radius },
      });
      ui.wake(250);
    }
    if ((place.count ?? 0) > 1) {
      const text = place.count! > 999 ? "999+" : String(place.count),
        half = textWidth(ui, text, 14) / 2 + 5,
        at = x + radius * 0.72;
      c.fillStyle = alpha(surface.scrim, 0.88);
      c.beginPath();
      c.ellipse(at, middle + radius * 0.68, half + 2, 10, 0, 0, TURN);
      c.fill();
      drawText(ui, text, at, middle + radius * 0.68 - 9, {
        ...{ size: 14, align: "center" },
      });
    }
    if (!touch) {
      const key = hintWidth(ui, place.hint, KEY + 3, true);
      // Its own shadow: a white floor would swallow the figure.
      c.fillStyle = alpha(surface.scrim, 0.84);
      c.beginPath();
      c.ellipse(x, middle + BIG + 11, key / 2 + 6, 9, 0, 0, TURN);
      c.fill();
      drawInputHint(ui, x - key / 2, middle + BIG + 3, place.hint, {
        ...{ size: KEY + 3, bare: true },
        color: on || held ? palette.text : palette.muted,
      });
    }
    c.restore();
    ui.hits.push({
      ...{ id, label: place.label, rect: box },
      ...{ disabled: place.disabled, action: place.action },
    });
    if (place.tip) drawTooltip(ui, id, place.tip, { side: "top" });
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
  drawShade(ui, { x, y: r.y, w, h: r.h }, 0.62);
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
