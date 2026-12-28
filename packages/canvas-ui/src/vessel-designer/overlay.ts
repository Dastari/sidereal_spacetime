import {
  alpha,
  clampLines,
  drawText,
  textWidth,
  toneColor,
} from "../kit/display/text";
import { drawIcon } from "../kit/display/icon";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";
import { uiTheme } from "@sidereal/ui/theme";

type Point = { readonly x: number; readonly y: number };
/** Metres on the plan, and up from the deck, to a point on the picture. */
export type PlanProjection = (
  x: number,
  y: number,
  z: number,
) => Point | undefined;
/** A piece on the plan as a box, or an extruded polygon when `polygon` is given. */
export interface DesignerBox {
  readonly rect: readonly [number, number, number, number];
  /** Metres above the deck. */
  readonly z: readonly [number, number];
  /** Optional closed 2D footprint vertices on the plan (e.g. slope or arc hull tile). */
  readonly polygon?: readonly (readonly [number, number])[];
  /** The floor before it, where one stands to use it. */
  readonly front?: {
    readonly rect: readonly [number, number, number, number];
    /** From there to the piece, along the plan. */
    readonly toward: readonly [number, number];
  };
}
/** The border of the hull plan, in whole tiles. */
export interface DesignerPlan {
  readonly rect: DesignerBox["rect"];
  /** Its size: "PLAN S: 18 × 12 m". */
  readonly label: string;
  /** The piece in the hand crosses the border. */
  readonly crossed?: boolean;
  /** Tiles of the ship, which hide the ground behind them. */
  readonly solid: readonly DesignerBox["rect"][];
  readonly solidM: number;
}
export interface DesignerFiringArc {
  readonly at: readonly [number, number];
  readonly z: number;
  readonly radiusM: number;
  readonly arcDeg: number;
  readonly freePercent: number;
  readonly rays: readonly {
    readonly angleRad: number;
    readonly blockedAtM: number | null;
  }[];
}
/** A place where a line meets the part in the hand or the chosen one. */
export interface DesignerConnection {
  readonly at: readonly [number, number];
  readonly z: number;
  /** "Coolant" */
  readonly label: string;
  readonly color: string;
}
export interface DesignerWorldProps {
  readonly project: PlanProjection;
  /** The ground the hull plan gives, and the ship that stands on it. */
  readonly plan?: DesignerPlan;
  /** The line between the two sides, while both are built at once. */
  readonly middle?: readonly [
    readonly [number, number],
    readonly [number, number],
  ];
  /** Squares of the floor, shown while a piece is placed. */
  readonly floors?: readonly DesignerBox["rect"][];
  readonly hovered?: DesignerBox;
  readonly selected?: DesignerBox;
  /** Firing arc of a held or selected side gun (#1055). */
  readonly firingArc?: DesignerFiringArc;
  /** Connection points of that part, or of the one in the hand. */
  readonly connections?: readonly DesignerConnection[];
  /** What the hand holds now; `why` says what is in the way. */
  readonly held?: {
    readonly boxes: readonly DesignerBox[];
    readonly label: string;
    readonly why?: string;
  };
  /** Pieces that the one in the hand can replace, or free hull side slots. */
  readonly places?: readonly DesignerBox[];
  /** The ship shows the real thing in the hand, so its box stays empty. */
  readonly modelled?: boolean;
  /** Where the held piece came from. */
  readonly from?: DesignerBox;
}

/** Everything the designer draws over the ship itself. */
export function drawDesignerWorld(
  ui: CanvasUI,
  area: Rect,
  p: DesignerWorldProps,
  /** The part that no panel covers. */
  free: Rect = area,
) {
  const c = ui.ctx;
  const path = (points: readonly (Point | undefined)[], close = true) => {
    if (points.some((q) => !q)) return false;
    c.beginPath();
    (points as Point[]).forEach((q, i) =>
      i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y),
    );
    if (close) c.closePath();
    return true;
  };
  const ring = ([x0, y0, x1, y1]: DesignerBox["rect"], z: number) => [
    p.project(x0, y0, z),
    p.project(x1, y0, z),
    p.project(x1, y1, z),
    p.project(x0, y1, z),
  ];
  const ringOf = (b: DesignerBox, z: number) =>
    b.polygon && b.polygon.length >= 3
      ? b.polygon.map(([x, y]) => p.project(x, y, z))
      : ring(b.rect, z);
  const box = (b: DesignerBox, color: string, fill: number) => {
    const low = ringOf(b, b.z[0]),
      high = ringOf(b, b.z[1]),
      count = low.length;
    c.lineJoin = "round";
    c.lineWidth = 1.5;
    c.strokeStyle = alpha(color, 0.75);
    c.fillStyle = alpha(color, fill * 0.45);
    for (let i = 0; i < count; i++) {
      const n = (i + 1) % count;
      if (!path([low[i], low[n], high[n], high[i]])) continue;
      c.fill();
      c.stroke();
    }
    c.lineWidth = 2.5;
    c.strokeStyle = color;
    c.fillStyle = alpha(color, fill);
    for (const face of [low, high])
      if (path(face)) {
        c.fill();
        c.stroke();
      }
  };
  /** Two steps towards the piece, on the floor. */
  const front = (
    { rect, toward: [dx, dy] }: NonNullable<DesignerBox["front"]>,
    color: string,
  ) => {
    if (path(ring(rect, 0.03))) {
      c.setLineDash([5, 4]);
      c.lineWidth = 1.5;
      c.strokeStyle = alpha(color, 0.9);
      c.fillStyle = alpha(color, 0.16);
      c.fill();
      c.stroke();
      c.setLineDash([]);
    }
    const [x, y] = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
    c.lineWidth = 3;
    c.strokeStyle = color;
    for (const step of [-0.12, 0.08]) {
      const at = (along: number, across: number) =>
        p.project(
          x + dx * (step + along) - dy * across,
          y + dy * (step + along) + dx * across,
          0.03,
        );
      if (path([at(0, -0.16), at(0.13, 0), at(0, 0.16)], false)) c.stroke();
    }
  };
  /** Drawn before all else, because the ship then wipes away what stands behind it. */
  const ground = ({ rect, crossed, solid, solidM }: DesignerPlan) => {
    const [x0, y0, x1, y1] = rect,
      color = crossed ? toneColor("danger") : palette.gold;
    // Tile by tile: a line of which one end is off the picture still shows.
    const lines = (all: readonly (readonly [number, number, 0 | 1])[]) => {
      c.beginPath();
      for (const [x, y, along] of all) {
        const from = p.project(x, y, 0),
          to = p.project(x + 1 - along, y + along, 0);
        if (!from || !to) continue;
        c.moveTo(from.x, from.y);
        c.lineTo(to.x, to.y);
      }
      c.stroke();
    };
    const inner: [number, number, 0 | 1][] = [],
      edge: [number, number, 0 | 1][] = [];
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y < y1; y++)
        (x === x0 || x === x1 ? edge : inner).push([x, y, 1]);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x < x1; x++)
        (y === y0 || y === y1 ? edge : inner).push([x, y, 0]);
    c.lineCap = "round";
    c.lineWidth = 1;
    c.strokeStyle = alpha(crossed ? color : palette.text, 0.16);
    lines(inner);
    c.lineWidth = 8;
    c.strokeStyle = alpha(color, 0.2);
    lines(edge);
    c.lineWidth = 3;
    c.strokeStyle = color;
    lines(edge);
    c.save();
    c.globalCompositeOperation = "destination-out";
    c.fillStyle = "#000";
    c.beginPath();
    for (const tile of solid) {
      const low = ring(tile, 0),
        high = ring(tile, solidM);
      for (const face of [
        ...[low, high],
        ...low.map((_, i) => {
          const n = (i + 1) % 4;
          return [low[i], low[n], high[n], high[i]];
        }),
      ]) {
        if (face.some((q) => !q)) continue;
        // All the same way round, so that no two of them open a hole.
        const f = face as Point[],
          turn = f.reduce((sum, q, i) => {
            const n = f[(i + 1) % 4]!;
            return sum + q.x * n.y - n.x * q.y;
          }, 0);
        (turn < 0 ? [...f].reverse() : f).forEach((q, i) =>
          i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y),
        );
        c.closePath();
      }
    }
    c.fill();
    c.restore();
  };
  /** The size of the plan, above the tiles that lie on it. */
  const planLabel = ({ rect, label, crossed }: DesignerPlan) => {
    // While a piece crosses the border, its own reason says how big the plan is.
    if (crossed) return;
    // At the corner that is nearest to the viewer, where nothing sticks out over it.
    // The bar of the piece in the hand stands at the foot of the picture.
    const bottom = free.y + free.h - (p.held ? 90 : 0),
      color = palette.gold,
      near = ring(rect, 0)
        .filter((q) => !!q)
        .sort((a, b) => b.y - a.y),
      seen =
        near.find(
          (q) =>
            q.x > free.x &&
            q.x < free.x + free.w &&
            q.y > free.y &&
            q.y < bottom - 44,
        ) ?? near[0];
    if (!seen) return;
    const size = 15,
      w = textWidth(ui, label, size) + 24,
      x = Math.max(
        free.x + 8,
        Math.min(free.x + free.w - w - 8, seen.x - w / 2),
      ),
      y = Math.max(free.y + 8, Math.min(bottom - 36, seen.y + 14));
    c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.9);
    c.strokeStyle = color;
    c.lineWidth = 1.5;
    c.beginPath();
    c.roundRect(x, y, w, 28, 5);
    c.fill();
    c.stroke();
    drawText(ui, label, x + 12, y + 6, { size, color });
  };
  c.save();
  c.beginPath();
  c.rect(area.x, area.y, area.w, area.h);
  c.clip();
  if (p.plan) ground(p.plan);
  if (p.middle) {
    const ends = p.middle.map(([x, y]) => p.project(x, y, 0.03));
    if (path(ends, false)) {
      c.setLineDash([10, 7]);
      c.lineWidth = 2;
      c.strokeStyle = alpha(palette.gold, 0.8);
      c.stroke();
      c.setLineDash([]);
    }
  }
  c.lineWidth = 1;
  c.strokeStyle = alpha(palette.blue, 0.28);
  for (const square of p.floors ?? []) if (path(ring(square, 0.02))) c.stroke();
  if (p.from) {
    c.setLineDash([7, 5]);
    c.lineWidth = 2;
    c.strokeStyle = palette.gold;
    if (path(ring(p.from.rect, 0.03))) c.stroke();
    c.setLineDash([]);
  }
  if (p.hovered) box(p.hovered, palette.text, 0.06);
  if (p.selected) box(p.selected, palette.blue, 0.2);
  for (const place of p.places ?? []) box(place, palette.green, 0.2);
  if (p.firingArc && p.firingArc.rays.length >= 2) {
    const arc = p.firingArc;
    const origin = p.project(arc.at[0], arc.at[1], arc.z);
    if (origin) {
      const tipOf = (ray: (typeof arc.rays)[number]) => {
        const dist =
          ray.blockedAtM === null
            ? arc.radiusM
            : Math.min(arc.radiusM, ray.blockedAtM);
        return p.project(
          arc.at[0] + Math.cos(ray.angleRad) * dist,
          arc.at[1] + Math.sin(ray.angleRad) * dist,
          arc.z,
        );
      };
      for (let i = 0; i < arc.rays.length - 1; i++) {
        const r0 = arc.rays[i]!,
          r1 = arc.rays[i + 1]!;
        const p0 = tipOf(r0),
          p1 = tipOf(r1);
        if (!p0 || !p1) continue;
        const blocked = r0.blockedAtM !== null || r1.blockedAtM !== null;
        c.fillStyle = alpha(blocked ? palette.red : palette.green, 0.2);
        c.beginPath();
        c.moveTo(origin.x, origin.y);
        c.lineTo(p0.x, p0.y);
        c.lineTo(p1.x, p1.y);
        c.closePath();
        c.fill();
      }
      // Draw boundary edges and blocked ray ticks
      const first = tipOf(arc.rays[0]!),
        last = tipOf(arc.rays[arc.rays.length - 1]!);
      c.lineWidth = 1.75;
      c.strokeStyle = alpha(palette.green, 0.85);
      if (first) {
        c.beginPath();
        c.moveTo(origin.x, origin.y);
        c.lineTo(first.x, first.y);
        c.stroke();
      }
      if (last) {
        c.beginPath();
        c.moveTo(origin.x, origin.y);
        c.lineTo(last.x, last.y);
        c.stroke();
      }
      const mid = arc.rays[Math.floor(arc.rays.length / 2)]!;
      const midPt = tipOf(mid);
      if (midPt) {
        const half = Math.round(arc.arcDeg / 2);
        const label = `Firing arc: ${arc.freePercent}% free (±${half}°)`;
        const badgeColor =
          arc.freePercent >= 95
            ? palette.green
            : arc.freePercent >= 50
              ? palette.gold
              : palette.red;
        const size = 13,
          w = Math.min(free.w - 16, textWidth(ui, label, size) + 20),
          bx = Math.max(
            free.x + 8,
            Math.min(free.x + free.w - 8 - w, midPt.x - w / 2),
          ),
          by = Math.max(
            area.y + 8,
            Math.min(area.y + area.h - 44, midPt.y - 14),
          );
        c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.92);
        c.strokeStyle = badgeColor;
        c.lineWidth = 1.25;
        c.beginPath();
        c.roundRect(bx, by, w, 26, 4);
        c.fill();
        c.stroke();
        drawText(ui, label, bx + 10, by + 6, { size, color: badgeColor });
      }
    }
  }
  // Each point with its name in a row above, so that points close together can still be read.
  const points = (p.connections ?? []).flatMap((point) => {
    const at = p.project(point.at[0], point.at[1], point.z);
    return at ? [{ ...point, dot: at }] : [];
  });
  if (p.plan) planLabel(p.plan);
  if (points.length) {
    points.sort((a, b) => a.dot.x - b.dot.x);
    const size = 13,
      widths = points.map(({ label }) => textWidth(ui, label, size) + 14),
      row = widths.reduce((sum, w) => sum + w + 6, -6),
      middle = points.reduce((sum, q) => sum + q.dot.x, 0) / points.length,
      top = Math.max(
        free.y + 8,
        Math.min(...points.map(({ dot }) => dot.y)) - 74,
      );
    let x = Math.max(
      free.x + 8,
      Math.min(free.x + free.w - row - 8, middle - row / 2),
    );
    points.forEach(({ dot, label, color }, i) => {
      const w = widths[i]!;
      c.lineWidth = 1.5;
      c.strokeStyle = alpha(color, 0.9);
      if (path([{ x: x + w / 2, y: top + 24 }, dot], false)) c.stroke();
      c.fillStyle = color;
      c.beginPath();
      c.arc(dot.x, dot.y, 5, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.92);
      c.beginPath();
      c.roundRect(x, top, w, 24, 4);
      c.fill();
      c.stroke();
      drawText(ui, label, x + 7, top + 5, { size, color });
      x += w + 6;
    });
  }
  const held = p.held;
  if (held?.boxes.length) {
    const color = toneColor(held.why ? "danger" : "success");
    for (const b of held.boxes) {
      if (b.front) front(b.front, color);
      box(b, color, p.modelled ? 0.05 : 0.28);
    }
    const corners = held.boxes
      .flatMap((b) => ringOf(b, b.z[0]))
      .filter((q) => !!q);
    if (corners.length) {
      const text = held.why ?? held.label,
        size = 16,
        most = free.w - 16,
        // A long reason goes on in more lines: the panels beside the plan would hide its end.
        { lines } = clampLines(ui, text, most - 46, 3, size),
        w = Math.min(
          most,
          Math.max(...lines.map((l) => textWidth(ui, l, size))) + 46,
        ),
        h = 14 + lines.length * 20,
        middle = corners.reduce((sum, q) => sum + q.x, 0) / corners.length,
        x = Math.max(
          free.x + 8,
          Math.min(free.x + free.w - 8 - w, middle - w / 2),
        ),
        y = Math.min(
          area.y + area.h - 96 - h,
          Math.max(...corners.map((q) => q.y)) + 16,
        );
      c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.94);
      c.strokeStyle = color;
      c.lineWidth = 1.5;
      c.beginPath();
      c.roundRect(x, y, w, h, 5);
      c.fill();
      c.stroke();
      // Colour is never the only sign.
      drawIcon(
        ui,
        { x: x + 11, y: y + 9, w: 16, h: 16 },
        held.why ? "warning" : "check",
        { color },
      );
      lines.forEach((line, i) =>
        drawText(ui, line, x + 35, y + 8 + i * 20, { size, color }),
      );
    }
  }
  c.restore();
}
