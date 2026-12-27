/** The receipts that let a client repeat a request safely are kept for the newest requests only.
 * Money and goods have their own records, which stay. */
export const RECEIPTS_KEPT = 128;
/** A long list from before shrinks bit by bit, so that no single request does all of it. */
const DROPPED_AT_ONCE = 64;

/** Makes room for one more. Call it before the insert, with the rows of one player. */
export function makeRoomForReceipt<T extends { createdMicros: bigint }>(
  rows: Iterable<T>,
  drop: (row: T) => void,
  most = RECEIPTS_KEPT,
) {
  const all = [...rows],
    over = all.length - most + 1;
  if (over <= 0) return;
  all.sort((a, b) =>
    a.createdMicros < b.createdMicros
      ? -1
      : a.createdMicros > b.createdMicros
        ? 1
        : 0,
  );
  for (const row of all.slice(0, Math.min(over, DROPPED_AT_ONCE))) drop(row);
}
