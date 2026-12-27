import { ago, memoryLook } from "./chart-memory";
export type EchoAge = { seenMs?: number; appearedMs?: number };
export const ageOf = (seenMs: number, now = Date.now()) => {
  const seconds = Math.max(0, Math.floor((now - seenMs) / 1000));
  return seconds < 90 ? seconds + "s ago" : ago(seconds);
};
/** Match appear-fade's half-second, 8x8 ordered dots on a canvas glyph.
 * The old fix remains as a dim, hollow outline. Labels stay legible. */
export function echoShare({ seenMs, appearedMs }: EchoAge, now = Date.now()) {
  if (seenMs) {
    const age = Math.max(0, now - seenMs);
    return Math.max(
      1 - age / 500,
      0.5 * memoryLook({ ageS: age / 1000 }).alpha,
    );
  }
  return appearedMs ? Math.max(0, Math.min(1, (now - appearedMs) / 500)) : 1;
}
const dots = Array.from({ length: 64 }, (_, i) => {
  let x = i % 8,
    y = i >> 3,
    n = 0;
  for (let k = 0; k < 3; k++, x >>= 1, y >>= 1)
    n = 4 * n + [0, 2, 3, 1][(x & 1) + 2 * (y & 1)]!;
  return n;
});
export function echoClip(c: CanvasRenderingContext2D, echo: EchoAge) {
  const share = echoShare(echo);
  if (share === 1) return;
  c.beginPath();
  for (let y = -13; y < 13; y++)
    for (let x = -13; x < 13; x++)
      if (dots[(y & 7) * 8 + (x & 7)]! < share * 64) c.rect(x, y, 1, 1);
  c.clip();
}
