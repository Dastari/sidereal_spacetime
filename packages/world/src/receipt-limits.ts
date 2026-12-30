/** The receipts that let a client repeat a request safely are kept for the newest requests only.
 * Money and goods have their own records, which stay. */
export const RECEIPTS_KEPT = 128;
/** Age limit (7 days) strictly for proven non-resettable monotonic-revision rolling retry buffers.
 * Correctness keys (money, items, access grants, migrations, upgrades, audit/restore history, and
 * ship-upgrade-resettable tables) are NEVER deleted by age (#3084). */
export const RECEIPT_MAX_AGE_MICROS = 7n * 24n * 3_600_000_000n;
/** A long list from before shrinks bit by bit, so that no single request does all of it. */
const DROPPED_AT_ONCE = 64;

/** Makes room for one more. Call it before the insert, with the rows of one player.
 * When `nowMicros` is supplied (monotonic-revision retry buffers only), also drops
 * receipts older than `maxAgeMicros` while preserving legacy `createdMicros === 0n` rows. */
export function makeRoomForReceipt<T extends { createdMicros: bigint }>(
  rows: Iterable<T>,
  drop: (row: T) => void,
  most = RECEIPTS_KEPT,
  nowMicros?: bigint,
  maxAgeMicros = RECEIPT_MAX_AGE_MICROS,
) {
  const all = [...rows];
  let remaining = all;
  let removed = 0;
  if (nowMicros !== undefined && nowMicros > maxAgeMicros) {
    const cutoff = nowMicros - maxAgeMicros;
    const dropped = new Set<T>();
    for (const row of all) {
      if (removed >= DROPPED_AT_ONCE) break;
      if (row.createdMicros > 0n && row.createdMicros < cutoff) {
        drop(row);
        dropped.add(row);
        removed++;
      }
    }
    if (dropped.size) remaining = all.filter((r) => !dropped.has(r));
  }
  const over = remaining.length - most + 1;
  if (over <= 0) return;
  const budget = Math.max(0, DROPPED_AT_ONCE - removed);
  if (budget <= 0) return;
  remaining.sort((a, b) =>
    a.createdMicros < b.createdMicros
      ? -1
      : a.createdMicros > b.createdMicros
        ? 1
        : 0,
  );
  for (const row of remaining.slice(0, Math.min(over, budget))) drop(row);
}

/** Count-only room maker for receipt tables ordered by `revision` (never deleted by age). */
export function makeRoomForRevisionReceipt<T extends { revision: bigint }>(
  rows: Iterable<T>,
  drop: (row: T) => void,
  most = RECEIPTS_KEPT,
) {
  const all = [...rows],
    over = all.length - most + 1;
  if (over <= 0) return;
  all.sort((a, b) =>
    a.revision < b.revision ? -1 : a.revision > b.revision ? 1 : 0,
  );
  for (const row of all.slice(0, Math.min(over, DROPPED_AT_ONCE))) drop(row);
}

/** Reading every receipt of a player for each one more is most of the work of a shot. */
export const RECEIPTS_BETWEEN = 32;
const written = new Map<string, number>();
/** Reset amortized pruning counters (tests only). */
export function resetReceiptCounters() {
  written.clear();
}
function shouldPruneNow(scopeKey: string): boolean {
  const n = written.get(scopeKey) ?? 0;
  if (!n && written.size >= 4096) written.clear();
  written.set(scopeKey, (n + 1) % RECEIPTS_BETWEEN);
  return !n;
}
/** For high-frequency rolling-cap receipts: looks at the list only at the first request this
 * instance of the module sees for `scopeKey`, and then at every 32nd, so up to 31 more are kept
 * for a while (never fewer than `most`). */
export function makeRoomNowAndThen<T extends { createdMicros: bigint }>(
  scopeKey: string,
  rows: () => Iterable<T>,
  drop: (row: T) => void,
  most = RECEIPTS_KEPT,
  nowMicros?: bigint,
) {
  if (shouldPruneNow(scopeKey))
    makeRoomForReceipt(rows(), drop, most, nowMicros);
}
/** Amortized 1-in-32 count-only pruning for `revision`-ordered receipt tables (never age-pruned). */
export function makeRoomNowAndThenByRevision<T extends { revision: bigint }>(
  scopeKey: string,
  rows: () => Iterable<T>,
  drop: (row: T) => void,
  most = RECEIPTS_KEPT,
) {
  if (shouldPruneNow(scopeKey)) makeRoomForRevisionReceipt(rows(), drop, most);
}

/** Strictly non-resettable monotonic-revision rolling retry tables eligible for 7-day age expiry.
 * - `combatReceipt`: guarded by `weaponEnergy.revision` on immutable item UUID (never reset, even on ship upgrade).
 * - `characterSelectionReceipt`: guarded by `activeCharacterSession.revision` on account Identity (never reset).
 * All correctness keys, money/item/grant/migration/audit/restore tables, and ship-upgrade-resettable tables
 * (`interactionReceipt`, `compartmentVentReceipt`) are explicitly excluded (#3084). */
export const AGE_PRUNED_RECEIPT_TABLES = [
  ["combatReceipt", "id"],
  ["characterSelectionReceipt", "key"],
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
 * at most `DROPPED_AT_ONCE` rows older than `maxAgeMicros` so dormant players'
 * old retry receipts never accumulate unboundedly in SpacetimeDB memory. */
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
