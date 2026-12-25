import type { Rect } from "./layout";

type Point = readonly [x: number, y: number];
/** Calls that leave no ink of their own. */
const SILENT = new Set([
  "save",
  "restore",
  "translate",
  "rotate",
  "scale",
  "transform",
  "setTransform",
  "resetTransform",
  "getTransform",
  "beginPath",
  "closePath",
  "clip",
  "clearRect",
  "measureText",
  "setLineDash",
  "getLineDash",
  "createLinearGradient",
  "createRadialGradient",
  "createConicGradient",
  "createPattern",
  "isPointInPath",
  "isPointInStroke",
  "getContextAttributes",
  "getImageData",
  "createImageData",
]);
const MOVES = [
  "save",
  "restore",
  "translate",
  "rotate",
  "scale",
  "transform",
  "setTransform",
  "resetTransform",
];

/**
 * Notes which part of a canvas a drawing touches, so that only that part is
 * cleared and sent again. It stands in front of the drawing calls of this one
 * context. The area may be too large, never too small: a call it does not know
 * counts as the whole canvas.
 */
export function measureInk(c: CanvasRenderingContext2D) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity,
    whole = false,
    on = true;
  let path: number[] = [];
  let at: DOMMatrix | undefined;
  const matrix = () => (at ??= c.getTransform());
  /** Along the longer axis, for widths and blurs. */
  const zoom = () => {
    const { a, b, c: skew, d } = matrix();
    return Math.max(Math.hypot(a, b), Math.hypot(skew, d));
  };
  const place = ([x, y]: Point): Point => {
    const m = matrix();
    return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  };
  const add = (points: readonly number[], margin: number) => {
    // A shadow is not scaled by the transform. Its blur ends well inside twice
    // its size.
    const shadow =
      margin +
      2 * c.shadowBlur +
      Math.max(Math.abs(c.shadowOffsetX), Math.abs(c.shadowOffsetY)) +
      1;
    for (let i = 0; i < points.length; i += 2) {
      const x = points[i]!,
        y = points[i + 1]!;
      if (!Number.isFinite(x + y)) continue;
      left = Math.min(left, x - shadow);
      right = Math.max(right, x + shadow);
      top = Math.min(top, y - shadow);
      bottom = Math.max(bottom, y + shadow);
    }
  };
  const corners = (x: number, y: number, w: number, h: number) =>
    [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ].flatMap((p) => place(p as unknown as Point));
  const line = () =>
    c.lineWidth * zoom() * (c.lineJoin === "miter" ? c.miterLimit / 2 : 1);
  const box = (x: number, y: number, w: number, h: number) =>
    void path.push(...corners(x, y, w, h));
  const round = (x: number, y: number, r: number, r2 = r) => {
    const reach = Math.max(r, r2);
    box(x - reach, y - reach, 2 * reach, 2 * reach);
  };
  const text = (value: string, x: number, y: number) => {
    const m = c.measureText(value);
    const size = Number(/([\d.]+)px/.exec(c.font)?.[1] ?? 40);
    add(corners(x - m.width, y - 1.5 * size, 2 * m.width, 3 * size), 0);
  };
  const noted: Record<string, (...args: never[]) => void> = {
    beginPath: () => (path = []),
    moveTo: (x: number, y: number) => void path.push(...place([x, y])),
    lineTo: (x: number, y: number) => void path.push(...place([x, y])),
    quadraticCurveTo: (a: number, b: number, x: number, y: number) =>
      void path.push(...place([a, b]), ...place([x, y])),
    bezierCurveTo: (...p: number[]) => {
      for (let i = 0; i < 6; i += 2)
        path.push(...place([p[i]!, p[i + 1]!] as const));
    },
    arc: round,
    ellipse: round,
    rect: box,
    roundRect: box,
    fill: (shape?: unknown) => {
      if (shape && typeof shape === "object") whole = true;
      else add(path, 0);
    },
    stroke: (shape?: unknown) => {
      if (shape) whole = true;
      else add(path, line());
    },
    fillRect: (x: number, y: number, w: number, h: number) =>
      add(corners(x, y, w, h), 0),
    strokeRect: (x: number, y: number, w: number, h: number) =>
      add(corners(x, y, w, h), line()),
    fillText: text,
    strokeText: text,
    drawImage: (_: unknown, ...p: number[]) => {
      if (p.length === 4) add(corners(p[0]!, p[1]!, p[2]!, p[3]!), 0);
      else if (p.length === 8) add(corners(p[4]!, p[5]!, p[6]!, p[7]!), 0);
      else whole = true;
    },
  };
  const own = c as unknown as Record<string, unknown>;
  const names = new Set<string>();
  for (let o: object | null = c; o; o = Object.getPrototypeOf(o))
    for (const name of Object.getOwnPropertyNames(o)) names.add(name);
  for (const name of names) {
    if (name === "constructor" || name in Object.prototype) continue;
    const real = own[name];
    if (typeof real !== "function") continue;
    const moves = MOVES.includes(name);
    const note = noted[name];
    if (!moves && !note && SILENT.has(name)) continue;
    own[name] = (...args: never[]) => {
      if (moves) at = undefined;
      else if (!on) return real.apply(c, args);
      else if (note) note(...args);
      else whole = true;
      return real.apply(c, args);
    };
  }
  return {
    /** Off, the drawing calls go straight through. */
    watch(value: boolean) {
      on = value;
    },
    /** The area since the last call in device pixels, whole ones, or nothing. */
    take(width: number, height: number): Rect | undefined {
      const x = whole ? 0 : Math.max(0, Math.floor(left)),
        y = whole ? 0 : Math.max(0, Math.floor(top)),
        w = (whole ? width : Math.min(width, Math.ceil(right))) - x,
        h = (whole ? height : Math.min(height, Math.ceil(bottom))) - y;
      left = top = Infinity;
      right = bottom = -Infinity;
      whole = false;
      path = [];
      return w > 0 && h > 0 ? { x, y, w, h } : undefined;
    },
  };
}

export const unite = (a: Rect | undefined, b: Rect | undefined) => {
  if (!a || !b) return a ?? b;
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
};
