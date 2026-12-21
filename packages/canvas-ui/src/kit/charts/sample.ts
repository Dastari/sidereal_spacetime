/** Shape data for drawing. The readout and table always use the full data. */
export type Sampled = ArrayLike<number | null | undefined>;
export const known = (v: number | null | undefined): v is number =>
  v != null && Number.isFinite(v);

/** Largest-Triangle-Three-Buckets (Steinarsson 2013) over `from`..`to`
 * inclusive. Peaks and troughs survive. A missing sample inside a kept bucket
 * is kept too, so a gap never closes. */
export function downsample(
  xs: ArrayLike<number>,
  ys: Sampled,
  from: number,
  to: number,
  target: number,
): number[] {
  const count = to - from + 1;
  const out: number[] = [];
  if (count <= 0) return out;
  if (count <= target || target < 3) {
    for (let i = from; i <= to; i++) out.push(i);
    return out;
  }
  const every = (count - 2) / (target - 2);
  out.push(from);
  let last = from;
  for (let b = 0; b < target - 2; b++) {
    const start = from + 1 + Math.floor(b * every),
      end = from + 1 + Math.floor((b + 1) * every),
      next = Math.min(to + 1, from + 1 + Math.floor((b + 2) * every));
    let sx = 0,
      sy = 0,
      n = 0;
    for (let i = end; i < next; i++) {
      const y = ys[i];
      if (!known(y)) continue;
      sx += xs[i];
      sy += y;
      n++;
    }
    const ax = xs[last],
      ay = ys[last];
    let best = -1,
      pick = -1,
      gap = -1;
    for (let i = start; i < end; i++) {
      const y = ys[i];
      if (!known(y)) {
        gap = i;
        continue;
      }
      const area = !n
        ? Math.abs(y)
        : Math.abs(
            (ax - sx / n) * (y - (known(ay) ? ay : y)) -
              (ax - xs[i]) * (sy / n - (known(ay) ? ay : y)),
          );
      if (area > best) {
        best = area;
        pick = i;
      }
    }
    if (gap >= 0 && pick >= 0)
      out.push(Math.min(gap, pick), Math.max(gap, pick));
    else out.push(pick >= 0 ? pick : gap);
    if (pick >= 0) last = pick;
  }
  out.push(to);
  return out;
}

/** Lowest and highest sample in each of `columns` buckets, for dense signals. */
export function envelope(ys: Sampled, columns: number) {
  const n = Math.max(1, Math.floor(columns));
  const low = new Float32Array(n).fill(NaN),
    high = new Float32Array(n).fill(NaN);
  for (let c = 0; c < n; c++) {
    const from = Math.floor((c * ys.length) / n),
      to = Math.max(from + 1, Math.floor(((c + 1) * ys.length) / n));
    for (let i = from; i < to && i < ys.length; i++) {
      const y = ys[i];
      if (!known(y)) continue;
      if (!(low[c] <= y)) low[c] = y;
      if (!(high[c] >= y)) high[c] = y;
    }
  }
  return { low, high };
}

export interface Bins {
  readonly edges: readonly number[];
  readonly counts: readonly number[];
}
/** Equal bins on round edges. The last bin includes its upper edge. */
export function histogram(values: Sampled, target = 12, step?: number): Bins {
  let lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!known(v)) continue;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  if (lo > hi) return { edges: [], counts: [] };
  let size = step;
  if (!size) {
    const raw = (hi - lo || 1) / target,
      p = 10 ** Math.floor(Math.log10(raw));
    size = p * ([1, 2, 2.5, 5].find((m) => m * p >= raw * 0.999) ?? 10);
  }
  const first = Math.floor(lo / size + 1e-9);
  const n = Math.max(1, Math.ceil(hi / size - 1e-9) - first);
  const counts = new Array<number>(n).fill(0);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (known(v))
      counts[
        Math.max(0, Math.min(n - 1, Math.floor(v / size + 1e-9) - first))
      ]++;
  }
  const edges = Array.from({ length: n + 1 }, (_, i) =>
    Number(((first + i) * size).toPrecision(12)),
  );
  return { edges, counts };
}

/** A fixed-length live history. Pushing never moves or allocates; `x` and each
 * `y` are views in time order that stay valid until the next push. */
export function createLiveSeries(keys: readonly string[], capacity: number) {
  // Twice the length lets a window slide before one copy back to the start.
  const size = Math.max(2, Math.floor(capacity));
  const xs = new Float64Array(size * 2);
  const ys = keys.map(() => new Float64Array(size * 2));
  let start = 0,
    length = 0,
    version = 0;
  let views: { x: Float64Array; y: Float64Array[] } | undefined;
  return {
    keys,
    push(x: number, values: ArrayLike<number | null | undefined>) {
      if (start + length === size * 2) {
        const from = start + (length === size ? 1 : 0);
        for (const a of [xs, ...ys]) a.copyWithin(0, from, start + length);
        length -= from - start;
        start = 0;
      }
      const i = start + length;
      xs[i] = x;
      ys.forEach((a, k) => {
        a[i] = values[k] ?? NaN;
      });
      if (length === size) start++;
      else length++;
      version++;
      views = undefined;
    },
    clear() {
      start = length = 0;
      version++;
      views = undefined;
    },
    /** Changes with every push, so a chart can reuse its last layout. */
    get version() {
      return version;
    },
    get length() {
      return length;
    },
    get views() {
      return (views ??= {
        x: xs.subarray(start, start + length),
        y: ys.map((a) => a.subarray(start, start + length)),
      });
    },
  };
}
export type LiveSeries = ReturnType<typeof createLiveSeries>;

/** Ease a displayed number toward its latest reading. Returns the value to draw
 * and asks for another frame only while it is still moving. */
export function createEase(milliseconds = 180) {
  const shown = new Map<string, { value: number; at: number }>();
  return (
    key: string,
    target: number,
    now: number,
    invalidate: () => void,
    reducedMotion = false,
  ) => {
    const last = shown.get(key);
    if (!last || reducedMotion || !Number.isFinite(target + last.value)) {
      shown.set(key, { value: target, at: now });
      return target;
    }
    const k = 1 - Math.exp((-3 * Math.max(0, now - last.at)) / milliseconds);
    let value = last.value + (target - last.value) * k;
    if (Math.abs(target - value) <= Math.abs(target) * 0.0005 + 1e-6)
      value = target;
    else invalidate();
    last.value = value;
    last.at = now;
    return value;
  };
}
