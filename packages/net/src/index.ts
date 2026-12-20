import { gameViewKeys } from "./game-subscriptions";
export type { SharedWorldReadiness } from "./bind-shared-world";
import { bindSharedWorld } from "./bind-shared-world";
export { SharedWorldStore } from "./shared-world-store";
export type {
  SharedAdmission,
  SharedShipDescription,
  SharedBodyDescription,
} from "./shared-world-store";
export { createSharedWorldPresentation } from "./shared-world-presentation";
import { bindGameSessionProof } from "./game-session-proof";
import { installItemPresentation } from "./item-definitions";
import { installComponentSnapshots } from "./component-catalogs";
import {
  createConnectionResources,
  subscriptionErrorMessage,
} from "./connection-resources";
import { DbConnection, tables } from "./generated";
export { DbConnection, tables };
export type {
  VisibleIdentityLink as IdentityLinkRow,
  CharacterAppearanceStatus as AppearanceRow,
  CombatStatus as CombatRow,
  OwnedShip as ShipRow,
  Character as CharacterRow,
  Station as StationRow,
  EditReceipt as ReceiptRow,
  SpaceBody as SpaceBodyRow,
  ActuatorOutput as ActuatorOutputRow,
  VisibleInteraction as InteractionRow,
  InventoryStatus as InventoryStatusRow,
  VisibleInventoryItem as InventoryItemRow,
  VisibleInventoryContainer as InventoryContainerRow,
  VisibleInventoryHotbar as InventoryHotbarRow,
} from "./generated/types";
export type NetworkState = "connecting" | "ready" | "offline";

export const REVISION_DOMAINS = [
  "exhaust",
  "flight",
  "inventory",
  "shipLogic",
  "asteroids",
  "appearance",
  "world",
  "admission",
  "combat",
  "eva",
] as const;

export type RevisionDomain = (typeof REVISION_DOMAINS)[number];

export interface DomainRevisions {
  readonly global: number;
  readonly exhaust: number;
  readonly flight: number;
  readonly inventory: number;
  readonly shipLogic: number;
  readonly asteroids: number;
  readonly appearance: number;
  readonly world: number;
  readonly admission: number;
  readonly combat: number;
  readonly eva: number;
}

export type DomainChangeListener = (
  changed: ReadonlySet<RevisionDomain>,
  revisions: DomainRevisions,
) => void;

export interface DomainRevisionHandle {
  revisions(): DomainRevisions;
  readonly domainRevisions: DomainRevisions;
  subscribe(
    domains: readonly RevisionDomain[] | "all",
    listener: DomainChangeListener,
  ): () => void;
  markAll(): void;
}

export type GameConnection = DbConnection & {
  readonly domainRevisions: DomainRevisions;
  revisions(): DomainRevisions;
  onDomainChange(
    domains: readonly RevisionDomain[] | "all",
    listener: DomainChangeListener,
  ): () => void;
};

export interface SubscribableTable {
  onInsert(fn: () => void): void;
  onUpdate?(fn: () => void): void;
  onDelete?(fn: () => void): void;
  removeOnInsert(fn: () => void): void;
  removeOnUpdate?(fn: () => void): void;
  removeOnDelete?(fn: () => void): void;
}

export type GameViewKey = ReturnType<typeof gameViewKeys>[number];

export const EMPTY_DOMAIN_REVISIONS: DomainRevisions = Object.freeze({
  global: 0,
  exhaust: 0,
  flight: 0,
  inventory: 0,
  shipLogic: 0,
  asteroids: 0,
  appearance: 0,
  world: 0,
  admission: 0,
  combat: 0,
  eva: 0,
});

/** Explicit domain mapping for every view in `gameViewKeys(true)`.
 * Exhaustive against `GameViewKey` so subscribed views cannot silently miss invalidation. */
export const GAME_TABLE_DOMAINS: Readonly<Record<GameViewKey, RevisionDomain>> =
  Object.freeze({
    // Admission / auth / access grants (immediate notification, never delayed)
    ownIdentityLinks: "admission",
    ownGameShipAccess: "admission",
    ownPassengerGrants: "admission",
    ownPassengerVisit: "admission",
    ownConstructionGrants: "admission",
    // Remote actuator exhaust plumes
    visibleActuatorExhaust: "exhaust",
    // Own-ship flight physics, authored flight fittings & actuator outputs
    ownAuthoredFlights: "flight",
    ownAuthoredFlightFittings: "flight",
    ownAuthoredFlightPhysics: "flight",
    ownAuthoredFlightActuators: "flight",
    ownAuthoredFlightPowerFittings: "flight",
    ownShipSwitches: "flight",
    ownRepairBays: "flight",
    ownActuatorOutputs: "flight",
    // Ship logic, power, atmosphere, damage, cargo containers & zones
    visibleShipLogic: "shipLogic",
    ownSupercruise: "shipLogic",
    ownAfterburner: "shipLogic",
    ownShipPower: "shipLogic",
    ownShipAtmosphere: "shipLogic",
    ownShipComponentDamage: "shipLogic",
    ownShipCargoContainers: "shipLogic",
    ownShipZones: "shipLogic",
    // Nearby asteroid field
    nearbyFieldAsteroids: "asteroids",
    // Inventory, cargo, ground items & item presentation definitions
    ownInventoryState: "inventory",
    ownInventoryItems: "inventory",
    ownInventoryContainers: "inventory",
    ownInventoryHotbar: "inventory",
    ownReachableCargoContainers: "inventory",
    ownReachableCargoItems: "inventory",
    ownReachableCargoSlotPolicies: "inventory",
    ownCarriedInventoryRevisions: "inventory",
    visibleGroundItems: "inventory",
    publishedItemDefinitions: "inventory",
    ownItemDefinitionPins: "inventory",
    // Character/crew appearance & component catalog snapshots
    ownAppearance: "appearance",
    visibleCrewPresentation: "appearance",
    componentCatalogSnapshots: "appearance",
    // Combat & vitals
    visibleCombatActions: "combat",
    visibleShipMountTraces: "combat",
    visibleShipBarrels: "combat",
    visibleShipRailCharges: "combat",
    ownShipDefense: "combat",
    ownShipRearm: "combat",
    ownShipWeapons: "combat",
    ownMissileLock: "combat",
    visibleMissiles: "combat",
    visibleOrdnanceImpacts: "combat",
    visibleShieldImpacts: "combat",
    ownFactions: "combat",
    ownScannerContacts: "combat",
    ownShipShields: "combat",
    ownShipPropellant: "combat",
    ownSimulationStats: "world",
    ownShipTanks: "combat",
    ownRearmStation: "combat",
    ownShipMountSlots: "combat",
    ownCombat: "combat",
    ownCombatImpact: "combat",
    ownCharacterVitals: "combat",
    // EVA bodies, suits & airlock cycles
    ownEvaBody: "eva",
    ownEvaAirlockCycle: "eva",
    visibleEvaBodies: "eva",
    ownEvaSuit: "eva",
    ownExposure: "eva",
    ownShipDockingLinks: "eva",
    ownDockedBoardingRequests: "eva",
    visibleShipDockingLinks: "eva",
    ownEvaTetherLinks: "eva",
    visibleEvaTetherLinks: "eva",
    // World, characters, ships, stations, space bodies & construction interior
    ownConstructionInstances: "world",
    ownConstructionDecks: "world",
    ownConstructionLocation: "world",
    ownConstructionSeat: "world",
    currentPassengerInterior: "world",
    currentInteriorCrew: "world",
    ownConstructionDoors: "world",
    ownConstructionNativePressure: "world",
    ownNativeAirlocks: "world",
    ownConstructionTraversals: "world",
    ownConstructionTraversalLinks: "world",
    ownConstructionStairWalks: "world",
    ownConstructionStairEgressGeometry: "world",
    ownCharacters: "world",
    ownShips: "world",
    ownStations: "world",
    ownEditReceipts: "world",
    ownSpaceBodies: "world",
    admittedSystemScapes: "world",
    ownInteractions: "world",
  });

const SHARED_SUPPLEMENTARY_TABLE_DOMAINS = Object.freeze({
  ownWorldAdmission: "admission",
  visibleShipDescriptions: "appearance",
} as const satisfies Record<string, RevisionDomain>);

const sharedBindings = new WeakMap<
  DbConnection,
  ReturnType<typeof bindSharedWorld>
>();
export const getSharedWorldBinding = (connection: DbConnection | null) =>
  connection ? sharedBindings.get(connection) : undefined;

const domainRevisionHandles = new WeakMap<DbConnection, DomainRevisionHandle>();
export const getDomainRevisionHandle = (connection: DbConnection | null) =>
  connection ? domainRevisionHandles.get(connection) : undefined;
export const getDomainRevisions = (
  connection: DbConnection | null,
): DomainRevisions =>
  (connection
    ? domainRevisionHandles.get(connection)?.revisions()
    : undefined) ?? EMPTY_DOMAIN_REVISIONS;

export function bindGameTableRevisions(options: {
  db: Partial<
    Record<
      GameViewKey | keyof typeof SHARED_SUPPLEMENTARY_TABLE_DOMAINS,
      SubscribableTable
    >
  >;
  resources: ReturnType<typeof createConnectionResources>;
  constructionReview?: boolean;
  onChange?: (domains: ReadonlySet<RevisionDomain>) => void;
  onComponentSnapshotsChanged?: () => void;
  onItemPresentationChanged?: () => void;
}): DomainRevisionHandle {
  const {
    db,
    resources,
    constructionReview = false,
    onChange,
    onComponentSnapshotsChanged,
    onItemPresentationChanged,
  } = options;
  const counts: Record<keyof DomainRevisions, number> = {
    global: 0,
    exhaust: 0,
    flight: 0,
    inventory: 0,
    shipLogic: 0,
    asteroids: 0,
    appearance: 0,
    world: 0,
    admission: 0,
    combat: 0,
    eva: 0,
  };
  let snapshot: DomainRevisions = EMPTY_DOMAIN_REVISIONS;
  let snapshotDirty = false;
  let disposed = false;
  let flushQueued = false;
  let pendingSnapshotsInstall = false;
  let pendingPresentationInstall = false;
  const pendingDomains = new Set<RevisionDomain>();
  const subscribers = new Set<{
    domains: ReadonlySet<RevisionDomain> | null;
    listener: DomainChangeListener;
  }>();

  const readRevisions = (): DomainRevisions => {
    if (snapshotDirty) {
      snapshot = Object.freeze({ ...counts });
      snapshotDirty = false;
    }
    return snapshot;
  };

  function flush() {
    flushQueued = false;
    if (disposed) {
      pendingDomains.clear();
      pendingSnapshotsInstall = false;
      pendingPresentationInstall = false;
      return;
    }
    if (pendingSnapshotsInstall) {
      pendingSnapshotsInstall = false;
      onComponentSnapshotsChanged?.();
    }
    if (pendingPresentationInstall) {
      pendingPresentationInstall = false;
      onItemPresentationChanged?.();
    }
    if (pendingDomains.size === 0) return;
    const changed = new Set(pendingDomains);
    pendingDomains.clear();
    const current = readRevisions();
    for (const entry of [...subscribers]) {
      if (entry.domains === null) {
        entry.listener(changed, current);
      } else {
        for (const domain of changed) {
          if (entry.domains.has(domain)) {
            entry.listener(changed, current);
            break;
          }
        }
      }
    }
    onChange?.(changed);
  }

  function bump(
    domain: RevisionDomain,
    immediate = false,
    sideEffect?: "snapshots" | "presentation",
  ) {
    if (disposed) return;
    counts[domain]++;
    counts.global++;
    snapshotDirty = true;
    pendingDomains.add(domain);
    if (sideEffect === "snapshots") pendingSnapshotsInstall = true;
    else if (sideEffect === "presentation") pendingPresentationInstall = true;
    if (immediate) {
      // Admission/auth/grant changes never wait for microtask coalescing.
      flush();
      return;
    }
    if (!flushQueued) {
      flushQueued = true;
      queueMicrotask(flush);
    }
  }

  function attachTable(
    table: SubscribableTable | undefined,
    domain: RevisionDomain,
    attachOptions?: {
      insertOnly?: boolean;
      immediate?: boolean;
      sideEffect?: "snapshots" | "presentation";
    },
  ) {
    if (!table) return;
    const handler = () =>
      bump(domain, attachOptions?.immediate, attachOptions?.sideEffect);
    table.onInsert(handler);
    if (!attachOptions?.insertOnly) {
      table.onUpdate?.(handler);
      table.onDelete?.(handler);
    }
    resources.listen(() => {
      table.removeOnInsert(handler);
      if (!attachOptions?.insertOnly) {
        table.removeOnUpdate?.(handler);
        table.removeOnDelete?.(handler);
      }
    });
  }

  for (const key of gameViewKeys(constructionReview)) {
    const domain = GAME_TABLE_DOMAINS[key];
    if (key === "componentCatalogSnapshots") {
      attachTable(db[key], domain, {
        insertOnly: true,
        sideEffect: "snapshots",
      });
    } else if (
      key === "publishedItemDefinitions" ||
      key === "ownItemDefinitionPins"
    ) {
      attachTable(db[key], domain, { sideEffect: "presentation" });
    } else {
      attachTable(db[key], domain, { immediate: domain === "admission" });
    }
  }

  attachTable(
    db.ownWorldAdmission,
    SHARED_SUPPLEMENTARY_TABLE_DOMAINS.ownWorldAdmission,
    { immediate: true },
  );
  attachTable(
    db.visibleShipDescriptions,
    SHARED_SUPPLEMENTARY_TABLE_DOMAINS.visibleShipDescriptions,
  );

  resources.listen(() => {
    disposed = true;
    flushQueued = false;
    pendingDomains.clear();
    pendingSnapshotsInstall = false;
    pendingPresentationInstall = false;
    subscribers.clear();
  });

  function subscribe(
    domains: readonly RevisionDomain[] | "all",
    listener: DomainChangeListener,
  ): () => void {
    if (disposed) return () => {};
    const entry = {
      domains: domains === "all" ? null : new Set(domains),
      listener,
    };
    subscribers.add(entry);
    return () => {
      subscribers.delete(entry);
    };
  }

  function markAll() {
    if (disposed) return;
    for (const domain of REVISION_DOMAINS) {
      counts[domain]++;
      pendingDomains.add(domain);
    }
    counts.global++;
    snapshotDirty = true;
    flush();
  }

  return {
    revisions: readRevisions,
    get domainRevisions() {
      return readRevisions();
    },
    subscribe,
    markAll,
  };
}

export function connect(
  onChange: (domains?: ReadonlySet<RevisionDomain>) => void,
  onStatus: (status: NetworkState, error?: string) => void,
  auth?: { token: string; kind: "oidc" },
): GameConnection {
  const resources = createConnectionResources();
  const proofAbort = new AbortController();
  resources.listen(() => proofAbort.abort());
  const constructionReview = new URLSearchParams(location.search).has(
    "constructionReview",
  );
  const url = new URL(window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  let domainHandle: DomainRevisionHandle | undefined;
  const builder = DbConnection.builder()
    .withUri(url.origin)
    .withDatabaseName(import.meta.env.VITE_DATABASE)
    .withToken(
      auth?.token ?? localStorage.getItem("sidereal.lab.token") ?? undefined,
    )
    .onConnect(async (connection, _identity, token) => {
      // Preserve the original development credential: browser reconnects may
      // return only a short-lived host WebSocket ticket.
      if (!auth && !localStorage.getItem("sidereal.lab.token"))
        localStorage.setItem("sidereal.lab.token", token);
      if (auth) {
        const timeout = setTimeout(() => proofAbort.abort(), 10_000);
        try {
          await bindGameSessionProof({
            origin: url.origin,
            database: import.meta.env.VITE_DATABASE,
            connectionId: connection.connectionId!.toHexString(),
            token: auth.token,
            signal: proofAbort.signal,
          });
        } catch (error) {
          if (connection.isActive)
            onStatus(
              "offline",
              error instanceof Error
                ? error.message
                : "Game session verification failed",
            );
          connection.disconnect();
          return;
        } finally {
          clearTimeout(timeout);
        }
      }
      if (proofAbort.signal.aborted || !connection.isActive) return;
      {
        sharedBindings.set(
          connection,
          bindSharedWorld({
            connection,
            resources,
            onError: (message) => onStatus("offline", message),
          }),
        );
      }
      const subscription = connection
        .subscriptionBuilder()
        .onApplied(() => {
          if (!resources.applied(subscription)) return;
          installComponentSnapshots(connection);
          installItemPresentation(connection);
          onStatus("ready");
          domainHandle?.markAll();
        })
        .onError((e) => onStatus("offline", subscriptionErrorMessage(e)))
        .subscribe(gameViewKeys(constructionReview).map((key) => tables[key]));
      resources.retain("game", subscription);
    })
    .onConnectError((_context, error) => onStatus("offline", String(error)))
    .onDisconnect(() => onStatus("offline"));
  const connection = builder.build();
  domainHandle = bindGameTableRevisions({
    db: connection.db,
    resources,
    constructionReview,
    onChange,
    onComponentSnapshotsChanged: () => {
      if (connection.isActive) installComponentSnapshots(connection);
    },
    onItemPresentationChanged: () => {
      if (connection.isActive) installItemPresentation(connection);
    },
  });
  domainRevisionHandles.set(connection, domainHandle);
  Object.defineProperties(connection, {
    domainRevisions: {
      enumerable: true,
      get: () => domainHandle!.revisions(),
    },
    revisions: {
      enumerable: true,
      value: () => domainHandle!.revisions(),
    },
    onDomainChange: {
      enumerable: true,
      value: (
        domains: readonly RevisionDomain[] | "all",
        listener: DomainChangeListener,
      ) => domainHandle!.subscribe(domains, listener),
    },
  });
  const disconnect = connection.disconnect.bind(connection);
  connection.disconnect = () => {
    try {
      resources.dispose();
    } finally {
      disconnect();
    }
  };
  return connection as GameConnection;
}
