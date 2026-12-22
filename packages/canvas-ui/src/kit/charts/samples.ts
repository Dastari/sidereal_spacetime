/** Sample readings for the gallery. Repeatable, and never shown in the game. */
export function noise(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const series = (
  n: number,
  make: (i: number, random: () => number) => number,
  seed = 1,
) => {
  const random = noise(seed);
  return Array.from({ length: n }, (_, i) => make(i, random));
};
/** A wandering value held inside a range. */
export function walk(
  n: number,
  start: number,
  step: number,
  lo: number,
  hi: number,
  seed = 1,
) {
  let v = start;
  return series(
    n,
    (_, random) =>
      (v = Math.max(lo, Math.min(hi, v + (random() - 0.5) * 2 * step))),
    seed,
  );
}
/** 14 March, 08:00 ship time. */
export const shift = Date.UTC(2318, 2, 14, 8);
export const minutes = (n: number, every = 1) =>
  Float64Array.from({ length: n }, (_, i) => shift + i * every * 60_000);

export interface Market {
  x: Float64Array;
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
  average: number[];
}
export function market(n: number, start = 412, seed = 7): Market {
  const random = noise(seed);
  const m: Market = {
    x: Float64Array.from({ length: n }, (_, i) => i),
    open: [],
    high: [],
    low: [],
    close: [],
    volume: [],
    average: [],
  };
  let last = start,
    trend = 0;
  for (let i = 0; i < n; i++) {
    trend = trend * 0.9 + (random() - 0.48) * 2.4;
    const open = last,
      close = Math.max(40, open + trend + (random() - 0.5) * 9);
    m.open.push(open);
    m.close.push(close);
    m.high.push(Math.max(open, close) + random() * 6);
    m.low.push(Math.min(open, close) - random() * 6);
    m.volume.push(
      Math.round(900 + random() * 1500 + Math.abs(close - open) * 260),
    );
    const recent = m.close.slice(-12);
    m.average.push(i < 11 ? NaN : recent.reduce((a, b) => a + b, 0) / 12);
    last = close;
  }
  return m;
}
