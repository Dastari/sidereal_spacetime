/**
 * Pictures of the quiet pages. They move one step a second while somebody can
 * read them, and only the part that moved goes to the glass. With reduced motion
 * they stand still.
 */
import type { Rect } from "../layout";
import { uiTheme } from "@sidereal/ui/theme";
import { type CanvasUI, palette, rgba } from "../toolkit";

/** Draws the picture as it is `t` seconds after the page began. */
export type IdlePicture = (ui: CanvasUI, r: Rect, t: number) => void;

/** A thing for sale on its plate. */
export const goodsPicture =
  (draw: (ui: CanvasUI, r: Rect) => void): IdlePicture =>
  (ui, r) => {
    const c = ui.ctx,
      line = Math.max(1.5, r.h * 0.02);
    c.save();
    c.strokeStyle = palette.blue;
    c.fillStyle = rgba(palette.blue, 0.22);
    c.lineWidth = line;
    c.beginPath();
    c.ellipse(
      ...([r.x + r.w / 2, r.y + r.h * 0.88, r.w * 0.38, r.h * 0.08] as const),
      ...([0, 0, Math.PI * 2] as const),
    );
    c.fill();
    c.stroke();
    c.restore();
    draw(ui, {
      ...{ x: r.x + r.w * 0.06, y: r.y + r.h * 0.04 },
      ...{ w: r.w * 0.88, h: r.h * 0.78 },
    });
  };

/** Points to fly past, one after the other, round the station in the middle, with
 * a ship on its way from one to the next. */
export const patrolPicture =
  (points: number, done = 0): IdlePicture =>
  (ui, r, t) => {
    const c = ui.ctx,
      size = Math.min(r.w, r.h),
      dot = Math.max(3.5, size * 0.085),
      // Round on every glass: a ring that is bent to its room looks squeezed.
      ring = size / 2 - dot * 1.4,
      [mx, my] = [r.x + r.w / 2, r.y + r.h / 2],
      place = (at: number) => {
        const turn = (at / points) * Math.PI * 2 - Math.PI * 0.75;
        return [
          mx + Math.cos(turn) * ring,
          my + Math.sin(turn) * ring,
        ] as const;
      },
      STEPS = 5,
      at = done + 0.5 + ((t % STEPS) - (STEPS - 1) / 2) * 0.12;
    c.save();
    c.strokeStyle = palette.blue;
    c.lineWidth = Math.max(2, dot * 0.36);
    c.beginPath();
    c.arc(mx, my, ring, 0, Math.PI * 2);
    c.stroke();
    // The station: two bars across a hub.
    c.fillStyle = palette.text;
    c.fillRect(mx - dot * 1.7, my - dot * 0.35, dot * 3.4, dot * 0.7);
    c.fillRect(mx - dot * 0.35, my - dot * 1.7, dot * 0.7, dot * 3.4);
    c.beginPath();
    c.arc(mx, my, dot * 0.95, 0, Math.PI * 2);
    c.fill();
    for (let i = 0; i < points; i++) {
      const [x, y] = place(i),
        past = i < done;
      c.fillStyle = uiTheme.surface.inset;
      c.beginPath();
      c.arc(x, y, dot * 1.35, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = past ? palette.green : palette.gold;
      c.beginPath();
      if (past) c.arc(x, y, dot * 0.8, 0, Math.PI * 2);
      else {
        c.moveTo(x, y - dot * 1.2);
        c.lineTo(x + dot * 1.2, y);
        c.lineTo(x, y + dot * 1.2);
        c.lineTo(x - dot * 1.2, y);
        c.closePath();
      }
      c.fill();
    }
    const [x, y] = place(at),
      [nx, ny] = place(at + 0.05);
    c.translate(x, y);
    c.rotate(Math.atan2(ny - y, nx - x));
    c.fillStyle = uiTheme.surface.inset;
    c.beginPath();
    c.arc(0, 0, dot * 1.5, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = palette.text;
    c.beginPath();
    c.moveTo(dot * 1.4, 0);
    c.lineTo(-dot, dot);
    c.lineTo(-dot * 0.5, 0);
    c.lineTo(-dot, -dot);
    c.closePath();
    c.fill();
    c.restore();
  };

/** Berths in a row, each free or taken. */
export function berthsPicture(taken: readonly boolean[]): IdlePicture {
  return (ui, r, t) => {
    const n = taken.length;
    if (!n) return;
    const c = ui.ctx,
      stepOf = (columns: number) =>
        Math.min(r.w / columns, r.h / Math.ceil(n / columns)),
      // As large as they can be, in the fewest columns that give this.
      columns = taken.reduce(
        (best, _, i) => (stepOf(i + 1) > stepOf(best) + 0.01 ? i + 1 : best),
        1,
      ),
      rows = Math.ceil(n / columns),
      step = stepOf(columns),
      size = step * 0.78,
      left = r.x + (r.w - columns * step) / 2,
      top = r.y + (r.h - rows * step) / 2,
      lights = Math.floor(t) % 4;
    c.save();
    taken.forEach((full, i) => {
      const x = left + (i % columns) * step + (step - size) / 2,
        y = top + Math.floor(i / columns) * step + (step - size) / 2,
        color = full ? palette.muted : palette.green;
      c.strokeStyle = rgba(color, full ? 0.6 : 1);
      c.lineWidth = Math.max(1.5, size * 0.03);
      c.strokeRect(x, y, size, size);
      c.fillStyle = color;
      if (full) {
        c.beginPath();
        c.moveTo(x + size * 0.5, y + size * 0.16);
        c.lineTo(x + size * 0.76, y + size * 0.8);
        c.lineTo(x + size * 0.5, y + size * 0.68);
        c.lineTo(x + size * 0.24, y + size * 0.8);
        c.closePath();
        c.fill();
      } else
        // Lights that lead in, one after another.
        for (let k = 0; k < 4; k++) {
          c.globalAlpha = k === lights ? 1 : 0.3;
          const w = size * 0.12;
          c.fillRect(
            x + (size - w) / 2,
            y + size * (0.76 - k * 0.18),
            w,
            size * 0.1,
          );
        }
      c.globalAlpha = 1;
    });
    c.restore();
  };
}
