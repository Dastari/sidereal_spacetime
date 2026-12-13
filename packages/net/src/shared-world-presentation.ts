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

  function syncTable(
    table: SharedWorldTable,
    nextRows: readonly SharedWorldSnapshot[SharedWorldTable][number][],
  ) {
    const prevMap = lastTableRows[table];
    const nextMap = new Map<
      string,
      SharedWorldSnapshot[SharedWorldTable][number]
    >();
    for (const row of nextRows) nextMap.set(key(table, row), row);
    for (const id of prevMap.keys()) {
      if (!nextMap.has(id)) store.remove(table, id);
    }
    for (const [id, row] of nextMap) {
      // Frozen source row references are identical when unchanged, avoiding O(N*fields) re-checks.
      if (prevMap.get(id) === row) continue;
      store.upsert<SharedWorldTable>(table, row);
    }
    lastTableRows[table] = nextMap;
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
    const shipDescChanged =
      reset ||
      shipMotionChanged ||
      prevSnapshot?.shipDescription !== snapshot?.shipDescription;
    const bodyDescChanged =
      reset ||
      bodyMotionChanged ||
      prevSnapshot?.bodyDescription !== snapshot?.bodyDescription;
    const admissionChanged =
      reset || prevSnapshot?.admission !== snapshot?.admission;

    // Cell subscriptions overlap while retiring. System transfer must remove the
    // old system immediately, including its otherwise unscoped descriptions.
    const shipMotion = shipMotionChanged
      ? admission
        ? snapshot!.shipMotion.filter(
            (row) => row.systemId === admission.systemId,
          )
        : []
      : undefined;
    const bodyMotion = bodyMotionChanged
      ? admission
        ? snapshot!.bodyMotion.filter(
            (row) => row.systemId === admission.systemId,
          )
        : []
      : undefined;

    store.batch(() => {
      if (reset) {
        store.beginEpoch();
        for (const table of TABLES) lastTableRows[table].clear();
      }
      if (admissionChanged)
        syncTable("admission", admission ? [admission] : []);
      if (shipMotionChanged) syncTable("shipMotion", shipMotion!);
      if (bodyMotionChanged) syncTable("bodyMotion", bodyMotion!);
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
