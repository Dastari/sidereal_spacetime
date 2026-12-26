/**
 * What somebody works with on the floor plan of a station draft (#876): the furniture of one room,
 * and the ghost of a room, door or piece that is about to be put down. It draws and hands over
 * places; what fits and why not is the caller's to say.
 */
import { pushControl } from "../kit/data/interaction";
import type { MapFrame, MapPoint } from "../kit/data/map-view";
import { alpha, chamfer, drawText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";

export interface StationPieceView {
  readonly label: string;
  readonly at: MapPoint;
  /** Front left, front right, back right, back left. */
  readonly corners: readonly MapPoint[];
}
export interface StationFurnitureProps {
  readonly room: string;
  /** What stands on something else comes after it. */
  readonly pieces: readonly (StationPieceView & { readonly index: number })[];
  /** Walkways, stairs and cranes above the floor: drawn in outline. */
  readonly above?: readonly {
    readonly corners: readonly MapPoint[];
    readonly kind: "walkway" | "stair" | "crane";
  }[];
  readonly selected?: number;
  /** Where a piece would stand if it were let go here, and why it cannot. */
  readonly check?: (
    index: number,
    at: MapPoint,
  ) => Pick<StationPieceView, "at" | "corners"> & { readonly reason?: string };
  readonly move?: (index: number, at: MapPoint) => void;
}
export interface StationPlacingProps {
  /** What to do now, for example "Click where the room goes". */
  readonly label: string;
  /** What is put down here: an outline, or the two ends of a door. */
  readonly shape: (at: MapPoint) => {
    readonly points: readonly MapPoint[];
    readonly text?: string;
    readonly reason?: string;
  };
  readonly place: (at: MapPoint) => void;
  readonly cancel: () => void;
}

/** Smaller than this on the screen, a piece is drawn but cannot be hit. */
const HIT_PX = 9;

export function createStationFurnitureView(ui: CanvasUI, id: string) {
  let drag:
    | { room: string; index: number; x: number; y: number; moved: boolean }
    | undefined;

  const outline = (frame: MapFrame, points: readonly MapPoint[]) => {
    const c = ui.ctx;
    c.beginPath();
    points.forEach((p, i) => {
      const [x, y] = frame.pixel(p);
      if (i) c.lineTo(x, y);
      else c.moveTo(x, y);
    });
    if (points.length > 2) c.closePath();
  };
  const tag = (r: Rect, text: string, x: number, y: number, color: string) => {
    const c = ui.ctx,
      w = Math.ceil(textWidth(ui, text, 12)) + 14,
      box = {
        x: Math.max(r.x + 4, Math.min(r.x + r.w - w - 4, x - w / 2)),
        y: Math.max(r.y + 4, y - 24),
        w,
        h: 20,
      };
    chamfer(ui, box, 4);
    c.fillStyle = alpha("#06101e", 0.94);
    c.fill();
    c.strokeStyle = color;
    c.lineWidth = 1;
    c.stroke();
    drawText(ui, text, box.x + 7, box.y + 3, { size: 12, color });
  };
  const top = (frame: MapFrame, points: readonly MapPoint[]) => {
    const all = points.map(frame.pixel),
      xs = all.map(([x]) => x);
    return [
      (Math.min(...xs) + Math.max(...xs)) / 2,
      Math.min(...all.map(([, y]) => y)),
    ] as const;
  };

  return {
    reset() {
      drag = undefined;
    },
    /** Draws the pieces of a room, and says why the one in the hand cannot stand there. */
    furniture(
      frame: MapFrame,
      p: StationFurnitureProps,
      select: (index: number) => void,
    ): string | undefined {
      const c = ui.ctx,
        r = frame.rect;
      if (drag && drag.room !== p.room) drag = undefined;
      let reason: string | undefined, named: StationPieceView | undefined;
      const moved = drag?.moved ? p.pieces.find(isDragged) : undefined;
      function isDragged({ index }: { index: number }) {
        return index === drag?.index;
      }
      // Below the pieces, so that those stay easy to hit and to read.
      for (const { corners, kind } of p.above ?? []) {
        const color = kind === "crane" ? palette.gold : palette.text;
        c.save();
        outline(frame, corners);
        if (kind !== "crane") {
          c.fillStyle = alpha(color, kind === "stair" ? 0.28 : 0.14);
          c.fill();
        }
        c.strokeStyle = alpha(color, 0.8);
        c.lineWidth = 1.5;
        if (kind === "crane") c.setLineDash([8, 5]);
        c.stroke();
        c.restore();
      }
      for (const piece of p.pieces) {
        const px = piece.corners.map(frame.pixel),
          xs = px.map(([x]) => x),
          ys = px.map(([, y]) => y),
          [x0, y0] = [Math.min(...xs), Math.min(...ys)],
          [w, h] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
        if (x0 > r.x + r.w || y0 > r.y + r.h || x0 + w < r.x || y0 + h < r.y)
          continue;
        const key = `${id}-piece-${p.room}-${piece.index}`,
          on = piece.index === p.selected,
          lit = on || ui.hover === key;
        c.save();
        if (piece === moved) c.globalAlpha = 0.35;
        outline(frame, piece.corners);
        c.fillStyle = alpha(lit ? palette.gold : palette.blue, on ? 0.4 : 0.2);
        c.fill();
        c.strokeStyle = lit ? palette.gold : alpha(palette.text, 0.7);
        c.lineWidth = on ? 2 : 1;
        c.stroke();
        // The front of it.
        if (w + h > 24) {
          outline(frame, piece.corners.slice(0, 2));
          c.lineWidth = 3;
          c.stroke();
        }
        c.restore();
        if (lit && piece !== moved && (!named || on)) named = piece;
        if (!on && Math.max(w, h) < HIT_PX) continue;
        const pad = Math.max(0, (HIT_PX + 3 - Math.min(w, h)) / 2),
          held = on && p.check && p.move;
        pushControl(ui, {
          id: key,
          label: piece.label,
          rect: { x: x0 - pad, y: y0 - pad, w: w + pad * 2, h: h + pad * 2 },
          cursor: held ? "move" : "pointer",
          a11y: { role: "button", label: piece.label, selected: on },
          action: () => select(piece.index),
          ...(held
            ? {
                press: () => {
                  drag = {
                    ...{ room: p.room, index: piece.index },
                    ...{ x: piece.at[0], y: piece.at[1], moved: false },
                  };
                },
                drag: (dx: number, dy: number) => {
                  if (!drag) return;
                  drag.x += dx * frame.camera.scale;
                  drag.y -= dy * frame.camera.scale;
                  drag.moved = true;
                  ui.invalidate();
                },
                drop: () => {
                  const to = drag;
                  drag = undefined;
                  ui.invalidate();
                  if (to?.moved) p.move!(to.index, [to.x, to.y]);
                },
                cancel: () => {
                  drag = undefined;
                  ui.invalidate();
                },
              }
            : {}),
        });
      }
      if (named)
        tag(r, named.label, ...top(frame, named.corners), palette.text);
      if (moved && drag && p.check) {
        const next = p.check(drag.index, [drag.x, drag.y]),
          color = next.reason ? palette.red : palette.green;
        reason = next.reason;
        outline(frame, next.corners);
        c.fillStyle = alpha(color, 0.3);
        c.fill();
        c.strokeStyle = color;
        c.lineWidth = 2;
        c.stroke();
        tag(r, moved.label, ...top(frame, next.corners), color);
      }
      return reason;
    },
    /** Draws what is about to be put down under the pointer, and says why it cannot go there. */
    placing(frame: MapFrame, p: StationPlacingProps): string | undefined {
      const c = ui.ctx,
        r = frame.rect,
        { x, y } = ui.pointerPosition();
      if (x < r.x || y < r.y || x > r.x + r.w || y > r.y + r.h) return;
      const { points, text, reason } = p.shape(frame.place(x, y)),
        color = reason ? palette.red : palette.green;
      if (points.length) {
        c.save();
        outline(frame, points);
        if (points.length > 2) {
          c.fillStyle = alpha(color, 0.24);
          c.fill();
        } else c.lineCap = "round";
        c.strokeStyle = color;
        c.lineWidth = points.length > 2 ? 2 : 6;
        c.stroke();
        c.restore();
        if (text) tag(r, text, ...top(frame, points), color);
      }
      return reason;
    },
  };
}
