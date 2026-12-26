import {
  spatialCell,
  neighboringSpatialCells,
} from "@sidereal/sim/spatial-cells";
import {
  createConnectionResources,
  subscriptionErrorMessage,
  type RetainedSubscription,
} from "./connection-resources";
import {
  SharedWorldStore,
  type SharedAdmission,
  type SharedShipMotion,
} from "./shared-world-store";

/** These are PUBLIC FILTERED VIEW names, not authoritative base tables. The
 * server must register these exact names and regenerate bindings before wiring. */
export const SHARED_VIEW_SQL = Object.freeze({
  admission: "own_world_admission",
  /** The part for this player alone; ship-sight.ts brings the rest and joins both. */
  ships: "near_ship_motion",
  shipDescriptions: "visible_ship_descriptions",
  bodies: "visible_body_motion",
  bodyDescriptions: "visible_body_descriptions",
});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Accepted world coordinates from the actor-scoped own_eva_body view. */
export interface AcceptedEvaObserver {
  characterId: string;
  systemId: string;
  x: number;
  y: number;
  serverTick: bigint;
  revision: bigint;
}
function quotedId(id: string): string {
  if (!uuid.test(id)) throw Error("Invalid shared-world UUID");
  return `'${id}'`;
}
export function sharedCellQueries(
  systemId: string,
  point: { x: number; y: number },
): string[] {
  const system = quotedId(systemId);
  return neighboringSpatialCells(spatialCell(point)).map(
    ({ cellX, cellY }) =>
      `SELECT * FROM ${SHARED_VIEW_SQL.ships} WHERE system_id = ${system} AND cell_x = ${cellX} AND cell_y = ${cellY}`,
  );
}
/** SDK 2.10+/2.19.0 SubscriptionHandle has unsubscribeThen. Waiting for its acknowledgement
 * bounds retiring scopes too, rather than accumulating unsubscribe requests. */
export interface WorldSubscriptionHandle extends RetainedSubscription {
  unsubscribeThen(onEnd: () => void): void;
}
export interface WorldSubscriptionTransport {
  subscribe(
    queries: string[],
    callbacks: {
      applied(): void;
      error(context: { event?: unknown }): void;
    },
  ): WorldSubscriptionHandle;
}
type Scope = {
  name: string;
  kind: "baseline" | "own" | "cells";
  key: string;
  phase: "pending" | "active" | "retiring";
  retireRequested: boolean;
  handle?: RetainedSubscription;
};
let nextAdapterId = 0;
/** One socket owns this adapter. Feed ACCEPTED own world motion, never predicted
 * transforms or renderer interpolation. Queries narrow egress; only views authorize.
 * Aggregate SDK table events feed SharedWorldStore separately: a scope ending must
 * never directly delete cached entities that an overlapping scope still includes. */
export function createWorldSubscriptions(options: {
  transport: WorldSubscriptionTransport;
  resources: ReturnType<typeof createConnectionResources>;
  store: SharedWorldStore;
  onError?: (message: string) => void;
  /** Rebind current socket's aggregate listeners to the new store epoch; callbacks
   * from an old socket must retain their old generation and must remain rejected. */
  onEpoch?: (epoch: number) => void;
  /** An empty applied admission view still establishes absence authoritatively.
   * `replayed` is true when SDK automatic reconnect replayed a retained baseline. */
  onBaselineApplied?: (replayed?: boolean) => void;
  inTransit?: (shipId: string) => boolean;
}) {
  const { store, resources, transport } = options;
  const prefix = `shared-world-${++nextAdapterId}-`;
  const scopes = new Set<Scope>();
  let serial = 0,
    running = true,
    suspended = false,
    disposed = false,
    pumping = false,
    transportGeneration = 0;
  let admission: SharedAdmission | undefined;
  let ownMotion: SharedShipMotion | undefined;
  let ownEva: AcceptedEvaObserver | undefined;
  let desiredCell: string | undefined;
  const selectObserver = () => {
    const point = ownEva ?? ownMotion;
    if (!admission || !point) {
      desiredCell = undefined;
      return;
    }
    // Own motion stays subscribed. Never churn nine nearby queries every 50 ms
    // or feed interest from a predicted route. EVA has its own observer.
    if (!ownEva && options.inTransit?.(admission.shipId)) {
      desiredCell = undefined;
      return;
    }
    const cell = spatialCell(point);
    desiredCell = `${admission.systemId}/${cell.cellX}/${cell.cellY}`;
  };
  // Boarding the same ship advances the admission revision, but changes neither
  // filtered query. Retiring both scopes would briefly delete the ship (#1926).
  const contextKey = (a: SharedAdmission) =>
    `${a.characterId}/${a.shipId}/${a.systemId}`;
  const end = (scope: Scope) => {
    scopes.delete(scope);
    pump();
  };
  const retire = (scope: Scope) => {
    if (scope.retireRequested) return;
    scope.retireRequested = true;
    scope.phase = "retiring";
    resources.remove(scope.name);
  };
  const clearStore = () => {
    const epoch = store.beginEpoch();
    options.onEpoch?.(epoch);
    return epoch;
  };
  const halt = (message?: string) => {
    running = false;
    admission = undefined;
    ownMotion = undefined;
    ownEva = undefined;
    desiredCell = undefined;
    for (const scope of [...scopes]) retire(scope);
    clearStore();
    if (message) options.onError?.(message);
  };
  function open(kind: Scope["kind"], key: string, queries: string[]) {
    const scope: Scope = {
      name: prefix + ++serial,
      kind,
      key,
      phase: "pending",
      retireRequested: false,
    };
    scopes.add(scope);
    try {
      // SDK callbacks are asynchronous. Deferring also handles deterministic fake
      // transports and prevents a callback racing assignment of the retained handle.
      const raw = transport.subscribe(queries, {
        applied: () => {
          const appliedGeneration = transportGeneration;
          queueMicrotask(() => {
            if (appliedGeneration !== transportGeneration) return;
            if (!scopes.has(scope)) return;
            if (!resources.applied(scope.handle!)) return;
            if (disposed || scope.retireRequested) {
              retire(scope);
              return;
            }
            const replayed = kind === "baseline" && suspended;
            if (replayed) {
              suspended = false;
              running = true;
            }
            if (!running || suspended) {
              retire(scope);
              return;
            }
            scope.phase = "active";
            if (kind === "baseline") options.onBaselineApplied?.(replayed);
            if (kind === "cells") {
              // Preserve the previous coverage until the replacement is applied.
              for (const old of scopes)
                if (
                  old !== scope &&
                  old.kind === "cells" &&
                  old.phase === "active"
                )
                  retire(old);
            }
            pump();
          });
        },
        error: (context) => {
          const errorGeneration = transportGeneration;
          queueMicrotask(() => {
            if (errorGeneration !== transportGeneration) return;
            if (!scopes.has(scope)) return;
            const wasRetired = scope.retireRequested;
            scopes.delete(scope);
            resources.remove(scope.name);
            if (!wasRetired && (running || suspended) && !disposed) {
              suspended = false;
              halt(subscriptionErrorMessage(context));
            } else pump();
          });
        },
      });
      scope.handle = {
        isActive: () => raw.isActive(),
        isEnded: () => raw.isEnded(),
        unsubscribe: () => raw.unsubscribeThen(() => end(scope)),
      };
      resources.retain(scope.name, scope.handle);
    } catch (error) {
      scopes.delete(scope);
      halt(
        error instanceof Error ? error.message : "World subscription failed",
      );
    }
  }
  function pump() {
    if (!running || suspended || disposed || pumping) return;
    pumping = true;
    try {
      // At most one baseline and one own-motion handle, including pending release.
      if (![...scopes].some((s) => s.kind === "baseline")) {
        open("baseline", "baseline", [
          `SELECT * FROM ${SHARED_VIEW_SQL.admission}`,
          `SELECT * FROM ${SHARED_VIEW_SQL.shipDescriptions}`,
          `SELECT * FROM ${SHARED_VIEW_SQL.bodyDescriptions}`,
          // The present view includes bounded charted planets/stars outside nearby
          // cells. Keep it subscribed until a separate keyed chart-motion view exists.
          `SELECT * FROM ${SHARED_VIEW_SQL.bodies}`,
        ]);
      }
      if (!running || !admission) return;
      let own = [...scopes].find((s) => s.kind === "own");
      if (!own) {
        open("own", contextKey(admission), [
          `SELECT * FROM ${SHARED_VIEW_SQL.ships} WHERE ship_id = ${quotedId(admission.shipId)} AND system_id = ${quotedId(admission.systemId)}`,
          `SELECT * FROM own_eva_body WHERE character_id = ${quotedId(admission.characterId)} AND system_id = ${quotedId(admission.systemId)}`,
        ]);
        own = [...scopes].find((s) => s.kind === "own");
      }
      if (
        own?.phase !== "active" ||
        own.key !== contextKey(admission) ||
        !ownMotion ||
        !desiredCell
      )
        return;
      const cells = [...scopes].filter((s) => s.kind === "cells");
      // Two nine-cell sets maximum, including pending apply AND retiring scopes.
      // While either awaits transport acknowledgment, only the latest desired cell
      // is kept. There is no queue of intermediate crossings.
      if (
        cells.length >= 2 ||
        cells.some((s) => s.phase === "pending") ||
        cells.some((s) => s.key === desiredCell && !s.retireRequested)
      )
        return;
      open(
        "cells",
        desiredCell,
        sharedCellQueries(admission.systemId, ownEva ?? ownMotion),
      );
    } finally {
      pumping = false;
    }
  }
  const reset = (preserveBaseline = false) => {
    if (disposed) return store.getEpoch();
    running = false;
    admission = undefined;
    ownMotion = undefined;
    ownEva = undefined;
    desiredCell = undefined;
    // Admission/descriptions/charted bodies are context-independent queries:
    // their server-filtered rows change atomically with accepted admission. Keep
    // this handle so unsubscribe cannot masquerade as authoritative revocation.
    for (const scope of [...scopes])
      if (!preserveBaseline || scope.kind !== "baseline") retire(scope);
    const epoch = clearStore();
    running = true;
    pump();
    if (
      preserveBaseline &&
      [...scopes].some(
        (scope) => scope.kind === "baseline" && scope.phase === "active",
      )
    )
      options.onBaselineApplied?.();
    return epoch;
  };
  /** Clear cached state and dynamic scopes on transport loss. When `preserveBaseline`
   * is true, retain the baseline handle for SDK replay; otherwise retire all scopes so
   * proof-gated OIDC reconnects re-subscribe only after session proof binds. */
  const suspendForReconnect = (preserveBaseline: boolean) => {
    if (disposed) return store.getEpoch();
    transportGeneration++;
    suspended = true;
    running = false;
    admission = undefined;
    ownMotion = undefined;
    ownEva = undefined;
    desiredCell = undefined;
    for (const scope of [...scopes]) {
      if (preserveBaseline && scope.kind === "baseline") {
        scope.phase = "pending";
      } else {
        scope.retireRequested = true;
        scope.phase = "retiring";
        scopes.delete(scope);
        resources.remove(scope.name, true);
      }
    }
    return clearStore();
  };
  /** Resume subscriptions after a proof-gated reconnect has verified the socket. */
  const resumeAfterReconnect = () => {
    if (disposed) return;
    suspended = false;
    running = true;
    pump();
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    suspended = false;
    halt();
  };
  resources.listen(dispose);
  pump();
  return {
    /** Called first with admission alone to bootstrap own-motion subscription,
     * then on each accepted own row. Stale socket epochs and out-of-order motion
     * cannot change cells. Admission removal revokes all shared subscriptions. */
    acceptObserver(
      next: SharedAdmission | undefined,
      motion?: SharedShipMotion,
      epoch = store.getEpoch(),
    ): boolean {
      if (disposed || !running || suspended || epoch !== store.getEpoch())
        return false;
      if (!next) {
        halt();
        return true;
      }
      if (
        !uuid.test(next.characterId) ||
        !uuid.test(next.shipId) ||
        !uuid.test(next.systemId) ||
        typeof next.revision !== "bigint" ||
        next.revision < 0n
      )
        return false;
      if (admission) {
        const changed = contextKey(admission) !== contextKey(next);
        if (
          admission.characterId === next.characterId &&
          (next.revision < admission.revision ||
            (changed && next.revision === admission.revision))
        )
          return false;
        if (changed) reset(true);
      }
      if (motion) {
        if (
          motion.shipId !== next.shipId ||
          motion.systemId !== next.systemId ||
          typeof motion.serverTick !== "bigint" ||
          motion.serverTick < 0n ||
          ![
            motion.x,
            motion.y,
            motion.vx,
            motion.vy,
            motion.heading,
            motion.omega,
          ].every(Number.isFinite)
        )
          return false;
        let cell: ReturnType<typeof spatialCell>;
        try {
          cell = spatialCell(motion);
        } catch {
          return false;
        }
        if (
          motion.cellX !== BigInt(cell.cellX) ||
          motion.cellY !== BigInt(cell.cellY)
        )
          return false;
        if (ownMotion && motion.serverTick < ownMotion.serverTick) return false;
        ownMotion = { ...motion };
      }
      admission = { ...next };
      selectObserver();
      // Admission replacement cleared the cache epoch. Keep these accepted source
      // rows present; onEpoch lets the parent rehydrate other aggregate SDK rows.
      store.batch(() => {
        store.upsert("admission", admission!);
        if (ownMotion) store.upsert("shipMotion", ownMotion);
      });
      pump();
      return true;
    },
    /** Independent EVA ordering: home-ship updates must neither displace the EVA
     * observer nor reject it against a different source's tick cursor. Undefined is
     * an authoritative row deletion, not an empty un-applied cache observation. */
    acceptEvaObserver(
      next: AcceptedEvaObserver | undefined,
      epoch = store.getEpoch(),
    ): boolean {
      if (
        disposed ||
        !running ||
        suspended ||
        epoch !== store.getEpoch() ||
        !admission
      )
        return false;
      if (next) {
        if (
          next.characterId !== admission.characterId ||
          next.systemId !== admission.systemId ||
          typeof next.serverTick !== "bigint" ||
          next.serverTick < 0n ||
          typeof next.revision !== "bigint" ||
          next.revision < 0n ||
          ![next.x, next.y].every(Number.isFinite) ||
          (ownEva &&
            (next.serverTick < ownEva.serverTick ||
              next.revision < ownEva.revision))
        )
          return false;
        try {
          spatialCell(next);
        } catch {
          return false;
        }
        ownEva = { ...next };
      } else ownEva = undefined;
      selectObserver();
      pump();
      return true;
    },
    reset,
    suspendForReconnect,
    resumeAfterReconnect,
    revoke: () => {
      if (!disposed) {
        suspended = false;
        halt();
      }
    },
    dispose,
    getState: () => ({
      running: running && !suspended && !disposed,
      suspended: suspended && !disposed,
      epoch: store.getEpoch(),
      handles: scopes.size,
      pending: [...scopes].filter((s) => s.phase === "pending").length,
      cellSets: [...scopes].filter((s) => s.kind === "cells").length,
      desiredCell,
    }),
  };
}
