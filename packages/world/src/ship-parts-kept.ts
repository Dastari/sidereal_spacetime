/**
 * Rows of a ship that change only when something is built, damaged or switched, kept from one world step
 * to the next (#616). A step read the plan of every flying ship (56 KB), its compiled flight (22 KB), its
 * 25 devices and its 20 engines to learn that none had changed.
 *
 * A row in `view_mark` says which version of these rows counts: every write goes through this file and
 * moves the mark, so a step reads one small row for each ship.
 *
 * Commands and views take the same rows: walking asked for the plan of the ship at every short step, and
 * the views of whoever walks did too. A view reads the mark, so it runs again when the rows change.
 *
 * Only rows that are saved for good are kept. A step may still fail, and then its writes and its marks
 * are gone, and a write in another process of the module gets the same mark (this one never uses a number
 * twice). So whoever wrote rows of a ship asks the database for them until the next scheduled step, which
 * is a new transaction.
 *
 * As with ships at rest (ship-rest.ts), each ship is read again every ten seconds. That finds rows an
 * operator changed by hand; a difference also logs a warning, for it may be a write that forgot this file.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { REST_SAFETY_INTERVAL_TICKS, shipRestSlot } from "./ship-rest";
import { remembers } from "./ship-place";
import { rowsOfStep } from "./step-memory";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
/** Small databases of older tests have no marks: every step then reads for itself. */
type MarkDb = Partial<Pick<Db, "viewMark">>;

const KEYS = {
  shipPowerDevice: "id",
  constructionFlightFitting: "id",
  constructionFlightBinding: "shipId",
  constructionFlightCompiled: "shipId",
  shipSystemsState: "shipId",
} as const satisfies Partial<Record<keyof Db, string>>;
type PartTable = keyof typeof KEYS;
/** The plan of a ship is written by construction-instance-head.ts, which notes it. */
type KeptTable = PartTable | "constructionInstance";
type PartRow<T extends KeptTable> = Parameters<Db[T]["insert"]>[0];

interface Kept {
  mark: bigint;
  /** The step that reads everything again. */
  until: number;
  rows: Map<KeptTable, readonly object[]>;
  /** What an expired entry held: the same rows again stay the same objects. */
  before?: ReadonlyMap<KeptTable, readonly object[]>;
}
const AGAIN = Number(REST_SAFETY_INTERVAL_TICKS);
const kept = new Map<string, Kept>();
/** The ships this step asked for; `null` for those it must ask the database about. */
const ASKED = Symbol("kept ship parts"),
  NOTED = Symbol("noted ship parts");
let steps = 0,
  highest = 0n;
/** Ships whose rows a view or a command found changed by hand. The next step that asks for them says so. */
const byHand = new Set<string>();
/** Ships written here since the last scheduled step began. Nobody knows yet whether that lasts. */
const unsure = new Set<string>();

const asked = (db: object) =>
  rowsOfStep(db, ASKED, () => {
    steps++;
    return new Map<string, Kept | null>();
  });
const topicOf = (shipId: string) => "parts|" + shipId;

/** A scheduled step begins, and with it a new transaction: what the database shows now is saved. */
export function trustShipParts() {
  unsure.clear();
}
/** Something in the rows of this ship was written, also by the name of its table. */
export function noteShipParts(db: object, shipId: string) {
  const table = (db as MarkDb).viewMark;
  if (!table) return;
  const noted = rowsOfStep(db, NOTED, () => new Set<string>());
  if (noted?.has(shipId)) return;
  noted?.add(shipId);
  asked(db)?.set(shipId, null);
  unsure.add(shipId);
  const id = topicOf(shipId),
    old = table.id.find(id);
  if (old && old.mark > highest) highest = old.mark;
  const row = { id, mark: ++highest };
  if (old) table.id.update(row);
  else table.insert(row);
}
/** The ship is out of the world for good, and its rows with it: nobody asks for its mark again. */
export function forgetShipParts(db: object, shipId: string) {
  asked(db)?.set(shipId, null);
  unsure.add(shipId);
  kept.delete(shipId);
  (db as MarkDb).viewMark?.id.delete(topicOf(shipId));
}
/** Before rows that name their table only by a string are written, one by one or all of a ship. */
export function notePartRow(
  db: object,
  table: string,
  row: Record<string, unknown>,
) {
  if (table === "constructionInstance") noteShipParts(db, String(row.id));
  else if (table in KEYS) noteShipParts(db, String(row.shipId));
}

type Writes<T extends PartTable> = {
  readonly [K in T]: { insert(row: PartRow<T>): unknown };
};
const keyOf = (db: object, table: PartTable) =>
  (db as Record<string, Record<string, object>>)[table][KEYS[table]] as {
    update(row: object): unknown;
    delete(id: string): unknown;
  };
export function insertPart<T extends PartTable>(
  db: Writes<T>,
  table: T,
  row: PartRow<T>,
) {
  noteShipParts(db, row.shipId);
  db[table].insert(row);
}
export function updatePart<T extends PartTable>(
  db: { readonly [K in T]: object },
  table: T,
  row: PartRow<T>,
) {
  noteShipParts(db, row.shipId);
  keyOf(db, table).update(row);
}
export function deletePart<T extends PartTable>(
  db: { readonly [K in T]: object },
  table: T,
  row: PartRow<T>,
) {
  noteShipParts(db, row.shipId);
  keyOf(db, table).delete(
    (row as Record<string, unknown>)[KEYS[table]] as string,
  );
}

const same = (a: unknown, b: unknown) =>
  Object.is(a, b) || !!(a as { isEqual?(b: unknown): boolean })?.isEqual?.(b);
const sameRows = (a: readonly object[], b: readonly object[]) =>
  a.length === b.length &&
  a.every((row, i) =>
    Object.entries(b[i]).every(([key, value]) =>
      same((row as Record<string, unknown>)[key], value),
    ),
  );
/** What is kept of a ship under its present mark. Only steps keep anything of a ship without one: they
 * read it again after a while, and a view would never hear of a change. */
function keptOf(
  marks: NonNullable<MarkDb["viewMark"]>,
  shipId: string,
  inStep: boolean,
): Kept | null {
  const found = marks.id.find(topicOf(shipId))?.mark;
  if (found === undefined && !inStep) return null;
  const mark = found ?? 0n,
    old = kept.get(shipId);
  if (old?.mark === mark && steps < old.until) return old;
  const entry: Kept = {
    mark,
    until: steps + (old ? AGAIN : 1 + Number(shipRestSlot(shipId))),
    rows: new Map(),
    before: old?.mark === mark ? old.rows : undefined,
  };
  if (!old && kept.size >= 512) kept.clear();
  kept.set(shipId, entry);
  return entry;
}
/** `read` says which rows of `table` this ship has. They are read again when the mark has moved. The
 * rows are frozen, and the same list means unchanged rows. */
export function shipParts<T extends KeptTable>(
  db: object,
  shipId: string,
  table: T,
  read: () => Iterable<PartRow<T>>,
): readonly PartRow<T>[] {
  const marks = (db as MarkDb).viewMark;
  if (!marks) return [...read()];
  const step = asked(db);
  // Moves the mark, so that every view that showed the old rows runs again.
  if (step && byHand.delete(shipId)) noteShipParts(db, shipId);
  let entry = step?.get(shipId);
  if (entry === undefined) {
    entry = unsure.has(shipId) ? null : keptOf(marks, shipId, !!step);
    step?.set(shipId, entry);
  }
  if (!entry) return [...read()];
  const had = entry.rows.get(table);
  if (had) return had as readonly PartRow<T>[];
  let rows: readonly PartRow<T>[] = Object.freeze([...read()]);
  for (const row of rows) Object.freeze(row);
  const before = entry.before?.get(table) as typeof rows | undefined;
  if (before && sameRows(before, rows)) rows = before;
  else if (before) {
    console.warn(`[ship-parts] ${table} of ${shipId} changed without a mark`);
    if (step) noteShipParts(db, shipId);
    else byHand.add(shipId);
  }
  entry.rows.set(table, rows);
  return rows;
}
/** Who holds the flight computer of a ship, what its hull and engines weigh and push, or what its
 * systems were compiled to. */
export const shipPart = <
  T extends
    | "constructionFlightBinding"
    | "constructionFlightCompiled"
    | "shipSystemsState",
>(
  db: {
    readonly [K in T]: {
      shipId: { find(id: string): PartRow<T> | null | undefined };
    };
  },
  table: T,
  shipId: string,
): PartRow<T> | null =>
  shipParts(db, shipId, table, () => {
    const row = db[table].shipId.find(shipId);
    return row ? [row] : [];
  })[0] ?? null;
/** The ship as it is built, with its whole plan: about 56 KB. A view gets the short row, whose plan is
 * read when it is used (construction-instance-head.ts), and that read comes here. */
export function shipPlan(
  db: object,
  shipId: string,
): PartRow<"constructionInstance"> | null {
  const { id } = (db as Pick<Db, "constructionInstance">).constructionInstance;
  if (remembers(db)) return id.find(shipId) ?? null;
  return (
    shipParts(db, shipId, "constructionInstance", () => {
      const row = id.find(shipId);
      return row ? [row] : [];
    })[0] ?? null
  );
}
/** The engines, thrusters and computers built into a ship. */
export const flightFittings = (
  db: Pick<Db, "constructionFlightFitting">,
  shipId: string,
) =>
  shipParts(db, shipId, "constructionFlightFitting", () =>
    db.constructionFlightFitting.by_ship.filter(shipId),
  );
