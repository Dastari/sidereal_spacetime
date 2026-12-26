import type { DbConnection } from "./generated";

// Keep the SDK view before ship-sight replaces four tables with joined rows.
// Never expose the original view or pass any row or context to the profiler.
const sources = new WeakMap<DbConnection, object>();
export function rememberFrameSource(connection: DbConnection) {
  sources.set(connection, connection.db);
}

interface Table {
  applyOperations(...args: unknown[]): {cb: () => void}[];
}

/** SDK 2.19 applies a batch synchronously and returns one callback per
 * delivered row (including a single callback for a primary-key update).
 * Measure cache writes separately from the subscriber work they trigger.
 * Decode, transport and time awaiting a message are outside these scopes. */
export function observeRowWork(
  connection: DbConnection,
  add: (rows: number, netMs: number, storesMs: number) => void,
) {
  const restore: (() => void)[] = [];
  const db = sources.get(connection);
  if (db) for (const table of Object.values(db) as Table[]) {
    if (typeof table?.applyOperations !== "function") continue;
    const apply = table.applyOperations;
    const timed: Table["applyOperations"] = function (...args) {
      const start = performance.now();
      const events = apply.apply(this, args);
      add(events.length, performance.now() - start, 0);
      for (const event of events) {
        const dispatch = event.cb;
        event.cb = () => {
          const from = performance.now();
          try { dispatch(); } finally { add(0,0,performance.now()-from); }
        };
      }
      return events;
    };
    table.applyOperations = timed;
    restore.push(() => {
      if (table.applyOperations === timed) table.applyOperations = apply;
    });
  }
  return () => {for(const undo of restore)undo()};
}
