type P = { x: number; y: number };
export interface LineStyle {
  /** A colour as `#rrggbb`. */
  color: string;
  alpha: number;
  dashed?: boolean;
}
/** Draws long lines and faint areas that follow the world. They reach over the
 * whole view, so on a canvas each small turn would send all of it to the
 * graphics card. Points are in the units of the interface. */
export interface LinePen {
  /** A gap in the points, `undefined`, starts a new line. */
  stroke(points: readonly (P | undefined)[], style: LineStyle): void;
  /** Triangle fan with optional opacity at each vertex. */
  fill(
    points: readonly P[],
    style: LineStyle,
    opacity?: readonly number[],
  ): void;
}
export const LINE_WIDTH = 1.25;
export const LINE_DASH = [6, 5] as const;

/** The same lines on a canvas, for an interface without a 3D scene. */
export function canvasPen(c: CanvasRenderingContext2D): LinePen {
  const trace = (points: readonly (P | undefined)[]) => {
    c.beginPath();
    let start = true;
    for (const p of points) {
      if (p) c[start ? "moveTo" : "lineTo"](p.x, p.y);
      start = !p;
    }
  };
  return {
    stroke(points, { color, alpha, dashed }) {
      c.save();
      c.lineWidth = LINE_WIDTH;
      c.strokeStyle = color;
      c.globalAlpha = alpha;
      c.setLineDash(dashed ? [...LINE_DASH] : []);
      trace(points);
      c.stroke();
      c.restore();
    },
    fill(points, { color, alpha }, opacity) {
      if (opacity) {
        // A linear gradient along the triangle's alpha slope matches the GPU's
        // interpolated vertex colours, including on oblique projections.
        c.save();
        const a = points[0];
        for (let i = 2; i < points.length; i++) {
          const b = points[i - 1],
            d = points[i];
          const bx = b.x - a.x,
            by = b.y - a.y,
            dx = d.x - a.x,
            dy = d.y - a.y;
          const det = bx * dy - by * dx;
          if (Math.abs(det) < 1e-6) continue;
          const u = opacity[i - 1] - opacity[0],
            v = opacity[i] - opacity[0];
          const x = (u * dy - v * by) / det,
            y = (v * bx - u * dx) / det,
            l = x * x + y * y;
          trace([a, b, d]);
          if (l < 1e-16) {
            c.globalAlpha = alpha * opacity[0];
            c.fillStyle = color;
          } else {
            const x0 = a.x - (x * opacity[0]) / l,
              y0 = a.y - (y * opacity[0]) / l;
            const fade = c.createLinearGradient(x0, y0, x0 + x / l, y0 + y / l);
            fade.addColorStop(0, color + "00");
            fade.addColorStop(1, color);
            c.fillStyle = fade;
            c.globalAlpha = alpha;
          }
          c.fill();
        }
        c.restore();
        return;
      }
      c.save();
      c.fillStyle = color;
      c.globalAlpha = alpha;
      trace(points);
      c.closePath();
      c.fill();
      c.restore();
    },
  };
}

/** Numbers per corner: place, way to the edge of the line, side, distance from
 * the start, kind (0 whole, 1 dashed, 2 area), colour. */
export const LINE_STRIDE = 11;
/** Turns lines into triangles, in the order they are drawn. This runs in every
 * frame of a turn: it works on lists of numbers and makes no objects. */
export class LineStrips implements LinePen {
  data = new Float32Array(LINE_STRIDE * 1024);
  /** Corners in use. */
  count = 0;
  private readonly colors = new Map<string, readonly number[]>();
  /** Colour and strength of the line in hand. */
  private readonly tone = new Float32Array(4);
  // The points of the line in hand: place, edge, distance from the start.
  private room = 0;
  private x = new Float64Array(0);
  private y = new Float64Array(0);
  private ex = new Float64Array(0);
  private ey = new Float64Array(0);
  private along = new Float64Array(0);
  clear() {
    this.count = 0;
  }
  private start(points: number, { color, alpha }: LineStyle) {
    if (points > this.room) {
      this.room = points * 2;
      this.x = new Float64Array(this.room);
      this.y = new Float64Array(this.room);
      this.ex = new Float64Array(this.room);
      this.ey = new Float64Array(this.room);
      this.along = new Float64Array(this.room);
    }
    let c = this.colors.get(color);
    if (!c) {
      const n = parseInt(color.slice(1), 16);
      c = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
      this.colors.set(color, c);
    }
    this.tone.set(c);
    this.tone[3] = alpha;
  }
  /** A corner at point `n`. */
  private corner(n: number, side: number, kind: number, opacity = 1) {
    let i = this.count++ * LINE_STRIDE;
    if (i + LINE_STRIDE > this.data.length) {
      const more = new Float32Array(this.data.length * 2);
      more.set(this.data);
      this.data = more;
    }
    const { data: d, tone } = this;
    d[i++] = this.x[n]!;
    d[i++] = this.y[n]!;
    d[i++] = this.ex[n]! * side;
    d[i++] = this.ey[n]! * side;
    d[i++] = side;
    d[i++] = this.along[n]!;
    d[i++] = kind;
    d[i++] = tone[0]!;
    d[i++] = tone[1]!;
    d[i++] = tone[2]!;
    d[i] = tone[3]! * opacity;
  }
  stroke(points: readonly (P | undefined)[], style: LineStyle) {
    this.start(points.length, style);
    const { x, y } = this,
      kind = style.dashed ? 1 : 0;
    let n = 0;
    for (const p of points) {
      if (!p) {
        this.strip(n, kind);
        n = 0;
        continue;
      }
      if (n) {
        const dx = p.x - x[n - 1]!,
          dy = p.y - y[n - 1]!;
        if (dx * dx + dy * dy <= 1e-6) continue;
      }
      x[n] = p.x;
      y[n++] = p.y;
    }
    this.strip(n, kind);
  }
  /** The first `n` points as one line. */
  private strip(n: number, kind: number) {
    if (n < 2) return;
    const { x, y, ex, ey, along } = this;
    // The edges of two pieces meet in one point, so that a see-through line
    // is not darker where it bends.
    let ax = 0,
      ay = 0;
    along[0] = 0;
    for (let i = 0; i < n; i++) {
      let bx = ax,
        by = ay;
      if (i < n - 1) {
        const dx = x[i + 1]! - x[i]!,
          dy = y[i + 1]! - y[i]!,
          l = Math.sqrt(dx * dx + dy * dy);
        bx = -dy / l;
        by = dx / l;
        along[i + 1] = along[i]! + l;
      }
      if (!i) {
        ax = bx;
        ay = by;
      }
      const mx = ax + bx,
        my = ay + by,
        l = Math.max(0.2, (mx * mx + my * my) / 2);
      ex[i] = mx / l;
      ey[i] = my / l;
      ax = bx;
      ay = by;
    }
    for (let i = 1; i < n; i++) {
      this.corner(i - 1, -1, kind);
      this.corner(i - 1, 1, kind);
      this.corner(i, 1, kind);
      this.corner(i - 1, -1, kind);
      this.corner(i, 1, kind);
      this.corner(i, -1, kind);
    }
  }
  fill(points: readonly P[], style: LineStyle, opacity?: readonly number[]) {
    this.start(points.length, style);
    const n = points.length;
    for (let i = 0; i < n; i++) {
      this.x[i] = points[i]!.x;
      this.y[i] = points[i]!.y;
      this.ex[i] = this.ey[i] = this.along[i] = 0;
    }
    for (let i = 2; i < n; i++) {
      this.corner(0, 0, 2, opacity?.[0]);
      this.corner(i - 1, 0, 2, opacity?.[i - 1]);
      this.corner(i, 0, 2, opacity?.[i]);
    }
  }
}
