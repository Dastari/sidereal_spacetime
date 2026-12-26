export function median(values: readonly number[]) {
  const a = [...values].sort((x, y) => x - y),
    mid = Math.floor(a.length / 2);
  return a.length ? (a[mid]! + a[a.length - 1 - mid]!) / 2 : NaN;
}

/** A 30 Hz step falls on alternate 60 Hz pictures. Keep both halves
 * together even if one is slow. A lost timestamp invalidates its batch. */
export function frameCost(cardMs: number[], expected: number) {
  if (
    cardMs.length !== expected ||
    expected % 2 ||
    cardMs.some((v) => !Number.isFinite(v) || v <= 0)
  )
    return NaN;
  return median(
    Array.from(
      { length: expected / 2 },
      (_, i) => (cardMs[i * 2]! + cardMs[i * 2 + 1]!) / 2,
    ),
  );
}

/** Compare neighbours in time so a change in card clock between rounds
 * doesn't get mistaken for motion. Spread is the median absolute deviation. */
export function motionCost(still: number[], moving: number[]) {
  const deltas = moving.map((v, i) => v - still[i]!).filter(Number.isFinite),
    by = median(deltas);
  return {
    by,
    spread: median(deltas.map((d) => Math.abs(d - by))),
    pairs: deltas.length,
  };
}
