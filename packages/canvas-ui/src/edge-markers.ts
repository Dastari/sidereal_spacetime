import { uiTheme } from "@sidereal/ui/theme";
import { contactColor, drawContactMark, SENSOR_COLOR } from "./contact-marks";
import type { CanvasUI } from "./toolkit";
import { drawValueTag } from "./kit/display/hud";
import { nameText } from "./kit/display/text";
import type { Rect } from "./layout";

export type BearingMarker = {
  kind:
    | "sensor"
    | "waypoint"
    | "target"
    | "threat"
    | "selection"
    | "objective"
    | "airlock"
    | "salvage"
    | "exit";
  dx: number;
  dy: number;
  distance: number;
  /** A door or lift on the route. The job line shows the distance to the goal. */
  waypoint?: boolean;
  /** A name under the range, for a place that explains itself by it. */
  label?: string;
  /** What to do there, one short line each, under the range. */
  lines?: readonly string[];
  /** Something is wrong there: the mark turns red. */
  alert?: boolean;
  /** Another mark of the same place says how far it is. */
  quiet?: boolean;
};
const colorOf = (p: Pick<BearingMarker, "kind" | "alert">) =>
  p.alert ? markerColors.target : markerColors[p.kind];
/** What the player has selected, in the world and on the map. */
export const SELECTED_COLOR = "#64eaff";
export const markerColors = {
  sensor: SENSOR_COLOR,
  waypoint: "#ffc654",
  target: "#ff6779",
  threat: "#ff6779",
  selection: SELECTED_COLOR,
  objective: "#ca99ff",
  airlock: uiTheme.colors.signalGreen,
  salvage: "#ff9a4a",
  exit: uiTheme.colors.text,
};
/** Where the ship ends up when the pilot lets go now: a bar across its way with two arrows before it. */
export function exitBar(c: CanvasRenderingContext2D) {
  c.moveTo(-9, -7);
  c.lineTo(9, -7);
  for (const y of [-2, 4]) {
    c.moveTo(-6, y + 5);
    c.lineTo(0, y);
    c.lineTo(6, y + 5);
  }
}
/** The star of a task, as a path round the origin. */
export function objectiveStar(c: CanvasRenderingContext2D) {
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5,
      r = i % 2 ? 4.5 : 10;
    c.lineTo(Math.sin(a) * r, -Math.cos(a) * r);
  }
  c.closePath();
}
export function rangeLabel(m: number) {
  return m < 1000
    ? (m < 10 ? m.toFixed(1) : Math.round(m)) + " m"
    : m < 1e6
      ? (m / 1000).toFixed(1) + " km"
      : Math.round(m / 1000).toLocaleString("en") + " km";
}
/** At a way point whole metres, as in the card. */
export const markRange = (p: Pick<BearingMarker, "kind" | "distance">) =>
  p.kind === "waypoint" && p.distance < 10
    ? Math.round(p.distance) + " m"
    : rangeLabel(p.distance);
/** Half width, and the reach above and below, of a marker with its range. */
const HALF = 40,
  ABOVE = 20,
  BELOW = 24,
  NAME = 20,
  LINE_HALF = 92;
type Texts = Pick<BearingMarker, "label" | "lines" | "waypoint">;
const halfOf = (p: Texts) => (p.waypoint || p.lines?.length ? LINE_HALF : HALF);
const belowOf = (p: Texts) =>
  BELOW + NAME * ((p.label && !p.waypoint ? 1 : 0) + (p.lines?.length ?? 0));
/** Where a marker with its range is painted. */
export const markerBounds = ({
  x,
  y,
  ...texts
}: Texts & {
  x: number;
  y: number;
}): Rect => ({
  x: x - halfOf(texts),
  y: y - ABOVE,
  w: halfOf(texts) * 2,
  h: ABOVE + belowOf(texts),
});
const covers = (r: Rect, x: number, y: number, below: number, half: number) =>
  x + half > r.x &&
  x - half < r.x + r.w &&
  y + below > r.y &&
  y - ABOVE < r.y + r.h;
/** Over somebody who speaks: the mark goes up above their words, so that both can be read. */
export function aboveWords(
  mark: Texts & { x: number; y: number },
  words: readonly Rect[],
) {
  let { y } = mark;
  // Words may be stacked, so the lowest first.
  for (const r of [...words].sort((a, b) => b.y - a.y))
    if (covers(r, mark.x, y, belowOf(mark), halfOf(mark)))
      y = r.y - belowOf(mark) - 6;
  return y;
}
/** The nearest height at which a marker at `x` is clear of every panel, if there is one. */
function clearHeight(
  x: number,
  y: number,
  h: number,
  avoid: readonly Rect[],
  below: number,
  half: number,
) {
  if (!avoid.some((r) => covers(r, x, y, below, half))) return y;
  const free = avoid
    .flatMap((r) => [r.y - below - 6, r.y + r.h + ABOVE + 6])
    .filter(
      (at) =>
        at >= 24 &&
        at <= h - below &&
        !avoid.some((r) => covers(r, x, at, below, half)),
    );
  return free.length
    ? free.reduce((best, at) =>
        Math.abs(at - y) < Math.abs(best - y) ? at : best,
      )
    : undefined;
}
/** How far a marker steps aside where its column has no free height, the nearest first. */
const ASIDE = Array.from({ length: 21 }, (_, i) =>
    i ? 36 * Math.ceil(i / 2) * (i % 2 ? 1 : -1) : 0,
  ),
  /** Around the own ship. A mark rather goes so much farther than there. */
  MIDDLE = 84,
  OFF_MIDDLE = 200;
/** Intersect the projected bearing with the viewport and stagger coincident
 * labels. Markers stay clear of the instruments in `avoid`. */
export function edgeLayout<T extends BearingMarker>(
  w: number,
  h: number,
  points: readonly T[],
  avoid: readonly Rect[] = [],
) {
  const placed: (T & { x: number; y: number })[] = [];
  const a = w / 2 - 48,
    b = h / 2 - 32;
  if (a < 1 || b < 1) return placed;
  for (const p of points) {
    if (
      !Number.isFinite(p.dx + p.dy + p.distance) ||
      p.distance <= 0 ||
      (!p.dx && !p.dy)
    )
      continue;
    const below = belowOf(p),
      half = halfOf(p),
      apart = Math.max(below, ...placed.map(belowOf)) + ABOVE + 2;
    const beside = (q: Texts) => half + halfOf(q) + 8;
    const t = 1 / Math.max(Math.abs(p.dx) / a, Math.abs(p.dy) / b);
    let x = w / 2 + t * p.dx,
      y = h / 2 + t * p.dy;
    const side = Math.abs(p.dx) * b >= Math.abs(p.dy) * a;
    // At very small sizes the helm occupies the entire upper border.
    // Use the opening between the Menu/Exit buttons and the weapon strip.
    const narrowTop = w < 600 && y < 130;
    if (y < 130 && x < 488) {
      if (side) y = Math.min(h / 2, 144);
      else x = Math.min(w - 100, 488);
    }
    if (y < 64 && x > w - 132) y = 90;
    if (y > h - 225 && x < 285) x = Math.min(w / 2, 300);
    if (y > h - 115 && Math.abs(x - w / 2) < 288) y = Math.max(h / 2, h - 135);
    if (narrowTop) {
      if (h >= 460) y = 145;
      else {
        x = w - 47;
        y = 115;
      }
    }
    const inside = () => ({
        x: Math.max(half + 4, Math.min(w - half - 4, x)),
        y: Math.max(24, Math.min(h - below, y)),
      }),
      from = inside();
    for (
      let n = 0;
      n < placed.length &&
      placed.some(
        (q) => Math.abs(q.x - x) < beside(q) && Math.abs(q.y - y) < apart,
      );
      n++
    ) {
      if (side) y += y < h / 2 ? apart + 1 : -apart - 1;
      else x += (x < w / 2 ? 1 : -1) * (half * 2 + 10);
    }
    ({ x, y } = inside());
    const taken = [...avoid, ...placed.map(markerBounds)];
    // The free place nearest to the bearing, whether that is up, down or to the side.
    let best = Infinity;
    for (const step of ASIDE) {
      if (Math.abs(step) >= best) break;
      const at = from.x + step;
      if (at < half + 4 || at > w - half - 4) continue;
      const free = clearHeight(at, from.y, h, taken, below, half);
      if (free === undefined) continue;
      const middle = Math.hypot(at - w / 2, free - h / 2) < MIDDLE,
        far = Math.hypot(step, free - from.y) + (middle ? OFF_MIDDLE : 0);
      if (far >= best) continue;
      best = far;
      x = at;
      y = free;
    }
    placed.push({ ...p, x, y });
  }
  return placed;
}
export function drawMarker(
  ui: CanvasUI,
  p: BearingMarker,
  x: number,
  y: number,
) {
  if (p.kind === "sensor") {
    const hostile = !!p.alert;
    drawContactMark(
      ui.ctx,
      { kind: "ship", hostile },
      { x, y: y - 7 },
      { paper: "#020916" },
    );
    drawValueTag(ui, rangeLabel(p.distance), x, y + 6, contactColor(hostile));
    return;
  }
  const c = ui.ctx,
    color = colorOf(p);
  c.save();
  c.translate(x, y - 7);
  c.lineJoin = "round";
  c.beginPath();
  if (p.kind === "target") {
    c.arc(0, 0, 7, 0, 2 * Math.PI);
    for (let i = 0; i < 4; i++) {
      c.moveTo(4, 0);
      c.lineTo(11, 0);
      c.rotate(Math.PI / 2);
    }
  } else if (p.kind === "threat") {
    // A warning triangle.
    c.moveTo(0, -10);
    c.lineTo(10, 8);
    c.lineTo(-10, 8);
    c.closePath();
    c.moveTo(0, -3);
    c.lineTo(0, 2);
    c.moveTo(0, 4.5);
    c.lineTo(0, 5.5);
  } else if (p.kind === "selection") {
    for (let i = 0; i < 4; i++) {
      c.moveTo(3, 8);
      c.lineTo(8, 8);
      c.lineTo(8, 3);
      c.rotate(Math.PI / 2);
    }
    c.rect(-1, -1, 2, 2);
  } else if (p.kind === "objective") {
    objectiveStar(c);
  } else if (p.kind === "airlock") {
    // A doorway with its two leaves.
    c.rect(-8, -9, 16, 18);
    c.moveTo(0, -9);
    c.lineTo(0, 9);
    c.moveTo(-3.5, -1.5);
    c.lineTo(-3.5, 1.5);
    c.moveTo(3.5, -1.5);
    c.lineTo(3.5, 1.5);
  } else if (p.kind === "exit") {
    exitBar(c);
  } else if (p.kind === "salvage") {
    // A crate with a broken corner.
    c.moveTo(3, -8);
    c.lineTo(-8, -8);
    c.lineTo(-8, 8);
    c.lineTo(8, 8);
    c.lineTo(8, -3);
    c.lineTo(4, -2);
    c.closePath();
    c.moveTo(-8, 1);
    c.lineTo(8, 1);
  } else {
    c.moveTo(0, 10);
    c.bezierCurveTo(-20, -12, 20, -12, 0, 10);
    c.closePath();
    c.moveTo(2, -2);
    c.arc(0, -2, 2, 0, Math.PI * 2);
  }
  c.strokeStyle = "#020916";
  c.lineWidth = 5;
  c.stroke();
  c.strokeStyle = color;
  c.lineWidth = 2;
  c.stroke();
  c.restore();
  if (p.waypoint && p.label) {
    drawValueTag(ui, nameText(p.label), x, y + 6, color);
    return;
  }
  let row = y + 6;
  if (!p.quiet) {
    drawValueTag(ui, markRange(p), x, row, color);
    row += NAME;
  }
  // On a plate like the range: bare letters are lost on a light floor.
  if (p.label) {
    drawValueTag(ui, nameText(p.label), x, row, color);
    row += NAME;
  }
  drawMarkerLines(ui, p, x, row);
}
/** What to do at the place, under its range. */
export function drawMarkerLines(
  ui: CanvasUI,
  p: BearingMarker,
  x: number,
  y: number,
) {
  p.lines?.forEach((line, i) =>
    drawValueTag(
      ui,
      line,
      x,
      y + i * NAME,
      i ? uiTheme.colors.text : colorOf(p),
    ),
  );
}
