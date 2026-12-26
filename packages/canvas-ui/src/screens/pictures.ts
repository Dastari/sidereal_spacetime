/**
 * Pictures of the quiet pages. They move slowly, in steps: a page that shows one
 * is painted a few times a second while somebody can read it, and only the part
 * that moved goes to the glass. With reduced motion they stand still.
 */
import { drawHullOutline } from "../hull-outline";
import type { Rect } from "../layout";
import { type CanvasUI, palette, rgba } from "../toolkit";

/** Draws the picture as it is `t` seconds after the page began. */
export type IdlePicture = (ui: CanvasUI, r: Rect, t: number) => void;

/** One thing after another, each for a few seconds, sliding in. */
export function goodsPicture(
  goods: readonly { draw: (ui: CanvasUI, r: Rect) => void }[],
  holdS = 5,
): IdlePicture {
  return (ui, r, t) => {
    if (!goods.length) return;
    const c = ui.ctx,
      at = Math.floor(t / holdS),
      into = Math.min(1, (t - at * holdS) / 0.8),
      k = 1 - (1 - into) ** 3,
      floor = r.y + r.h * 0.86;
    // The plate it stands on.
    c.save();
    c.strokeStyle = rgba(palette.blue, 0.55);
    c.fillStyle = rgba(palette.blue, 0.1);
    c.lineWidth = 1.5;
    c.beginPath();
    c.ellipse(r.x + r.w / 2, floor, r.w * 0.36, r.h * 0.06, 0, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    c.beginPath();
    c.rect(r.x, r.y, r.w, r.h);
    c.clip();
    c.globalAlpha = k;
    goods[at % goods.length]!.draw(ui, {
      x: r.x + r.w * (0.08 + (1 - k) * 0.12),
      y: r.y + r.h * 0.06,
      w: r.w * 0.84,
      h: r.h * 0.74,
    });
    c.restore();
  };
}

/** The outline of a ship from above, bow to the right, with its power running
 * from the plant to every engine that is on. Places are 0..1 of its size. */
export function powerPicture(ship: {
  outline: readonly (readonly [number, number])[];
  plant: readonly [number, number];
  engines: readonly { at: readonly [number, number]; on: boolean }[];
}): IdlePicture {
  return (ui, r, t) => {
    const xs = ship.outline.map(([x]) => x),
      ys = ship.outline.map(([, y]) => y),
      x0 = Math.min(...xs),
      y0 = Math.min(...ys),
      w = Math.max(...xs) - x0,
      h = Math.max(...ys) - y0,
      k = Math.min(r.w / w, r.h / h),
      place = ([x, y]: readonly [number, number]) =>
        [
          r.x + (r.w - w * k) / 2 + x * w * k,
          r.y + (r.h - h * k) / 2 + (1 - y) * h * k,
        ] as const,
      c = ui.ctx,
      dot = Math.max(4, Math.min(r.w, r.h) * 0.03);
    drawHullOutline(ui, r, ship.outline, palette.blue);
    const [px, py] = place(ship.plant);
    c.save();
    c.lineWidth = Math.max(2, dot * 0.55);
    for (const { at, on } of ship.engines) {
      const [x, y] = place(at),
        color = on ? palette.gold : palette.muted;
      c.strokeStyle = rgba(color, on ? 1 : 0.45);
      c.setLineDash(on ? [dot * 1.6, dot * 1.2] : [2, dot]);
      c.lineDashOffset = on ? -t * dot * 5 : 0;
      c.beginPath();
      c.moveTo(px, py);
      c.lineTo((px + x) / 2, py);
      c.lineTo((px + x) / 2, y);
      c.lineTo(x, y);
      c.stroke();
      c.setLineDash([]);
      c.fillStyle = color;
      c.fillRect(x - dot, y - dot, dot * 2, dot * 2);
    }
    c.fillStyle = palette.gold;
    c.beginPath();
    c.arc(px, py, dot * 1.7, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = rgba(palette.gold, 0.5);
    c.beginPath();
    c.arc(px, py, dot * (2.3 + 0.5 * Math.sin(t * 1.6)), 0, Math.PI * 2);
    c.stroke();
    c.restore();
  };
}

/** Points to fly to, and a ship on its way from one to the next. */
export function routePicture(
  points: readonly (readonly [number, number])[],
): IdlePicture {
  return (ui, r, t) => {
    if (points.length < 2) return;
    const c = ui.ctx,
      at = points.map(([x, y]) => [r.x + x * r.w, r.y + y * r.h] as const),
      dot = Math.max(5, Math.min(r.w, r.h) * 0.035),
      leg = Math.floor(t / 4) % at.length,
      part = (t / 4) % 1,
      from = at[leg]!,
      to = at[(leg + 1) % at.length]!,
      x = from[0] + (to[0] - from[0]) * part,
      y = from[1] + (to[1] - from[1]) * part;
    c.save();
    c.strokeStyle = rgba(palette.line, 0.9);
    c.lineWidth = 2;
    c.setLineDash([dot, dot]);
    c.beginPath();
    at.forEach(([px, py], i) => c[i ? "lineTo" : "moveTo"](px, py));
    c.closePath();
    c.stroke();
    c.setLineDash([]);
    at.forEach(([px, py], i) => {
      const next = i === (leg + 1) % at.length;
      c.strokeStyle = c.fillStyle = next ? palette.gold : palette.blue;
      c.beginPath();
      c.moveTo(px, py - dot * 1.4);
      c.lineTo(px + dot * 1.4, py);
      c.lineTo(px, py + dot * 1.4);
      c.lineTo(px - dot * 1.4, py);
      c.closePath();
      if (next) c.fill();
      else c.stroke();
    });
    c.translate(x, y);
    c.rotate(Math.atan2(to[1] - from[1], to[0] - from[0]));
    c.fillStyle = palette.text;
    c.beginPath();
    c.moveTo(dot * 1.5, 0);
    c.lineTo(-dot, dot * 0.9);
    c.lineTo(-dot * 0.5, 0);
    c.lineTo(-dot, -dot * 0.9);
    c.closePath();
    c.fill();
    c.restore();
  };
}

/** Berths in a row, each free or taken. */
export function berthsPicture(taken: readonly boolean[]): IdlePicture {
  return (ui, r, t) => {
    const n = taken.length;
    if (!n) return;
    const c = ui.ctx,
      columns = Math.max(
        1,
        Math.min(n, Math.round(Math.sqrt((n * r.w) / r.h))),
      ),
      rows = Math.ceil(n / columns),
      step = Math.min(r.w / columns, r.h / rows),
      size = step * 0.78,
      left = r.x + (r.w - columns * step) / 2,
      top = r.y + (r.h - rows * step) / 2,
      lights = Math.floor(t * 1.25) % 4;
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
