export interface Hsv {
  /** 0 to under 360. */
  readonly h: number;
  readonly s: number;
  readonly v: number;
}
export type Rgb = readonly [number, number, number];
const unit = (v: number) => Math.max(0, Math.min(1, v));

/** Read #rgb, #rgba, #rrggbb or #rrggbbaa, with or without the hash. */
export function parseHex(
  text: string,
): { hex: string; rgb: Rgb; alpha: number } | undefined {
  let t = text.trim().replace(/^#/, "").toLowerCase();
  if (!/^[0-9a-f]+$/.test(t) || ![3, 4, 6, 8].includes(t.length)) return;
  if (t.length < 5) t = [...t].map((c) => c + c).join("");
  const at = (i: number) => Number.parseInt(t.slice(i, i + 2), 16);
  return {
    hex: "#" + t.slice(0, 6),
    rgb: [at(0), at(2), at(4)],
    alpha: t.length === 8 ? at(6) / 255 : 1,
  };
}
const byte = (v: number) =>
  Math.round(Math.max(0, Math.min(255, v)))
    .toString(16)
    .padStart(2, "0");
/** Alpha is written only when the colour is not opaque. */
export const formatHex = (rgb: Rgb, alpha = 1) =>
  "#" + rgb.map(byte).join("") + (alpha < 1 ? byte(alpha * 255) : "");

export function rgbToHsv([r, g, b]: Rgb): Hsv {
  const max = Math.max(r, g, b),
    d = max - Math.min(r, g, b);
  const h = !d
    ? 0
    : max === r
      ? ((g - b) / d + 6) % 6
      : max === g
        ? (b - r) / d + 2
        : (r - g) / d + 4;
  return { h: h * 60, s: max ? d / max : 0, v: max / 255 };
}
export function hsvToRgb({ h, s, v }: Hsv): Rgb {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(
      255 * unit(v - v * s * Math.max(0, Math.min(k, 4 - k, 1))),
    );
  };
  return [f(5), f(3), f(1)];
}
/** Black or white, whichever is easier to read on the colour. */
export function readableOn([r, g, b]: Rgb) {
  const lin = (v: number) => (v / 255) ** 2.2;
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) > 0.2
    ? "#000000"
    : "#ffffff";
}
/** Newest first, without repeats. */
export const rememberColor = (
  recent: readonly string[],
  color: string,
  max = 8,
) => [color, ...recent.filter((c) => c !== color)].slice(0, max);

export interface GradientStop {
  readonly color: string;
  /** 0 to 100, in order. */
  readonly position: number;
}
export interface Gradient {
  readonly kind: "linear" | "radial";
  /** Degrees clockwise. 90 runs to the right. Radial gradients ignore it. */
  readonly angle: number;
  readonly stops: readonly GradientStop[];
}
const sorted = (stops: readonly GradientStop[]) =>
  [...stops].sort((a, b) => a.position - b.position);
export function gradientColorAt(
  stops: readonly GradientStop[],
  position: number,
) {
  const next = stops.findIndex((s) => s.position >= position);
  if (next < 0) return stops.at(-1)!.color;
  if (!next) return stops[0].color;
  const a = stops[next - 1],
    b = stops[next];
  const t = (position - a.position) / Math.max(1e-6, b.position - a.position);
  const from = parseHex(a.color)!.rgb,
    to = parseHex(b.color)!.rgb;
  return formatHex(
    [0, 1, 2].map((i) => from[i] + (to[i] - from[i]) * t) as unknown as Rgb,
  );
}
/** Add a stop in the colour already there. Without a position it splits the widest gap. */
export function addGradientStop(
  stops: readonly GradientStop[],
  position?: number,
) {
  if (position === undefined) {
    let gap = -1;
    position = 50;
    for (let i = 1; i < stops.length; i++) {
      const d = stops[i].position - stops[i - 1].position;
      if (d > gap) {
        gap = d;
        position = stops[i - 1].position + d / 2;
      }
    }
  }
  const at = Math.round(Math.max(0, Math.min(100, position)));
  const stop = { color: gradientColorAt(stops, at), position: at };
  const next = sorted([...stops, stop]);
  return { stops: next, index: next.indexOf(stop) };
}
/** Move a stop; it may pass its neighbours. */
export function moveGradientStop(
  stops: readonly GradientStop[],
  index: number,
  position: number,
) {
  const stop = {
    ...stops[index],
    position: Math.round(Math.max(0, Math.min(100, position))),
  };
  const next = sorted(stops.map((s, i) => (i === index ? stop : s)));
  return { stops: next, index: next.indexOf(stop) };
}
/** Fill style for a rectangle. The angle follows CSS: the ends touch the corners. */
export function paintGradient(
  c: CanvasRenderingContext2D,
  r: { x: number; y: number; w: number; h: number },
  g: Gradient,
) {
  const cx = r.x + r.w / 2,
    cy = r.y + r.h / 2;
  let fill: CanvasGradient;
  if (g.kind === "radial")
    fill = c.createRadialGradient(
      cx,
      cy,
      0,
      cx,
      cy,
      Math.max(1, Math.hypot(r.w, r.h) / 2),
    );
  else {
    const a = (g.angle * Math.PI) / 180;
    const half =
      (Math.abs(r.w * Math.sin(a)) + Math.abs(r.h * Math.cos(a))) / 2;
    const dx = Math.sin(a) * half,
      dy = -Math.cos(a) * half;
    fill = c.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
  }
  for (const s of g.stops) fill.addColorStop(s.position / 100, s.color);
  return fill;
}
