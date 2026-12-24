import { alpha, drawText, textWidth, toneColor } from "../kit/display/text";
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
/** A piece on the plan as a box. */
export interface DesignerBox {
  readonly rect: readonly [number, number, number, number];
  /** Metres above the deck. */
  readonly z: readonly [number, number];
}
export interface DesignerWorldProps {
  readonly project: PlanProjection;
  /** Rooms whose floor shows the squares of the grid. */
  readonly floors?: readonly DesignerBox["rect"][];
  readonly hovered?: DesignerBox;
  readonly selected?: DesignerBox;
  /** What the hand holds now; `why` says what is in the way. */
  readonly held?: {
    readonly boxes: readonly DesignerBox[];
    readonly label: string;
    readonly why?: string;
  };
  /** Where the held piece came from. */
  readonly from?: DesignerBox;
}

/** Everything the designer draws over the ship itself. */
export function drawDesignerWorld(
  ui: CanvasUI,
  area: Rect,
  p: DesignerWorldProps,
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
  const box = (b: DesignerBox, color: string, fill: number) => {
    const low = ring(b.rect, b.z[0]),
      high = ring(b.rect, b.z[1]);
    c.lineJoin = "round";
    c.lineWidth = 1.5;
    c.strokeStyle = alpha(color, 0.75);
    c.fillStyle = alpha(color, fill * 0.45);
    for (let i = 0; i < 4; i++) {
      const n = (i + 1) % 4;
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
  c.save();
  c.beginPath();
  c.rect(area.x, area.y, area.w, area.h);
  c.clip();
  c.lineWidth = 1;
  c.strokeStyle = alpha(palette.blue, 0.4);
  for (const [x0, y0, x1, y1] of p.floors ?? []) {
    for (let x = Math.ceil(x0); x <= x1; x++)
      if (path([p.project(x, y0, 0.02), p.project(x, y1, 0.02)], false))
        c.stroke();
    for (let y = Math.ceil(y0); y <= y1; y++)
      if (path([p.project(x0, y, 0.02), p.project(x1, y, 0.02)], false))
        c.stroke();
  }
  if (p.from) {
    c.setLineDash([7, 5]);
    c.lineWidth = 2;
    c.strokeStyle = palette.gold;
    if (path(ring(p.from.rect, 0.03))) c.stroke();
    c.setLineDash([]);
  }
  if (p.hovered) box(p.hovered, palette.text, 0.06);
  if (p.selected) box(p.selected, palette.blue, 0.2);
  const held = p.held;
  if (held?.boxes.length) {
    const color = toneColor(held.why ? "danger" : "success");
    for (const b of held.boxes) box(b, color, 0.28);
    const corners = held.boxes
      .flatMap((b) => ring(b.rect, b.z[0]))
      .filter((q) => !!q);
    if (corners.length) {
      const text = held.why ?? held.label,
        size = 16,
        w = Math.min(area.w - 16, textWidth(ui, text, size) + 46),
        middle = corners.reduce((sum, q) => sum + q.x, 0) / corners.length,
        x = Math.max(
          area.x + 8,
          Math.min(area.x + area.w - 8 - w, middle - w / 2),
        ),
        y = Math.min(
          area.y + area.h - 130,
          Math.max(...corners.map((q) => q.y)) + 16,
        );
      c.fillStyle = alpha(uiTheme.surface.panelBottom, 0.94);
      c.strokeStyle = color;
      c.lineWidth = 1.5;
      c.beginPath();
      c.roundRect(x, y, w, 34, 5);
      c.fill();
      c.stroke();
      // Colour is never the only sign.
      drawIcon(
        ui,
        { x: x + 11, y: y + 9, w: 16, h: 16 },
        held.why ? "warning" : "check",
        { color },
      );
      drawText(ui, text, x + 35, y + 8, { size, color, width: w - 44 });
    }
  }
  c.restore();
}
