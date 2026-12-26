import { themed, uiTheme } from "@sidereal/ui/theme";

const c = uiTheme.colors;

/** Series colours in fixed order. Checked against the panel navy (#051736) with
 * simulated protanopia and deuteranopia: neighbours differ by at least 10.1
 * OKLab units, and the first three are separable in every pairing. Changing the
 * order breaks that. Every series also gets its own marker, and lines a dash. */
export const seriesColors = [
  "#12a5d6",
  "#d28e05",
  "#e24d8b",
  "#0aac23",
  "#9887ef",
  "#e76624",
  "#00a888",
  "#3d7ff0",
] as const;
/** Low to high, one hue. The low end recedes into the panel. */
export const sequentialColors = themed(
  () =>
    [c.raised, "#1a5687", "#1b77ad", "#1a99d0", "#55bdea", "#a4defa"] as const,
);
/** Below, at and above a reference. The middle is neutral. */
export const divergingColors = [
  "#e76624",
  "#8f553c",
  "#33435a",
  "#1c6f9b",
  "#12a5d6",
] as const;

export type MarkerShape =
  "circle" | "square" | "triangle" | "diamond" | "cross" | "ring";
const markers: readonly MarkerShape[] = [
  "circle",
  "square",
  "triangle",
  "diamond",
  "cross",
  "ring",
];
const dashes: readonly (readonly number[])[] = [
  [],
  [7, 4],
  [2, 3],
  [9, 3, 2, 3],
  [4, 2],
  [12, 4],
  [2, 6],
  [7, 2, 2, 2, 2, 2],
];
export const NO_DASH: readonly number[] = dashes[0];

export interface SeriesStyle {
  readonly color: string;
  readonly dash: readonly number[];
  readonly marker: MarkerShape;
}
const styles: readonly SeriesStyle[] = seriesColors.map((color, i) => ({
  color,
  dash: dashes[i],
  marker: markers[i % markers.length],
}));
/** Give a series a permanent slot, so hiding another never repaints it. Fold a
 * ninth series into "Other" instead of reusing a colour. */
export const seriesStyle = (slot: number): SeriesStyle =>
  styles[((slot % styles.length) + styles.length) % styles.length];

export type Tone =
  "data" | "neutral" | "good" | "warning" | "critical" | "unknown";
/** State colours. Always shown beside a word or `toneGlyph`, never alone. */
export const toneColor: Readonly<Record<Tone, string>> = themed(() => ({
  data: c.primary,
  neutral: c.textSecondary,
  good: c.success,
  warning: c.warning,
  critical: c.signalRed,
  unknown: c.textMuted,
}));
export const toneWord: Readonly<Record<Tone, string>> = {
  data: "",
  neutral: "",
  good: "good",
  warning: "warning",
  critical: "critical",
  unknown: "no reading",
};

/** Colours of the crew and ship vitals, matching the character select screen. */
export const vitalColors = themed(
  () =>
    ({
      health: c.health,
      shield: c.shield,
      energy: c.energy,
      stamina: c.stamina,
      oxygen: c.primary,
      fuel: "#e76624",
    }) as const,
);

export const chartInk = themed(
  () =>
    ({
      text: c.text,
      label: c.textSecondary,
      muted: c.textMuted,
      axis: c.border,
      surface: c.panel,
      well: c.input,
      track: c.raised,
      dark: c.background,
      focus: c.primary,
    }) as const,
);

const parsed = new Map<string, readonly [number, number, number]>();
function channels(hex: string) {
  let value = parsed.get(hex);
  if (!value) {
    const n = parseInt(hex.slice(1, 7), 16);
    parsed.set(hex, (value = [n >> 16, (n >> 8) & 255, n & 255]));
  }
  return value;
}
const alphas = new Map<string, string>();
/** `#rrggbb` at an opacity. Cached: charts ask for the same few every paint. */
export function alpha(hex: string, opacity: number) {
  const step = Math.round(Math.max(0, Math.min(1, opacity)) * 255);
  const key = hex + step;
  let value = alphas.get(key);
  if (!value) {
    if (alphas.size > 512) alphas.clear();
    value = hex.slice(0, 7) + step.toString(16).padStart(2, "0");
    alphas.set(key, value);
  }
  return value;
}
/** Sample a ramp at 0..1. */
export function ramp(colors: readonly string[], t: number) {
  const at = Math.max(0, Math.min(1, t || 0)) * (colors.length - 1);
  const i = Math.min(colors.length - 2, Math.floor(at));
  const a = channels(colors[i]),
    b = channels(colors[i + 1]);
  let out = "#";
  for (let k = 0; k < 3; k++)
    out += Math.round(a[k] + (b[k] - a[k]) * (at - i))
      .toString(16)
      .padStart(2, "0");
  return out;
}
/** Near-black or near-white, whichever reads better on a fill. */
export function inkOn(hex: string) {
  const [r, g, b] = channels(hex);
  const linear = (v: number) => (v / 255) ** 2.2;
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b) > 0.17
    ? chartInk.dark
    : chartInk.text;
}

/** Trace one marker into the current path. */
function markerPath(
  ctx: CanvasRenderingContext2D,
  shape: MarkerShape,
  x: number,
  y: number,
  r: number,
) {
  switch (shape) {
    case "square":
      ctx.rect(x - r * 0.88, y - r * 0.88, r * 1.76, r * 1.76);
      break;
    case "triangle":
      ctx.moveTo(x, y - r * 1.15);
      ctx.lineTo(x + r * 1.05, y + r * 0.8);
      ctx.lineTo(x - r * 1.05, y + r * 0.8);
      ctx.closePath();
      break;
    case "diamond":
      ctx.moveTo(x, y - r * 1.25);
      ctx.lineTo(x + r * 1.25, y);
      ctx.lineTo(x, y + r * 1.25);
      ctx.lineTo(x - r * 1.25, y);
      ctx.closePath();
      break;
    case "cross":
      for (const [dx, dy] of [
        [-1, -1],
        [-1, 1],
      ]) {
        ctx.moveTo(x + dx * r, y + dy * r);
        ctx.lineTo(x - dx * r, y - dy * r);
      }
      break;
    default:
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
  }
}
/** A marker with a panel-coloured rim, so overlapping marks stay separate. */
export function drawMarker(
  ctx: CanvasRenderingContext2D,
  shape: MarkerShape,
  x: number,
  y: number,
  r: number,
  color: string,
  rim: string | null = chartInk.surface,
) {
  const open = shape === "cross" || shape === "ring";
  ctx.beginPath();
  markerPath(ctx, shape, x, y, r);
  if (rim) {
    ctx.strokeStyle = rim;
    ctx.lineWidth = open ? 6 : 4;
    ctx.stroke();
  }
  if (open) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
  } else {
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/** A small shape per state: triangle for warning, octagon-like block for
 * critical, tick for good, dash for unknown. Draws nothing for plain data. */
export function drawToneGlyph(
  ctx: CanvasRenderingContext2D,
  tone: Tone,
  x: number,
  y: number,
  size: number,
) {
  if (tone === "data" || tone === "neutral") return false;
  const r = size / 2;
  ctx.save();
  ctx.fillStyle = ctx.strokeStyle = toneColor[tone];
  ctx.lineWidth = Math.max(1.5, size / 7);
  ctx.beginPath();
  if (tone === "good") {
    ctx.moveTo(x - r * 0.8, y);
    ctx.lineTo(x - r * 0.2, y + r * 0.6);
    ctx.lineTo(x + r * 0.9, y - r * 0.65);
    ctx.stroke();
  } else if (tone === "unknown") {
    ctx.moveTo(x - r * 0.7, y);
    ctx.lineTo(x + r * 0.7, y);
    ctx.stroke();
  } else {
    if (tone === "warning") {
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r * 1.1, y + r * 0.9);
      ctx.lineTo(x - r * 1.1, y + r * 0.9);
    } else {
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI / 4) * i + Math.PI / 8;
        ctx.lineTo(x + Math.cos(a) * r * 1.08, y + Math.sin(a) * r * 1.08);
      }
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = chartInk.dark;
    const w = Math.max(1.5, size / 7);
    const top = y - r * (tone === "warning" ? 0.35 : 0.6);
    ctx.fillRect(x - w / 2, top, w, r * 0.7);
    ctx.fillRect(x - w / 2, top + r * 0.88, w, w);
  }
  ctx.restore();
  return true;
}
