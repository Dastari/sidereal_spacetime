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

/** Reading every receipt of a player for each one more is most of the work of a shot. */
export const RECEIPTS_BETWEEN = 32;
const written = new Map<string, number>();
/** For what is asked many times a second: looks at the list only at the first request this instance
 * of the module sees from a player, and then at every 32nd, so up to 31 more are kept for a while. */
export function makeRoomNowAndThen<T extends { createdMicros: bigint }>(
  player: string,
  rows: () => Iterable<T>,
  drop: (row: T) => void,
) {
  const n = written.get(player) ?? 0;
  if (!n && written.size >= 1024) written.clear();
  written.set(player, (n + 1) % RECEIPTS_BETWEEN);
  if (!n) makeRoomForReceipt(rows(), drop);
}
