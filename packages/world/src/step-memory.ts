/**
 * What one world step already knows of rows that many of its parts ask for (#616). A lookup in the
 * database is a call to the host and decodes the whole row, and a step asked for the same ships
 * hundreds of times.
 *
 * Only a module through which every write of its table goes may keep rows here, and it notes each write.
 * The memory lives for one step of one transaction, so it can never show another moment of the world.
 */
let memory: { db: object; kept: Map<symbol, unknown> } | undefined;

/** Runs a world step that may remember rows. */
export function rememberingRows<T>(db: object, run: () => T): T {
  const outer = memory;
  memory = { db, kept: new Map() };
  try {
    return run();
  } finally {
    memory = outer;
  }
}
/** What this step keeps under `key`, read at the first question. Undefined outside a step. */
export function rowsOfStep<T>(
  db: object | undefined,
  key: symbol,
  read: () => T,
): T | undefined {
  if (!db || memory?.db !== db) return undefined;
  let rows = memory.kept.get(key) as T | undefined;
  if (rows === undefined) memory.kept.set(key, (rows = read()));
  return rows;
}
/** Before rows are deleted by the name of their table: the rest of the step asks the database. */
export function forgetRowsOfStep(db: object) {
  if (memory?.db === db) memory = undefined;
}
