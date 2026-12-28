import { healthColor } from "./eva-reserves";
import { overlaps, type Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import { drawSegments } from "./flight-readouts";
import { drawValueTag } from "./kit/display/hud";
import {
  drawMarker,
  drawMarkerLines,
  markerColors,
  markRange,
  type BearingMarker,
} from "./edge-markers";

/** Scanner disclosure in percent. A missing or negative value is unknown. */
export type TargetVitals = { hull?: number; shield?: number };
/** Centre as fractions of the viewport; size as a fraction of its height. */
export type TargetFrame = { x: number; y: number; size: number };
export type TargetTrack = { key?: string; x?: number; y?: number };
export type ReadTargetFrames = (
  tracks: readonly TargetTrack[],
) => readonly (TargetFrame | "gone" | undefined)[] | undefined;
export type TrackedMarker = BearingMarker & {
  key?: string;
  position?: { x: number; y: number };
  vitals?: TargetVitals;
};
export type FramedMarker = TrackedMarker & { frame: TargetFrame };

const rank = {
  sensor: -1,
  airlock: 0,
  salvage: 0,
  exit: 0,
  waypoint: 0,
  selection: 1,
  objective: 2,
  threat: 3,
  target: 4,
};
const MIN_SIDE = 26;
const EDGE = 6;
/** How far before a gate its way in lies at most. */
const ENTRY_M = 400;
const known = (v?: number): v is number =>
  v !== undefined && Number.isFinite(v) && v >= 0;

/** The very same place: a berth has its own, close to its station. */
const samePlace = (a: TrackedMarker, b: TrackedMarker) =>
  !!a.position &&
  !!b.position &&
  Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y) <= 5;
/** Each place says once how far it is: the star of the job for what is selected as well, and at a
 * gate the way in for both of them (#2848). */
function oneRange(markers: readonly TrackedMarker[]) {
  const star = markers.find((m) => m.kind === "objective"),
    chosen = markers.find((m) => m.kind === "selection"),
    entry =
      !!chosen?.key?.startsWith("space:gate:") &&
      markers.some(
        (m) =>
          m.kind === "waypoint" &&
          !!m.position &&
          !!chosen.position &&
          Math.hypot(
            m.position.x - chosen.position.x,
            m.position.y - chosen.position.y,
          ) <= ENTRY_M,
      ),
    both = !!star && !!chosen && samePlace(star, chosen);
  return markers.map((m) =>
    (m === chosen && (entry || both)) || (m === star && entry && both)
      ? { ...m, quiet: true }
      : m,
  );
}
/** Split markers between the object itself and the screen border. Each contact
 * is drawn once, in its most urgent role. */
export function resolveMarkers(
  markers: readonly TrackedMarker[],
  read: ReadTargetFrames | undefined,
  w: number,
  h: number,
) {
  const unique: TrackedMarker[] = [];
  for (const marker of markers) {
    const i = marker.key ? unique.findIndex((m) => m.key === marker.key) : -1;
    if (i < 0) unique.push(marker);
    else {
      const [low, high] =
        rank[marker.kind] > rank[unique[i].kind]
          ? [unique[i], marker]
          : [marker, unique[i]];
      unique[i] = {
        ...high,
        position: high.position ?? low.position,
        vitals: high.vitals ?? low.vitals,
        lines: high.lines ?? low.lines,
      };
    }
  }
  const shown = oneRange(unique);
  const frames = shown.length
    ? read?.(shown.map((m) => ({ key: m.key, ...m.position })))
    : undefined;
  const framed: FramedMarker[] = [],
    edge: TrackedMarker[] = [];
  shown.forEach((marker, i) => {
    const frame = frames?.[i];
    // The visible hull already tells the pilot where the contact is.
    if (frame === "gone" || (frame && marker.kind === "sensor")) return;
    if (frame) framed.push({ ...marker, frame });
    // At the edge the star says all of it.
    else if (
      marker.kind !== "selection" ||
      !shown.some((m) => m.kind === "objective" && samePlace(m, marker))
    )
      edge.push(marker);
  });
  // A waypoint dropped on a framed contact would only repeat its brackets.
  return {
    edge,
    framed: framed.filter(
      (m) =>
        m.kind !== "waypoint" ||
        !framed.some(
          (o) =>
            o !== m &&
            Math.hypot(
              (o.frame.x - m.frame.x) * w,
              (o.frame.y - m.frame.y) * h,
            ) < 14,
        ),
    ),
  };
}

/** Up to this side (px) brackets are a sign for a point, not a frame about something in the picture. */
const SMALL_FRAME = 60;
/** The star and the way point keep their place in the world while they can be read there. Under an
 * instrument they show their bearing at the edge instead, clear of it. */
export function moveCovered(
  w: number,
  h: number,
  framed: FramedMarker[],
  edge: TrackedMarker[],
  avoid: readonly Rect[],
) {
  for (let i = framed.length - 1; i >= 0; i--) {
    const mark = framed[i]!;
    if (mark.kind !== "objective" && mark.kind !== "waypoint") continue;
    const { box, label } = reticleLayout(w, h, mark.frame, 0),
      caption = {
        ...{ x: label.x - 40, y: label.y - 2, w: 80 },
        h: 20 * (1 + (mark.lines?.length ?? 0)),
      },
      point = { x: mark.frame.x * w - 1, y: mark.frame.y * h - 1, w: 2, h: 2 },
      parts = box.w > SMALL_FRAME ? [point] : [box, caption];
    if (!avoid.some((r) => parts.some((part) => overlaps(r, part)))) continue;
    framed.splice(i, 1);
    edge.push(mark);
  }
  // Where marks compete for a place the way point chooses first.
  const later = (m: TrackedMarker) => Number(m.kind !== "waypoint");
  edge.sort((a, b) => later(a) - later(b));
}

/** Square brackets in canvas pixels, with room for the bars and range. */
export function reticleLayout(
  w: number,
  h: number,
  frame: TargetFrame,
  rows: number,
  /** What is painted over the marks, such as the words at the helm. */
  over: readonly Rect[] = [],
) {
  const side = Math.max(MIN_SIDE, frame.size * h + 10),
    cx = frame.x * w,
    cy = frame.y * h;
  // A body wider than the view keeps its brackets at the view's border.
  const left = Math.max(EDGE, cx - side / 2),
    top = Math.max(EDGE, cy - side / 2),
    right = Math.min(w - EDGE, cx + side / 2),
    bottom = Math.min(h - EDGE, cy + side / 2);
  const box = {
    x: left,
    y: top,
    w: Math.max(0, right - left),
    h: Math.max(0, bottom - top),
  };
  const barWidth = Math.min(96, Math.max(54, box.w)),
    barsHeight = rows ? rows * 7 - 1 : 0;
  const center = (half: number) =>
    Math.max(EDGE + half, Math.min(w - EDGE - half, cx));
  // Bars above and range below. Each crosses to the other side when the view
  // ends there, and moves inside an object that fills the view.
  const below = box.y + box.h,
    textHeight = 16;
  let barsY = box.y - barsHeight - 6,
    labelY = below + 5;
  if (barsY < EDGE) {
    barsY = below + 7;
    labelY = barsY + barsHeight + 3;
    if (labelY + textHeight > h) {
      barsY = box.y + 8;
      labelY = below + 5;
      if (labelY + textHeight > h) labelY = below - 22;
    }
  } else if (labelY + textHeight > h) labelY = barsY - textHeight - 2;
  if (labelY < 0) labelY = below - 22;
  // The range stays readable: under a panel it goes to the other side.
  const free = (y: number) =>
    y >= EDGE &&
    y + textHeight <= h - EDGE &&
    !over.some(
      (r) =>
        r.x < center(36) + 36 &&
        r.x + r.w > center(36) - 36 &&
        r.y < y + textHeight + 2 &&
        r.y + r.h > y - 2,
    );
  if (!free(labelY))
    labelY =
      [Math.min(barsY, box.y) - textHeight - 4, box.y + 6].find(free) ?? labelY;
  return {
    box,
    bars: {
      x: center(barWidth / 2) - barWidth / 2,
      y: barsY,
      w: barWidth,
      h: barsHeight,
    },
    label: { x: center(36), y: labelY },
  };
}

export const hullTone = (percent: number) => healthColor(percent / 100);

/** Corner brackets around a visible object. Bars appear only for values the
 * scanner has disclosed. */
export function drawTargetReticle(
  ui: CanvasUI,
  marker: BearingMarker & { vitals?: TargetVitals },
  frame: TargetFrame,
  over: readonly Rect[] = [],
  width = ui.width,
  height = ui.height,
) {
  // An empty place in space: brackets would say that something is there.
  if (marker.kind === "exit")
    return drawMarker(ui, marker, frame.x * width, frame.y * height);
  const c = ui.ctx,
    color = markerColors[marker.kind];
  const { shield, hull } = marker.vitals ?? {};
  const bars = [
    ...(known(shield) ? [{ value: shield, color: palette.blue }] : []),
    ...(known(hull) ? [{ value: hull, color: hullTone(hull) }] : []),
  ];
  const at = reticleLayout(width, height, frame, bars.length, over);
  const { x, y, w, h } = at.box;
  // In its hangar or right over it: a frame around the whole picture points at nothing.
  if (w >= width - 2 * EDGE && h >= height - 2 * EDGE) return;
  const leg = Math.max(7, Math.min(22, Math.min(w, h) * 0.26));
  c.save();
  c.lineJoin = "miter";
  c.lineCap = "butt";
  c.beginPath();
  for (const [px, py, sx, sy] of [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x + w, y + h, -1, -1],
    [x, y + h, 1, -1],
  ]) {
    c.moveTo(px + sx * leg, py);
    c.lineTo(px, py);
    c.lineTo(px, py + sy * leg);
  }
  c.strokeStyle = "#020916";
  c.lineWidth = 5;
  c.stroke();
  c.strokeStyle = color;
  c.lineWidth = 2;
  c.stroke();
  c.restore();
  bars.forEach((bar, i) =>
    drawSegments(
      ui,
      { x: at.bars.x, y: at.bars.y + i * 7, w: at.bars.w, h: 5 },
      bar.value / 100,
      bar.color,
    ),
  );
  if (!marker.quiet)
    drawValueTag(ui, markRange(marker), at.label.x, at.label.y, color);
  const lines = marker.lines?.length ?? 0;
  if (lines)
    drawMarkerLines(
      ui,
      marker,
      Math.max(98, Math.min(width - 98, at.label.x)),
      // Above the brackets when there is no room left under the range.
      at.label.y + 20 * (lines + 1) > height
        ? Math.max(EDGE, at.box.y - 20 * lines - 6)
        : at.label.y + 20,
    );
}

export const reticleRevision = (
  markers: readonly FramedMarker[],
  w: number,
  h: number,
) =>
  markers
    .map(
      ({ frame }) =>
        Math.round(frame.x * w) +
        "," +
        Math.round(frame.y * h) +
        "," +
        Math.round(frame.size * h),
    )
    .join("|");
