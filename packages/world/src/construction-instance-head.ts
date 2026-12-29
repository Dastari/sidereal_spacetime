/**
 * What a ship is, without its plan (#616).
 *
 * A `construction_instance` row holds the whole layout of a ship, about 30 KB. Almost every view asks
 * for it only to learn whose ship it is and at which revision, for every player at every step.
 * `construction_instance_head` repeats the short columns.
 *
 * Views do not read it by name: `auth.gameView` hands them a `ctx.db.constructionInstance` that answers
 * from this row and reads the real one only when a view uses `documentJson` or `idMapJson`. So a view
 * always returns what it returned before. Copying such a row reads the plan: name the fields instead.
 *
 * `construction_instance` stays the authority. Reducers read and write it, and every write goes through
 * `saveInstance` or `insertInstance`, which bring the short row along in the same transaction. Whoever
 * moves all rows of a ship by the names of their tables (`WIPED_SHIP_TABLES`) moves both.
 */
import { noteShipParts, shipPlan } from "./ship-parts-kept";
import type { Identity } from "spacetimedb";
import type { Infer, InferSchema, ReducerCtx } from "spacetimedb/server";
import type { constructionInstanceHead } from "./construction-tables";
import type world from "./index";
import { oncePerRun } from "./view-run";

type Head = Infer<typeof constructionInstanceHead.rowType>;
type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Instance = NonNullable<
  ReturnType<Db["constructionInstance"]["id"]["find"]>
>;
/** Small databases of older tests have no short rows; everything then reads the long ones. */
type HeadDb = Pick<Db, "constructionInstance"> &
  Partial<Pick<Db, "constructionInstanceHead">>;

const headOf = ({ documentJson: _, idMapJson: __, ...head }: Instance): Head =>
  head;
function syncHead(db: HeadDb, row: Instance) {
  const heads = db.constructionInstanceHead;
  if (!heads) return;
  if (heads.id.find(row.id)) heads.id.update(headOf(row));
  else heads.insert(headOf(row));
}
/** The one way to add a ship's plan. Some callers describe only the tables they use. */
export function insertInstance(ctx: { db: object }, row: Instance) {
  noteShipParts(ctx.db, row.id);
  const db = ctx.db as HeadDb,
    saved = db.constructionInstance.insert(row);
  syncHead(db, row);
  return saved;
}
/** The one way to change it. Guarantees `revision` advances whenever `documentJson`
 * changes without a new `blueprintSha256`, so view caches keyed by `(id, revision)`
 * and `(blueprintId, blueprintSha256)` never serve a stale document. */
export function saveInstance(ctx: { db: object }, row: Instance) {
  noteShipParts(ctx.db, row.id);
  const db = ctx.db as HeadDb;
  const prev = db.constructionInstance.id.find(row.id);
  const next =
    prev &&
    prev.documentJson !== row.documentJson &&
    prev.revision === row.revision &&
    prev.blueprintSha256 === row.blueprintSha256
      ? { ...row, revision: row.revision + 1n }
      : row;
  const saved = db.constructionInstance.id.update(next);
  syncHead(db, next);
  return saved;
}
/** World step: fills the table after an upgrade. Costs two counts when nothing is missing. */
export function fillInstanceHeads(db: HeadDb) {
  const heads = db.constructionInstanceHead;
  if (!heads || heads.count() === db.constructionInstance.count()) return;
  for (const { id } of [...heads.iter()])
    if (!db.constructionInstance.id.find(id)) heads.id.delete(id);
  for (const row of db.constructionInstance.iter()) syncHead(db, row);
}

/** The whole row, whose plan is read only when somebody asks for it. */
function headedInstance(db: HeadDb, head: Head): Instance {
  let row: Instance | null | undefined;
  const exact = () => (row ??= shipPlan(db, head.id));
  return Object.defineProperties({ ...head } as Instance, {
    // Enumerable on purpose: a view that copies the row gets a true copy.
    documentJson: {
      enumerable: true,
      get: () => exact()?.documentJson ?? "",
    },
    idMapJson: { enumerable: true, get: () => exact()?.idMapJson ?? "" },
  });
}
/**
 * `db.constructionInstance` for views. A key without a short row falls back to the real table, which
 * covers the moment between an upgrade and the first world step.
 */
export function headedInstances(db: HeadDb) {
  const heads = db.constructionInstanceHead!,
    real = db.constructionInstance,
    /** Until the first step after an upgrade an owner may have a short row for some ships only. */
    filled = () => heads.count() === real.count();
  return {
    id: {
      find: oncePerRun((id: string) => {
        const head = heads.id.find(id);
        return head ? headedInstance(db, head) : real.id.find(id);
      }),
    },
    by_owner: {
      filter: (owner: Identity) =>
        filled()
          ? [...heads.by_owner.filter(owner)].map((h) => headedInstance(db, h))
          : real.by_owner.filter(owner),
    },
    iter: () => real.iter(),
    count: () => real.count(),
  };
}
