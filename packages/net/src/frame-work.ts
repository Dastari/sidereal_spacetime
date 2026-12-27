import type { DbConnection } from "./generated";

// Keep the SDK view before ship-sight replaces four tables with joined rows.
// Never expose the original view or pass any row or context to the profiler.
const sources = new WeakMap<DbConnection, object>();
export function rememberFrameSource(connection: DbConnection) {
  sources.set(connection, connection.db);
}

// Count deferred publications separately from synchronous row handlers.
export const publications = new WeakMap<object, () => () => void>();

interface Table {
  applyOperations(...args: unknown[]): { cb: () => void }[];
}

/** SDK 2.19 applies a batch synchronously and returns one callback per
 * delivered row (including a single callback for a primary-key update).
 * Measure cache writes separately from the subscriber work they trigger.
 * Decode, transport and time awaiting a message are outside these scopes. */
export function observeRowWork(
  connection: DbConnection,
  store: object | undefined,
  add: (rows: number, netMs: number, storesMs: number, updates: number) => void,
  byTable?: (name: string, rows: number, ms: number) => void,
) {
  const restore: (() => void)[] = [];
  let dispatching = 0;
  function beginPublication() {
    const start = performance.now();
    return () => add(0, 0, dispatching ? 0 : performance.now() - start, 1);
  }
  const db = sources.get(connection);
  for (const source of [connection.db, store]) {
    if (!source) continue;
    publications.set(source, beginPublication);
    restore.push(() => publications.delete(source));
  }
  if (db)
    for (const [name, table] of Object.entries(db) as [string, Table][]) {
      if (typeof table?.applyOperations !== "function") continue;
      const apply = table.applyOperations;
      const timed: Table["applyOperations"] = function (this: Table, ...args) {
        const start = performance.now();
        const events = apply.apply(this, args);
        const elapsed = performance.now() - start;
        add(events.length, elapsed, 0, 0);
        if (events.length) byTable?.(name, events.length, elapsed);
        for (const event of events) {
          const dispatch = event.cb;
          event.cb = () => {
            const from = performance.now();
            dispatching++;
            try {
              dispatch();
            } finally {
              dispatching--;
              if (dispatching === 0) add(0, 0, performance.now() - from, 0);
            }
          };
        }
        return events;
      };
      table.applyOperations = timed;
      restore.push(() => {
        if (table.applyOperations === timed) table.applyOperations = apply;
      });
    }
  return () => {
    for (const undo of restore) undo();
  };
}
