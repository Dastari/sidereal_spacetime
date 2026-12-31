import { panelFrameGeometry, uiTheme } from "@sidereal/ui/theme";
import { overlaps, type Rect } from "../../layout";
import { palette, type CanvasUI } from "../../toolkit";
import { builds } from "../../later-builds";
import { drawMeterBar } from "../charts/meters";
import { drawIcon, type KitIcon } from "./icon";
import { drawInputHint, hintWidth, type InputHint } from "./input-hint";
import { alpha, drawText, textWidth } from "./text";

const { colors, surface, frame } = uiTheme;

/** Dark without an edge under words that stand on the picture itself: they stay readable over a
 * bright floor or a planet, and nothing looks like a frame. Beside the edge of the screen it is half
 * of a round one, so it is darkest there and still ends round. */
export function drawShade(
  ui: CanvasUI,
  r: Rect,
  strength: number = uiTheme.open.strength,
) {
  const { ground } = uiTheme.open,
    /** Middle and radius along one side of the screen. */
    along = (from: number, long: number, screen: number, more: number) =>
      from < NEAR
        ? [0, (from + long) * 1.42 + more]
        : from + long > screen - NEAR
          ? [screen, (screen - from) * 1.42 + more]
          : [from + long / 2, long * 0.7 + more],
    [x = 0, rx = 1] = along(r.x, r.w, ui.width, 24),
    [y = 0, ry = 1] = along(r.y, r.h, ui.height, 18);
  // Behind all that stands there: the ground of one readout never dims the words of another.
  ui.ground((c) => {
    c.save();
    c.translate(x, y);
    c.scale(1, ry / rx);
    const fill = c.createRadialGradient(0, 0, 0, 0, 0, rx);
    for (const [at, part] of [
      [0, 1],
      [0.5, 0.82],
      [0.78, 0.3],
      [1, 0],
    ] as const)
      fill.addColorStop(at, alpha(ground, strength * part));
    c.globalCompositeOperation = "destination-over";
    c.fillStyle = fill;
    c.fillRect(-rx, -rx, 2 * rx, 2 * rx);
    c.restore();
  });
}
/** So close, it belongs to the edge of the screen. */
const NEAR = 34;

/** Words and signs straight on the picture: a soft dark under `r`, and a thin dark line around each. */
export function onPicture<T>(
  ui: CanvasUI,
  r: Rect | undefined,
  paint: () => T,
  strength?: number,
): T {
  if (r) drawShade(ui, r, strength);
  const before = ui.bare;
  ui.bare = true;
  try {
    return paint();
  } finally {
    ui.bare = before;
  }
}

/** Width of the warning edge on the left of a borderless plate. */
const SIGNAL_EDGE = 3;
/** True for a warning, danger or good accent; false for ordinary blue or neutral lines. */
function signalAccent(accent: string | undefined): boolean {
  if (!accent) return false;
  const base =
    accent.length > 7 && accent[0] === "#" ? accent.slice(0, 7) : accent;
  return (
    base !== colors.primary &&
    base !== colors.border &&
    base !== colors.text &&
    base !== colors.textSecondary &&
    base !== colors.textMuted
  );
}

/** Window frame for instruments over the game. It is painted every frame, so
 * it has the lit brackets of a window without their blur. */
export function drawPlate(
  ui: CanvasUI,
  r: Rect,
  options: {
    readonly accent?: string;
    /** Below 1 the scene shows through. */
    readonly opacity?: number;
    /** A readout lets clicks reach the world behind it. */
    readonly passive?: boolean;
  } = {},
) {
  if (!options.passive) ui.panels.push(r);
  const opacity = options.opacity ?? 0.9;
  const c = ui.ctx;
  const form = uiTheme.panel.form;
  // A theme without frames has none around its instruments either.
  if (form !== "frame" && builds.panel) {
    const ground = alpha(surface.panelTop, opacity);
    if (form === "fill") {
      c.save();
      c.fillStyle = ground;
      c.fillRect(r.x, r.y, r.w, r.h);
      if (signalAccent(options.accent) && r.w > 0 && r.h > 0) {
        c.fillStyle = options.accent!;
        c.fillRect(r.x, r.y, Math.min(SIGNAL_EDGE, r.w), r.h);
      }
      c.restore();
      return;
    }
    const accent = options.accent ?? palette.blue;
    return builds.panel(c, r, form, {
      ground,
      line: accent,
      path: () => {
        c.beginPath();
        c.rect(r.x, r.y, r.w, r.h);
      },
    });
  }
  const { outline, accents } = panelFrameGeometry(r.w, r.h);
  const accent = options.accent ?? palette.blue;
  c.save();
  // Blunt corners: see `CanvasUI.panel`.
  c.miterLimit = 2;
  c.beginPath();
  outline.forEach(([x, y], i) =>
    i ? c.lineTo(r.x + x, r.y + y) : c.moveTo(r.x + x, r.y + y),
  );
  c.closePath();
  const fill = c.createLinearGradient(0, r.y, 0, r.y + r.h);
  fill.addColorStop(0, alpha(surface.panelTop, opacity));
  fill.addColorStop(
    Math.min(0.6, 72 / Math.max(1, r.h)),
    alpha(surface.panel, opacity),
  );
  fill.addColorStop(1, alpha(surface.panelBottom, opacity));
  c.fillStyle = fill;
  c.fill();
  c.strokeStyle = alpha(palette.line, 0.8);
  c.lineWidth = frame.borderWidth;
  c.stroke();
  c.beginPath();
  for (const line of accents)
    line.forEach(([x, y], i) =>
      i ? c.lineTo(r.x + x, r.y + y) : c.moveTo(r.x + x, r.y + y),
    );
  // A wide faint line under the bright one stands in for the glow.
  c.strokeStyle = alpha(accent, 0.2);
  c.lineWidth = 6;
  c.stroke();
  c.strokeStyle = accent;
  c.lineWidth = frame.focusWidth;
  c.stroke();
  c.restore();
}

export interface Alarm {
  readonly icon: KitIcon;
  readonly text: string;
}
/** Where an alarm may stand: `x` is its middle, or its left or right end. */
export interface AlarmPlace {
  readonly x: number;
  readonly y: number;
  readonly from?: "left" | "right";
  /** The room for all of it: the words get a little smaller before they run over. */
  readonly most?: number;
}
const ALARM = 17,
  alarmSize = (ui: CanvasUI, { text }: Alarm, most = Infinity) =>
    [22, 20, 18].find(
      (at) => textWidth(ui, text, at) <= most - 2 * ALARM - 11,
    ) ?? 16;
export function alarmRect(ui: CanvasUI, alarm: Alarm, at: AlarmPlace): Rect {
  const w =
    2 * ALARM + 11 + textWidth(ui, alarm.text, alarmSize(ui, alarm, at.most));
  return {
    x: at.x - (at.from === "left" ? 0 : at.from === "right" ? w : w / 2),
    ...{ y: at.y, w, h: 2 * ALARM },
  };
}
/** The first place that nothing of `taken` covers, or `now` while that one is free, so that an alarm
 * does not jump. With none free it is the first. */
export function freeAlarmPlace(
  ui: CanvasUI,
  alarm: Alarm,
  places: readonly AlarmPlace[],
  taken: readonly Rect[],
  now = 0,
): number {
  const free = (at?: AlarmPlace) => {
    const r = at && alarmRect(ui, alarm, at);
    return !!r && !taken.some((t) => overlaps(t, r));
  };
  return free(places[now]) ? now : Math.max(0, places.findIndex(free));
}
/** What must be seen at once: a red disc with a sign, and large words. `strong` is the brighter half
 * of its slow beat. */
export function drawAlarm(
  ui: CanvasUI,
  at: AlarmPlace,
  alarm: Alarm,
  strong = true,
): Rect {
  const c = ui.ctx,
    radius = ALARM,
    size = alarmSize(ui, alarm, at.most),
    r = alarmRect(ui, alarm, at),
    middle = { x: r.x + radius, y: r.y + radius };
  onPicture(ui, r, () => {
    c.save();
    c.beginPath();
    c.arc(middle.x, middle.y, radius + 5, 0, Math.PI * 2);
    c.fillStyle = alpha(colors.signalRed, strong ? 0.4 : 0.15);
    c.fill();
    c.beginPath();
    c.arc(middle.x, middle.y, radius, 0, Math.PI * 2);
    c.fillStyle = colors.signalRed;
    c.fill();
    c.restore();
    drawIcon(
      ui,
      { x: middle.x - 11, y: middle.y - 11, w: 22, h: 22 },
      alarm.icon,
      { color: palette.text },
    );
    drawText(ui, alarm.text, r.x + 2 * radius + 11, middle.y - size / 2 - 1, {
      ...{ size, color: colors.signalRed },
    });
  });
  return r;
}

/** One short value over the scene, centred on `x`, on a dark chip so that it
 * reads over a bright hull. */
export function drawValueTag(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  color: string,
) {
  const w = textWidth(ui, text, 14) + 12;
  const c = ui.ctx;
  c.save();
  c.fillStyle = alpha(surface.panelBottom, 0.8);
  c.fillRect(x - w / 2, y - 2, w, 20);
  c.restore();
  drawText(ui, text, x - w / 2 + 6, y, { size: 14, color, width: w });
}

export interface Reading {
  readonly label: string;
  readonly icon: KitIcon;
  readonly value: string;
  readonly color: string;
  /** Left out for a plain number; NaN hatches the bar as unknown. */
  readonly fraction?: number;
}
/** Instruments in little room, filling `r`: icon, label, bar and value on one
 * line each, with the bars lined up. `under` puts the bar below its text, which
 * leaves room for two columns. */
export function drawReadings(
  ui: CanvasUI,
  r: Rect,
  readings: readonly Reading[],
  options: {
    readonly layout?: "line" | "under";
    readonly columns?: number;
    readonly gap?: number;
  } = {},
) {
  if (!readings.length) return;
  const under = options.layout === "under";
  const columns = options.columns ?? 1;
  const gap = options.gap ?? 14;
  const w = (r.w - gap * (columns - 1)) / columns;
  const h = r.h / Math.ceil(readings.length / columns);
  const line = under ? h - 8 : h;
  const size = Math.max(11, Math.min(15, Math.floor(line * 0.78)));
  const glyph = size + 2;
  const x = glyph + 6;
  const widest = (part: "label" | "value") =>
    Math.max(...readings.map((item) => textWidth(ui, item[part], size)));
  const values = Math.min(widest("value"), w * 0.6);
  const labels = Math.min(widest("label"), w - x - values - 8);
  const bar = w - x - labels - values - 20;
  readings.forEach((item, i) => {
    const left = r.x + (i % columns) * (w + gap);
    const y = r.y + Math.floor(i / columns) * h;
    const top = y + (line - size) / 2;
    const known = item.fraction === undefined || item.fraction >= 0;
    drawIcon(
      ui,
      { x: left, y: y + (line - glyph) / 2, w: glyph, h: glyph },
      item.icon,
      { color: item.color },
    );
    drawText(ui, item.label, left + x, top, {
      size,
      color: palette.muted,
      width: labels + 1,
    });
    drawText(ui, item.value, left + w, top, {
      size,
      align: "right",
      color: known ? palette.text : colors.textMuted,
      width: values + 1,
    });
    if (item.fraction === undefined || (!under && bar < 16)) return;
    drawMeterBar(
      ui,
      under
        ? { x: left, y: y + h - 7, w, h: 4 }
        : {
            x: left + x + labels + 10,
            y: Math.round(y + h / 2) - 3,
            w: bar,
            h: 6,
          },
      Math.max(0, Math.min(1, item.fraction)),
      item.color,
    );
  });
}

/** Key and what it does, on one line, for a prompt nobody has to click.
 * Returns its width. */
export function drawKeyPrompt(
  ui: CanvasUI,
  x: number,
  y: number,
  hint: InputHint,
  label: string,
  options: { readonly width?: number; readonly color?: string } = {},
) {
  const cap = drawInputHint(ui, x, y, hint, { size: 20 }) + 8;
  return (
    cap +
    drawText(ui, label, x + cap, y + 2, {
      size: 15,
      color: options.color ?? palette.text,
      width: options.width === undefined ? undefined : options.width - cap,
    })
  );
}
