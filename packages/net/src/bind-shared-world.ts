import type { DbConnection } from "./generated";
import { createConnectionResources } from "./connection-resources";
import { crewSight } from "./crew-sight";
import { shipSight } from "./ship-sight";
import {
  SharedWorldStore,
  type SharedWorldSnapshot,
  type SharedWorldTable,
} from "./shared-world-store";
import {
  createWorldSubscriptions,
  type AcceptedEvaObserver,
} from "./world-subscriptions";

type Row<K extends SharedWorldTable> = SharedWorldSnapshot[K][number];
export interface SharedWorldReadiness {
  getSnapshot(): boolean;
  subscribe(listener: () => void): () => void;
}
interface AggregateTable<R> {
  iter(): Iterable<R>;
  onInsert(fn: (context: unknown, row: R) => void): void;
  onUpdate(fn: (context: unknown, old: R, row: R) => void): void;
  onDelete(fn: (context: unknown, row: R) => void): void;
  removeOnInsert(fn: (context: unknown, row: R) => void): void;
  removeOnUpdate(fn: (context: unknown, old: R, row: R) => void): void;
  removeOnDelete(fn: (context: unknown, row: R) => void): void;
}

/** Bind only after socket admission proof. Every socket gets a separate store:
 * pending token renewal must not erase the still-active connection's presentation.
 * SDK aggregate events own row removal across overlapping cell subscriptions. */
export function bindSharedWorld(options: {
  connection: Pick<DbConnection, "db" | "subscriptionBuilder" | "reducers"> & {
    isActive?: boolean;
  };
  resources: ReturnType<typeof createConnectionResources>;
  onError?: (message: string) => void;
}) {
  const { connection, resources } = options;
  // Before anything reads `connection.db`: it holds the joined ship tables from here on.
  const sight = shipSight(connection);
  crewSight(connection)?.start(resources);
  const store = new SharedWorldStore();
  let disposed = false;
  let baselineApplied = false;
  const readinessListeners = new Set<() => void>();
  const readiness: SharedWorldReadiness = {
    getSnapshot: () => baselineApplied,
    subscribe(listener) {
      if (disposed) return () => {};
      readinessListeners.add(listener);
      return () => {
        readinessListeners.delete(listener);
      };
    },
  };
  function setReady(value: boolean) {
    if (value === baselineApplied) return;
    baselineApplied = value;
    for (const listener of [...readinessListeners]) listener();
  }
  let removers: (() => void)[] = [];
  const tables = {
    admission: connection.db.ownWorldAdmission,
    shipMotion: connection.db.visibleShipMotion,
    shipDescription: connection.db.visibleShipDescriptions,
    bodyMotion: connection.db.visibleBodyMotion,
    bodyDescription: connection.db.visibleBodyDescriptions,
  } satisfies { [K in SharedWorldTable]: AggregateTable<Row<K>> };
  const evaTable: AggregateTable<AcceptedEvaObserver> =
    connection.db.ownEvaBody;
  const subscriptions = createWorldSubscriptions({
    inTransit: (id) =>
      [...(connection.db.ownSupercruise?.iter() ?? [])].some(
        (r) => r.shipId === id && !r.reason,
      ),
    store,
    resources,
    onError: options.onError,
    onBaselineApplied: (replayed) => {
      if (disposed || connection.isActive === false) return;
      if (replayed) hydrate(store.getEpoch());
      setReady(true);
    },
    transport: {
      subscribe: (queries, callbacks) =>
        connection
          .subscriptionBuilder()
          .onApplied(callbacks.applied)
          .onError(callbacks.error)
          .subscribe(queries),
    },
    onEpoch(epoch) {
      setReady(false);
      // The adapter installs the new admission after this callback returns.
      // Rebind immediately, but defer hydration to avoid recursive context resets.
      rebind(epoch);
      queueMicrotask(() => hydrate(epoch));
    },
  });
  const current = (epoch: number) =>
    !disposed && epoch === store.getEpoch() && subscriptions.getState().running;
  function observe(epoch: number) {
    if (!current(epoch)) return;
    const snapshot = store.getSnapshot();
    const admission = snapshot.admission[0];
    if (!admission) return; // An empty initial cache is not a revocation.
    subscriptions.acceptObserver(
      admission,
      snapshot.shipMotion.find(
        (row) =>
          row.shipId === admission.shipId &&
          row.systemId === admission.systemId,
      ),
      epoch,
    );
    for (const row of evaTable.iter())
      subscriptions.acceptEvaObserver(row, epoch);
  }
  let currentAdmission: Row<"admission"> | undefined;
  /** The server took the admission away: nothing of the world shows until the next one. */
  let revoked = false;
  let observeQueued = false;
  function scheduleObserve(epoch: number) {
    if (observeQueued) return;
    observeQueued = true;
    queueMicrotask(() => {
      observeQueued = false;
      observe(epoch);
    });
  }
  function upsert<K extends SharedWorldTable>(
    table: K,
    row: Row<K>,
    epoch: number,
    live = false,
  ) {
    if (!current(epoch)) return;
    if (table === "admission") {
      currentAdmission = row as Row<"admission">;
      subscriptions.acceptObserver(row as Row<"admission">, undefined, epoch);
      if (revoked) {
        revoked = false;
        hydrate(store.getEpoch());
      } else observe(store.getEpoch());
    } else if (!revoked) {
      let changed = false;
      if (live)
        store.defer(() => {
          changed = store.upsert<SharedWorldTable>(table, row, epoch);
        });
      else changed = store.upsert<SharedWorldTable>(table, row, epoch);
      if (changed && table === "shipMotion") {
        const motion = row as Row<"shipMotion">;
        if (
          currentAdmission &&
          motion.shipId === currentAdmission.shipId &&
          motion.systemId === currentAdmission.systemId
        ) {
          if (live) scheduleObserve(epoch);
          else observe(epoch);
        }
      }
    }
  }
  function attach<K extends SharedWorldTable>(
    key: K,
    table: AggregateTable<Row<K>>,
    epoch: number,
  ) {
    const insert = (_: unknown, row: Row<K>) => upsert(key, row, epoch, true);
    const update = (_: unknown, _old: Row<K>, row: Row<K>) =>
      upsert(key, row, epoch, true);
    const remove = (_: unknown, row: Row<K>) => {
      if (!current(epoch)) return;
      const id =
        key === "admission"
          ? (row as Row<"admission">).characterId
          : key.startsWith("ship")
            ? (row as Row<"shipMotion">).shipId
            : (row as Row<"bodyMotion">).bodyId;
      if (key === "admission") {
        if (store.remove(key, id, epoch)) {
          currentAdmission = undefined;
          revoked = true;
          // Nothing of the world stays, but the server is still asked: the same
          // socket gets a new admission when the character enters again.
          subscriptions.reset(true);
        }
      } else {
        store.defer(() => {
          store.remove(key, id, epoch);
        });
      }
    };
    table.onInsert(insert);
    table.onUpdate(update);
    table.onDelete(remove);
    removers.push(() => {
      table.removeOnInsert(insert);
      table.removeOnUpdate(update);
      table.removeOnDelete(remove);
    });
  }
  function detach() {
    for (const remove of removers) remove();
    removers = [];
  }
  function rebind(epoch: number) {
    detach();
    if (disposed) return;
    attach("admission", tables.admission, epoch);
    attach("shipMotion", tables.shipMotion, epoch);
    attach("shipDescription", tables.shipDescription, epoch);
    attach("bodyMotion", tables.bodyMotion, epoch);
    attach("bodyDescription", tables.bodyDescription, epoch);
    const change = () => observe(epoch);
    const remove = (_: unknown, row: AcceptedEvaObserver) => {
      if (!current(epoch)) return;
      const admission = store.getSnapshot().admission[0];
      if (
        row.characterId !== admission?.characterId ||
        row.systemId !== admission.systemId
      )
        return;
      subscriptions.acceptEvaObserver(undefined, epoch);
      observe(epoch);
    };
    evaTable.onInsert(change);
    evaTable.onUpdate(change);
    evaTable.onDelete(remove);
    removers.push(() => {
      evaTable.removeOnInsert(change);
      evaTable.removeOnUpdate(change);
      evaTable.removeOnDelete(remove);
    });
  }
  function hydrate(epoch: number) {
    if (!current(epoch)) return;
    store.batch(() => {
      for (const row of tables.admission.iter())
        upsert("admission", row, epoch);
      for (const row of tables.shipMotion.iter())
        upsert("shipMotion", row, epoch);
      for (const row of tables.shipDescription.iter())
        upsert("shipDescription", row, epoch);
      for (const row of tables.bodyMotion.iter())
        upsert("bodyMotion", row, epoch);
      for (const row of tables.bodyDescription.iter())
        upsert("bodyDescription", row, epoch);
    });
    observe(epoch);
  }
  function onDisconnect(preserveBaseline: boolean) {
    if (disposed) return;
    currentAdmission = undefined;
    setReady(false);
    subscriptions.suspendForReconnect(preserveBaseline);
  }
  function resumeAfterReconnect() {
    if (disposed) return;
    subscriptions.resumeAfterReconnect();
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    detach();
    subscriptions.dispose();
    setReady(false);
    readinessListeners.clear();
  }
  resources.listen(dispose);
  sight.start(resources);
  rebind(store.getEpoch());
  hydrate(store.getEpoch());
  return {
    store,
    subscriptions,
    readiness,
    onDisconnect,
    resumeAfterReconnect,
    dispose,
  };
}
