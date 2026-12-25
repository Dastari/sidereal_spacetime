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
  /** The area that the points span as seen from the first one. */
  fill(points: readonly P[], style: LineStyle): void;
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
    fill(points, { color, alpha }) {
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
/** Turns lines into triangles, in the order they are drawn. */
export class LineStrips implements LinePen {
  data = new Float32Array(LINE_STRIDE * 1024);
  /** Corners in use. */
  count = 0;
  private readonly colors = new Map<string, readonly number[]>();
  clear() {
    this.count = 0;
  }
  private corner(
    p: P,
    mx: number,
    my: number,
    side: number,
    along: number,
    kind: number,
    [r, g, b]: readonly number[],
    alpha: number,
  ) {
    let i = this.count++ * LINE_STRIDE;
    if (i + LINE_STRIDE > this.data.length) {
      const more = new Float32Array(this.data.length * 2);
      more.set(this.data);
      this.data = more;
    }
    const d = this.data;
    d[i++] = p.x;
    d[i++] = p.y;
    d[i++] = mx * side;
    d[i++] = my * side;
    d[i++] = side;
    d[i++] = along;
    d[i++] = kind;
    d[i++] = r!;
    d[i++] = g!;
    d[i++] = b!;
    d[i] = alpha;
  }
  private rgb(color: string) {
    let c = this.colors.get(color);
    if (!c) {
      const n = parseInt(color.slice(1), 16);
      c = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
      this.colors.set(color, c);
    }
    return c;
  }
  stroke(points: readonly (P | undefined)[], style: LineStyle) {
    let line: P[] = [];
    for (const p of [...points, undefined]) {
      if (!p) {
        this.strip(line, style);
        line = [];
      } else if (
        !line.length ||
        Math.hypot(p.x - line.at(-1)!.x, p.y - line.at(-1)!.y) > 1e-3
      )
        line.push(p);
    }
  }
  private strip(line: readonly P[], { color, alpha, dashed }: LineStyle) {
    if (line.length < 2) return;
    const rgb = this.rgb(color),
      kind = dashed ? 1 : 0;
    // The edges of two pieces meet in one point, so that a see-through line
    // is not darker where it bends.
    const edge = (i: number) => {
      const a = line[Math.max(0, i - 1)]!,
        b = line[i]!,
        c = line[Math.min(line.length - 1, i + 1)]!;
      const normal = (p: P, q: P) => {
        const l = Math.hypot(q.x - p.x, q.y - p.y);
        return l ? [(p.y - q.y) / l, (q.x - p.x) / l] : undefined;
      };
      const n = (normal(a, b) ?? normal(b, c))!,
        m = normal(b, c) ?? n;
      const x = n[0]! + m[0]!,
        y = n[1]! + m[1]!,
        l = Math.max(0.2, (x * x + y * y) / 2);
      return [x / l, y / l] as const;
    };
    let along = 0,
      e = edge(0);
    for (let i = 1; i < line.length; i++) {
      const p = line[i - 1]!,
        q = line[i]!,
        f = edge(i),
        next = along + Math.hypot(q.x - p.x, q.y - p.y);
      const at = (end: boolean, side: number) =>
        this.corner(
          end ? q : p,
          ...(end ? f : e),
          side,
          end ? next : along,
          kind,
          rgb,
          alpha,
        );
      at(false, -1);
      at(false, 1);
      at(true, 1);
      at(false, -1);
      at(true, 1);
      at(true, -1);
      along = next;
      e = f;
    }
  }
  fill(points: readonly P[], { color, alpha }: LineStyle) {
    const rgb = this.rgb(color);
    for (let i = 2; i < points.length; i++)
      for (const p of [points[0]!, points[i - 1]!, points[i]!])
        this.corner(p, 0, 0, 0, 0, 2, rgb, alpha);
  }
}
