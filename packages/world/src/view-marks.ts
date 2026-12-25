/**
 * One reading of a fast table for all viewers (#616).
 *
 * Every player's view used to read the motion and the jets of every ship by itself, so twenty players
 * among a hundred ships read two thousand ships at every step. Now the first view after a change reads
 * them and the others take the same answer.
 *
 * SpacetimeDB runs a view again when a row it read has changed. A view that takes the shared answer has
 * read one row only, the mark of its topic. So whoever writes such rows also calls `noteChange`: one
 * small write for each transaction, and none while nothing changes. The answer lives in the memory of
 * this module and counts for exactly one mark.
 */
import type { Infer, InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import type { viewMark } from "./ship-place-tables";
import { rowsOfStep } from "./step-memory";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
/** Small databases of older tests have no marks: every view then reads for itself. */
type MarkDb = Partial<Pick<Db, "viewMark">>;
type Mark = Infer<typeof viewMark.rowType>["mark"];

/** Which jets fire, and the slow lists that name the jets of a ship (`shownJets`). */
export const JETS = "jets",
  JET_ORDERS = "jet-orders";
const NOTED = Symbol("noted topics");
/** Marks this module gave out, also in a transaction that was undone: none is ever used twice. */
const given = new Map<string, Mark>();
const answers = new Map<string, { mark: Mark; rows: unknown }>();

/** Something under this topic was written. `atLeast` keeps apart what two processes of the module give
 * out, where that matters (access-marks.ts). */
export function noteChange(db: object, topic: string, atLeast: Mark = 0n) {
  const table = (db as MarkDb).viewMark;
  if (!table) return;
  const noted = rowsOfStep(db, NOTED, () => new Set<string>());
  if (noted?.has(topic)) return;
  noted?.add(topic);
  const old = table.id.find(topic),
    last = given.get(topic) ?? 0n,
    next = (old && old.mark > last ? old.mark : last) + 1n,
    mark = next > atLeast ? next : atLeast;
  given.set(topic, mark);
  if (old) table.id.update({ id: topic, mark });
  else table.insert({ id: topic, mark });
}
/** The present mark of a topic. */
export const markNow = (db: object, topic: string): Mark | undefined =>
  (db as MarkDb).viewMark?.id.find(topic)?.mark;
/** What `read` says, read once for all views until the topic changes. For views only
 * (`remembers`, ship-place.ts): inside a reducer the mark may already be older than the rows. */
export function sharedRows<T>(db: object, topic: string, read: () => T): T {
  const row = (db as MarkDb).viewMark?.id.find(topic);
  if (!row) return read();
  const known = answers.get(topic);
  if (known?.mark === row.mark) return known.rows as T;
  const rows = read();
  if (answers.size >= 64) answers.clear();
  answers.set(topic, { mark: row.mark, rows });
  return rows;
}
