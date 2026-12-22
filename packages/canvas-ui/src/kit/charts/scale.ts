/** Scales and ticks. Pure arithmetic, no canvas. */
export type Domain = readonly [number, number];
export type ScaleKind = "linear" | "log" | "time" | "band";

export interface Scale {
  readonly kind: ScaleKind;
  readonly domain: Domain;
  /** Pixel for a value. NaN where the scale has none (log of zero or less). */
  readonly at: (value: number) => number;
  readonly invert: (pixel: number) => number;
  /** Pixels per category. 0 for continuous scales. */
  readonly step: number;
}

const clean = (v: number) => Number(v.toPrecision(12));

export function makeScale(
  kind: ScaleKind,
  domain: Domain,
  from: number,
  to: number,
): Scale {
  if (kind === "log") {
    const lo = Math.max(Number.MIN_VALUE, domain[0]);
    const hi = Math.max(lo * 1.0001, domain[1]);
    const a = Math.log10(lo),
      span = Math.log10(hi) - a;
    return {
      kind,
      domain: [lo, hi],
      step: 0,
      at: (v) =>
        v > 0 ? from + ((Math.log10(v) - a) / span) * (to - from) : NaN,
      invert: (p) => 10 ** (a + ((p - from) / (to - from)) * span),
    };
  }
  // Categories sit on whole numbers; half a step pads each end.
  const pad = kind === "band" ? 0.5 : 0;
  const lo = domain[0] - pad,
    span = domain[1] + pad - lo || 1;
  const k = (to - from) / span;
  return {
    kind,
    domain,
    step: kind === "band" ? Math.abs(k) : 0,
    at: (v) => from + (v - lo) * k,
    invert: (p) => lo + (p - from) / k,
  };
}

/** Smallest and largest usable values, or null when nothing is known. */
export function extent(
  values: ArrayLike<number | null | undefined>,
  into?: [number, number],
  positive = false,
): [number, number] | null {
  let lo = into ? into[0] : Infinity,
    hi = into ? into[1] : -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null || !Number.isFinite(v) || (positive && v <= 0)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return lo <= hi ? [lo, hi] : null;
}

const mantissas = [1, 2, 2.5, 5, 10];
/** The 1, 2, 2.5 or 5 step that gives at most about `count` intervals. */
export function niceStep(span: number, count: number, integer = false) {
  if (!(span > 0)) return 1;
  const raw = span / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const m of mantissas) {
    const step = clean(m * power);
    if (step >= raw * 0.999 && (!integer || Number.isInteger(step)))
      return step;
  }
  return integer ? Math.max(1, Math.ceil(raw)) : power * 10;
}
export interface Ticks {
  readonly values: readonly number[];
  readonly step: number;
}
export function linearTicks(
  domain: Domain,
  count: number,
  integer = false,
  step = niceStep(domain[1] - domain[0], count, integer),
) {
  const values: number[] = [];
  const first = Math.ceil(domain[0] / step - 1e-9);
  const last = Math.floor(domain[1] / step + 1e-9);
  for (let i = first; i <= last && values.length < 200; i++)
    values.push(clean(i * step));
  return { values, step };
}
interface NiceOptions {
  readonly zero?: boolean;
  readonly count?: number;
  readonly integer?: boolean;
}
/** Round a data range outward to whole ticks, and give the step that ends on
 * both edges. Bars and areas keep zero in view. */
export function niceAxis(range: Domain | null, options: NiceOptions = {}) {
  if (!range) return { domain: [0, 1] as Domain, step: 1 };
  let [lo, hi] = range;
  if (options.zero ?? true) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  if (lo === hi) {
    const pad = Math.abs(lo) * 0.1 || 1;
    if (lo !== 0 || !(options.zero ?? true)) lo -= options.zero ? 0 : pad;
    hi += pad;
  }
  const step = niceStep(hi - lo, options.count ?? 4, options.integer);
  const domain: Domain = [
    clean(Math.floor(lo / step + 1e-9) * step),
    clean(Math.ceil(hi / step - 1e-9) * step),
  ];
  return { domain, step };
}
export const niceDomain = (range: Domain | null, options?: NiceOptions) =>
  niceAxis(range, options).domain;
export function logDomain(range: Domain | null): Domain {
  if (!range) return [1, 10];
  const lo = Math.max(Number.MIN_VALUE, range[0]);
  const a = Math.floor(Math.log10(lo) + 1e-9);
  const b = Math.ceil(Math.log10(Math.max(lo, range[1])) - 1e-9);
  return [10 ** a, 10 ** Math.max(a + 1, b)];
}
/** Whole decades, adding 2 and 5 when there is room for them. */
export function logTicks(domain: Domain, count: number): Ticks {
  const a = Math.floor(Math.log10(domain[0]) + 1e-9),
    b = Math.ceil(Math.log10(domain[1]) - 1e-9);
  const decades = Math.max(1, b - a);
  const every = Math.max(1, Math.ceil(decades / Math.max(1, count)));
  const inner = decades * 3 <= count ? [1, 2, 5] : [1];
  const values: number[] = [];
  for (let e = a; e <= b; e += every)
    for (const m of inner) {
      const v = clean(m * 10 ** e);
      if (v >= domain[0] * 0.999 && v <= domain[1] * 1.001) values.push(v);
    }
  return { values, step: 0 };
}

const S = 1000,
  M = 60 * S,
  H = 60 * M,
  D = 24 * H;
const timeSteps = [
  1,
  2,
  5,
  10,
  20,
  50,
  100,
  200,
  500,
  S,
  2 * S,
  5 * S,
  10 * S,
  15 * S,
  30 * S,
  M,
  2 * M,
  5 * M,
  10 * M,
  15 * M,
  30 * M,
  H,
  2 * H,
  3 * H,
  6 * H,
  12 * H,
  D,
  2 * D,
  7 * D,
  14 * D,
  30 * D,
  90 * D,
  365 * D,
];
/** Ticks for milliseconds. With `origin`, steps count from that moment, so the
 * labels of a live window stay still while the data slides under them. */
export function timeTicks(domain: Domain, count: number, origin = 0): Ticks {
  const raw = (domain[1] - domain[0]) / Math.max(1, count);
  const step =
    timeSteps.find((s) => s >= raw * 0.999) ??
    niceStep(domain[1] - domain[0], count);
  const values: number[] = [];
  const first = Math.ceil((domain[0] - origin) / step - 1e-6);
  const last = Math.floor((domain[1] - origin) / step + 1e-6);
  for (let i = first; i <= last && values.length < 200; i++)
    values.push(origin + i * step);
  return { values, step };
}
/** Every nth category, so labels never touch. */
export function bandTicks(domain: Domain, count: number): Ticks {
  const total = domain[1] - domain[0] + 1;
  const step = Math.max(1, Math.ceil(total / Math.max(1, count)));
  const values: number[] = [];
  for (let i = Math.ceil(domain[0]); i <= domain[1]; i += step) values.push(i);
  return { values, step };
}

/** Give a second axis the first one's number of intervals, so one set of
 * gridlines reads a round value on both. The range only grows. */
export function alignedDomain(range: Domain, intervals: number): Domain {
  const n = Math.max(1, Math.round(intervals));
  const span = range[1] - range[0] || 1;
  for (let e = Math.floor(Math.log10(span / n)); ; e++)
    for (const m of mantissas) {
      const step = clean(m * 10 ** e);
      const lo = clean(Math.floor(range[0] / step + 1e-9) * step);
      if (lo + n * step >= range[1] - 1e-9) return [lo, clean(lo + n * step)];
    }
}

/** Index of the ascending value nearest to `target`. */
export function nearestIndex(xs: ArrayLike<number>, target: number) {
  if (!xs.length) return -1;
  const hi = lowerBound(xs, target);
  if (hi <= 0) return 0;
  if (hi >= xs.length) return xs.length - 1;
  return target - xs[hi - 1] <= xs[hi] - target ? hi - 1 : hi;
}
/** First index whose value is at least `target`. */
export function lowerBound(xs: ArrayLike<number>, target: number) {
  let lo = 0,
    hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Zoom around a fraction of the visible range, inside `full`. Returns null at
 * full extent. */
export function zoomDomain(
  current: Domain,
  full: Domain,
  factor: number,
  focus = 0.5,
  minimum = (full[1] - full[0]) / 400,
): Domain | null {
  const span = current[1] - current[0];
  const next = Math.max(minimum, span * factor);
  if (next >= (full[1] - full[0]) * 0.999) return null;
  const pivot = current[0] + span * focus;
  return panDomain([pivot - next * focus, pivot + next * (1 - focus)], full, 0);
}
export function panDomain(current: Domain, full: Domain, shift: number) {
  const span = current[1] - current[0];
  const lo = Math.max(full[0], Math.min(full[1] - span, current[0] + shift));
  return [lo, lo + span] as Domain;
}
