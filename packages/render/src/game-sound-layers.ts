export type Layer = {
  duration: number;
  level: number;
  start: number;
  attack: number;
} & ({ from: number; to: number } | { low: number; high: number });

export const pitch = (
  from: number,
  to: number,
  duration: number,
  level: number,
  start = 0,
  attack = 0.003,
): Layer => ({ from, to, duration, level, start, attack });
export const air = (
  low: number,
  high: number,
  duration: number,
  level: number,
  start = 0,
  attack = 0.002,
): Layer => ({ low, high, duration, level, start, attack });
export const tap = (
  frequency: number,
  duration: number,
  level: number,
  start = 0,
): Layer => pitch(frequency, frequency * 0.997, duration, level, start);
export const latch = (start: number, volume = 1) => [
  air(1100, 6800, 0.06, 0.12 * volume, start),
  pitch(720, 290, 0.072, 0.052 * volume, start),
  tap(1620, 0.09, 0.019 * volume, start + 0.008),
];
