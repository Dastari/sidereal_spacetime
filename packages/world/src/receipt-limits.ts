/** The receipts that let a client repeat a request safely are kept for the newest requests only.
 * Money and goods have their own records, which stay. */
export const RECEIPTS_KEPT = 128;
/** Age limit (7 days) for pure revision-guarded / ephemeral retry receipts.
 * A browser WebSocket retry can never arrive a week later, and revision-checked
 * reducers stay safe without older receipts. Money, item-transfer, migration and
 * operator-audit tables are deliberately excluded from age expiry (#3084). */
export const RECEIPT_MAX_AGE_MICROS = 7n * 24n * 3_600_000_000n;
/** A long list from before shrinks bit by bit, so that no single request does all of it. */
const DROPPED_AT_ONCE = 64;

/** Makes room for one more. Call it before the insert, with the rows of one player.
 * When `nowMicros` is supplied, also drops receipts older than `maxAgeMicros`. */
export function makeRoomForReceipt<T extends { createdMicros: bigint }>(
  rows: Iterable<T>,
  drop: (row: T) => void,
  most = RECEIPTS_KEPT,
  nowMicros?: bigint,
  maxAgeMicros = RECEIPT_MAX_AGE_MICROS,
) {
  const all = [...rows];
  const dropped = new Set<T>();
  let removed = 0;
  if (nowMicros !== undefined && nowMicros > maxAgeMicros) {
    const cutoff = nowMicros - maxAgeMicros;
    for (const row of all) {
      if (removed >= DROPPED_AT_ONCE) break;
      if (row.createdMicros > 0n && row.createdMicros < cutoff) {
        drop(row);
        dropped.add(row);
        removed++;
      }
    }
  }
  const remaining = dropped.size ? all.filter((r) => !dropped.has(r)) : all;
  const over = remaining.length - most + 1;
  if (over <= 0) return;
  remaining.sort((a, b) =>
    a.createdMicros < b.createdMicros
      ? -1
      : a.createdMicros > b.createdMicros
        ? 1
        : 0,
  );
  const budget = Math.max(0, DROPPED_AT_ONCE - removed);
  for (const row of remaining.slice(0, Math.min(over, budget))) drop(row);
}

/** Safe revision-guarded / ephemeral retry receipt tables eligible for periodic age expiry.
 * Excludes all financial, item-transfer, one-time grant/migration, and operator-audit tables. */
export const AGE_PRUNED_RECEIPT_TABLES = [
  ["editReceipt", "id"],
  ["combatReceipt", "id"],
  ["interactionReceipt", "id"],
  ["evaSuitReceipt", "id"],
  ["evaTetherReceipt", "key"],
  ["shipDockingReceipt", "key"],
  ["characterSelectionReceipt", "key"],
  ["compartmentVentReceipt", "id"],
  ["constructionPassengerReceipt", "id"],
  ["shipJumpDriveReceipt", "key"],
  ["transitGateReceipt", "key"],
  ["shipVoxelRepairReceipt", "operationId"],
] as const;

const SWEEP_INTERVAL_MICROS = 60_000_000n;
let lastSweepMicros = 0n;
let sweepIndex = 0;

/** Reset periodic sweep cursor (tests only). */
export function resetReceiptSweep() {
  lastSweepMicros = 0n;
  sweepIndex = 0;
}

/** Bounded background age sweep: visits one eligible table per minute and deletes
 * at most `DROPPED_AT_ONCE` rows older than `maxAgeMicros` so disconnected players'
 * old retry receipts never accumulate unboundedly. */
export function pruneExpiredReceipts(
  db: Record<string, unknown>,
  nowMicros: bigint,
  options?: { force?: boolean; maxAgeMicros?: bigint },
): number {
  const maxAge = options?.maxAgeMicros ?? RECEIPT_MAX_AGE_MICROS;
  if (nowMicros <= maxAge) return 0;
  if (!options?.force && nowMicros - lastSweepMicros < SWEEP_INTERVAL_MICROS)
    return 0;
  lastSweepMicros = nowMicros;
  const cutoff = nowMicros - maxAge;
  const [tableName, pk] =
    AGE_PRUNED_RECEIPT_TABLES[sweepIndex++ % AGE_PRUNED_RECEIPT_TABLES.length]!;
  const table = db[tableName] as
    | ({
        iter?: () => Iterable<Record<string, unknown>>;
      } & Record<string, { delete?: (key: unknown) => unknown }>)
    | undefined;
  const del = table?.[pk]?.delete;
  if (!table?.iter || !del) return 0;
  const expired: unknown[] = [];
  for (const row of table.iter()) {
    const created = row.createdMicros;
    if (typeof created === "bigint" && created > 0n && created < cutoff) {
      expired.push(row[pk]);
      if (expired.length >= DROPPED_AT_ONCE) break;
    }
  }
  for (const key of expired) del.call(table[pk], key);
  return expired.length;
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
