/**
 * Rows of a ship that change only when something is built, damaged or switched, kept from one world step
 * to the next (#616). A step read the 25 device rows of every flying ship to learn that none had changed.
 *
 * A row in `view_mark` says which version of these rows counts: every write goes through this file and
 * moves the mark, so a step reads one small row for each ship. Marks are never used twice, also not after
 * a transaction that was undone, and a step that wrote such a row itself asks the database for the rest
 * of its run.
 *
 * As with ships at rest (ship-rest.ts), each ship is read again every ten seconds. That finds rows an
 * operator changed by hand; a difference also logs a warning, for it may be a write that forgot this file.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { REST_SAFETY_INTERVAL_TICKS, shipRestSlot } from "./ship-rest";
import { rowsOfStep } from "./step-memory";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
/** Small databases of older tests have no marks: every step then reads for itself. */
type MarkDb = Partial<Pick<Db, "viewMark">>;

const KEYS = {
  shipPowerDevice: "id",
} as const satisfies Partial<Record<keyof Db, string>>;
type PartTable = keyof typeof KEYS;
type PartRow<T extends PartTable> = Parameters<Db[T]["insert"]>[0];

interface Kept {
  mark: bigint;
  /** The step that reads everything again. */
  until: number;
  rows: Map<PartTable, readonly object[]>;
  /** What an expired entry held: the same rows again stay the same objects. */
  before?: ReadonlyMap<PartTable, readonly object[]>;
}
const AGAIN = Number(REST_SAFETY_INTERVAL_TICKS);
const kept = new Map<string, Kept>();
/** The ships this step asked for; `null` after a write. */
const ASKED = Symbol("kept ship parts");
let steps = 0,
  highest = 0n;

const asked = (db: object) =>
  rowsOfStep(db, ASKED, () => {
    steps++;
    return new Map<string, Kept | null>();
  });
const topicOf = (shipId: string) => "parts|" + shipId;

/** Something in the rows of this ship was written, also by the name of its table. */
export function noteShipParts(db: object, shipId: string) {
  const table = (db as MarkDb).viewMark;
  if (!table) return;
  const step = asked(db);
  if (step?.get(shipId) === null) return;
  step?.set(shipId, null);
  const id = topicOf(shipId),
    old = table.id.find(id);
  if (old && old.mark > highest) highest = old.mark;
  const row = { id, mark: ++highest };
  if (old) table.id.update(row);
  else table.insert(row);
}
/** Before rows that name their table only by a string are written, one by one or all of a ship. */
export function notePartRow(
  db: object,
  table: string,
  row: Record<string, unknown>,
) {
  if (table in KEYS) noteShipParts(db, String(row.shipId));
}

type Writer<T extends PartTable> = Record<string, unknown> & {
  insert(row: PartRow<T>): PartRow<T>;
};
type Key = { update(row: object): unknown; delete(id: string): unknown };
export function insertPart<T extends PartTable>(
  db: Pick<Db, T>,
  table: T,
  row: PartRow<T>,
) {
  noteShipParts(db, row.shipId);
  return (db[table] as unknown as Writer<T>).insert(row);
}
export function updatePart<T extends PartTable>(
  db: Pick<Db, T>,
  table: T,
  row: PartRow<T>,
) {
  noteShipParts(db, row.shipId);
  ((db[table] as unknown as Writer<T>)[KEYS[table]] as Key).update(row);
}
export function deletePart<T extends PartTable>(
  db: Pick<Db, T>,
  table: T,
  row: PartRow<T>,
) {
  noteShipParts(db, row.shipId);
  ((db[table] as unknown as Writer<T>)[KEYS[table]] as Key).delete(
    (row as unknown as Record<string, string>)[KEYS[table]],
  );
}

const sameRows = (a: readonly object[], b: readonly object[]) =>
  a.length === b.length &&
  a.every((row, i) =>
    Object.entries(b[i]).every(
      ([key, value]) => (row as Record<string, unknown>)[key] === value,
    ),
  );
/** `read` says which rows of `table` this ship has. A world step takes them from the last one while the
 * mark stands; anybody else always reads. The rows are frozen, and the same list means unchanged rows. */
export function shipParts<T extends PartTable>(
  db: object,
  shipId: string,
  table: T,
  read: () => Iterable<PartRow<T>>,
): readonly PartRow<T>[] {
  const marks = (db as MarkDb).viewMark,
    step = marks && asked(db);
  if (!step) return [...read()];
  let entry = step.get(shipId);
  if (entry === undefined) {
    const mark = marks.id.find(topicOf(shipId))?.mark ?? 0n,
      known = kept.get(shipId);
    if (known?.mark === mark && steps < known.until) entry = known;
    else {
      entry = {
        mark,
        until: steps + (known ? AGAIN : 1 + Number(shipRestSlot(shipId))),
        rows: new Map(),
        before: known?.mark === mark ? known.rows : undefined,
      };
      if (!known && kept.size >= 512) kept.clear();
      kept.set(shipId, entry);
    }
    step.set(shipId, entry);
  }
  if (!entry) return [...read()];
  let rows = entry.rows.get(table) as readonly PartRow<T>[] | undefined;
  if (!rows) {
    rows = [...read()].map((row) => Object.freeze(row));
    const before = entry.before?.get(table);
    if (before && sameRows(before, rows))
      rows = before as readonly PartRow<T>[];
    else if (before)
      console.warn(`[ship-parts] ${table} of ${shipId} changed without a mark`);
    entry.rows.set(table, Object.freeze(rows));
  }
  return rows;
}
