import {
  SharedWorldStore,
  type SharedWorldSnapshot,
  type SharedWorldTable,
} from "./shared-world-store";

const TABLES: readonly SharedWorldTable[] = [
  "admission",
  "shipMotion",
  "shipDescription",
  "bodyMotion",
  "bodyDescription",
];
const key = (
  table: SharedWorldTable,
  row: SharedWorldSnapshot[SharedWorldTable][number],
) =>
  table === "admission"
    ? (row as SharedWorldSnapshot["admission"][number]).characterId
    : table.startsWith("ship")
      ? (row as SharedWorldSnapshot["shipMotion"][number]).shipId
      : (row as SharedWorldSnapshot["bodyMotion"][number]).bodyId;

function filterSystemRows<T extends { systemId: string }>(
  rows: readonly T[],
  systemId: string | undefined,
): readonly T[] {
  if (!systemId || rows.length === 0) return [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i]!.systemId !== systemId) {
      return rows.filter((row) => row.systemId === systemId);
    }
  }
  return rows;
}

/** Stable renderer-facing cache. Select only the active admitted socket, never
 * the pending replacement. This is presentation filtering, not authorization. */
export function createSharedWorldPresentation(now?: () => number) {
  const store = new SharedWorldStore(now);
  let source: SharedWorldStore | undefined;
  let unsubscribe: (() => void) | undefined;
  let generation = 0;
  let sourceEpoch: number | undefined;
  let context: string | undefined;
  let disposed = false;
  let lastSourceSnapshot: SharedWorldSnapshot | undefined;
  const lastTableRows: Record<
    SharedWorldTable,
    Map<string, SharedWorldSnapshot[SharedWorldTable][number]>
  > = {
    admission: new Map(),
    shipMotion: new Map(),
    shipDescription: new Map(),
    bodyMotion: new Map(),
    bodyDescription: new Map(),
  };

  /** Syncs a single table in-place and reports whether entity membership changed
   * (insertions or removals). Pure pose/value ticks update existing keys without
   * rebuilding maps or invalidating dependent description tables. */
  function syncTable(
    table: SharedWorldTable,
    nextRows: readonly SharedWorldSnapshot[SharedWorldTable][number][],
  ): boolean {
    const map = lastTableRows[table];
    if (nextRows.length === map.size) {
      let allKnown = true;
      for (let i = 0; i < nextRows.length; i++) {
        if (!map.has(key(table, nextRows[i]!))) {
          allKnown = false;
          break;
        }
      }
      if (allKnown) {
        for (let i = 0; i < nextRows.length; i++) {
          const row = nextRows[i]!;
          const id = key(table, row);
          // Frozen source row references are identical when unchanged, avoiding O(N*fields) re-checks.
          if (map.get(id) !== row) {
            map.set(id, row);
            store.upsert<SharedWorldTable>(table, row);
          }
        }
        return false;
      }
    }

    const nextIds = new Set<string>();
    let membershipChanged = false;
    for (let i = 0; i < nextRows.length; i++) {
      const row = nextRows[i]!;
      const id = key(table, row);
      nextIds.add(id);
      const prev = map.get(id);
      if (prev === undefined) {
        membershipChanged = true;
        map.set(id, row);
        store.upsert<SharedWorldTable>(table, row);
      } else if (prev !== row) {
        map.set(id, row);
        store.upsert<SharedWorldTable>(table, row);
      }
    }
    for (const id of [...map.keys()]) {
      if (!nextIds.has(id)) {
        membershipChanged = true;
        map.delete(id);
        store.remove(table, id);
      }
    }
    return membershipChanged;
  }

  function sync(
    selected: SharedWorldStore | undefined,
    epoch: number,
    replacing = false,
  ) {
    if (disposed || source !== selected || generation !== epoch) return;
    const snapshot = selected?.getSnapshot();
    const admission = snapshot?.admission[0];
    const nextContext = admission
      ? `${admission.characterId}/${admission.shipId}/${admission.systemId}/${admission.revision}`
      : undefined;
    const reset =
      replacing || sourceEpoch !== snapshot?.epoch || context !== nextContext;
    const prevSnapshot = reset ? undefined : lastSourceSnapshot;
    sourceEpoch = snapshot?.epoch;
    context = nextContext;
    lastSourceSnapshot = snapshot;

    const shipMotionChanged =
      reset || prevSnapshot?.shipMotion !== snapshot?.shipMotion;
    const bodyMotionChanged =
      reset || prevSnapshot?.bodyMotion !== snapshot?.bodyMotion;
    const admissionChanged =
      reset || prevSnapshot?.admission !== snapshot?.admission;

    // Cell subscriptions overlap while retiring. System transfer must remove the
    // old system immediately, including its otherwise unscoped descriptions.
    const shipMotion = shipMotionChanged
      ? snapshot
        ? filterSystemRows(snapshot.shipMotion, admission?.systemId)
        : []
      : undefined;
    const bodyMotion = bodyMotionChanged
      ? snapshot
        ? filterSystemRows(snapshot.bodyMotion, admission?.systemId)
        : []
      : undefined;

    store.batch(() => {
      if (reset) {
        store.beginEpoch();
        for (const table of TABLES) lastTableRows[table].clear();
      }
      if (admissionChanged)
        syncTable("admission", admission ? [admission] : []);
      const shipMembershipChanged = shipMotionChanged
        ? syncTable("shipMotion", shipMotion!)
        : false;
      const bodyMembershipChanged = bodyMotionChanged
        ? syncTable("bodyMotion", bodyMotion!)
        : false;
      const shipDescChanged =
        reset ||
        shipMembershipChanged ||
        prevSnapshot?.shipDescription !== snapshot?.shipDescription;
      const bodyDescChanged =
        reset ||
        bodyMembershipChanged ||
        prevSnapshot?.bodyDescription !== snapshot?.bodyDescription;
      if (shipDescChanged) {
        const ships = lastTableRows.shipMotion;
        const shipDescription =
          snapshot?.shipDescription.filter((row) => ships.has(row.shipId)) ??
          [];
        syncTable("shipDescription", shipDescription);
      }
      if (bodyDescChanged) {
        const bodies = lastTableRows.bodyMotion;
        const bodyDescription =
          snapshot?.bodyDescription.filter((row) => bodies.has(row.bodyId)) ??
          [];
        syncTable("bodyDescription", bodyDescription);
      }
    });
  }
  function select(next: SharedWorldStore | undefined) {
    if (disposed || source === next) return;
    unsubscribe?.();
    unsubscribe = undefined;
    source = next;
    const epoch = ++generation;
    if (next) unsubscribe = next.subscribe(() => sync(next, epoch));
    sync(next, epoch, true);
  }
  function dispose() {
    if (disposed) return;
    select(undefined);
    disposed = true;
    unsubscribe?.();
    unsubscribe = undefined;
    store.dispose();
  }
  return { store, select, dispose };
}
