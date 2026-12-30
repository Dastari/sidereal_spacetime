import {
  admitGameplay,
  GAMEPLAY_BUSY,
  gameplayPageKey,
} from "./gameplay-client";
export { GAMEPLAY_BUSY, gameplayPageKey } from "./gameplay-client";
import { publications, rememberFrameSource } from "./frame-work";
export { observeRowWork } from "./frame-work";
import { createWorldWatch } from "./world-watch";
import { gameViewKeys } from "./game-subscriptions";
export type { SharedWorldReadiness } from "./bind-shared-world";
import { bindSharedWorld } from "./bind-shared-world";
import { crewSight } from "./crew-sight";
import { shipSight } from "./ship-sight";
export { scannerBearings } from "./ship-sight";
export { SharedWorldStore } from "./shared-world-store";
export type {
  SharedAdmission,
  SharedShipDescription,
  SharedBodyDescription,
} from "./shared-world-store";
export { createSharedWorldPresentation } from "./shared-world-presentation";
import { installItemPresentation } from "./item-definitions";
import { installComponentSnapshots } from "./component-catalogs";
import type {
  ConnectionStatusOptions,
  GameAuthentication,
} from "./connection-session";
import {
  createConnectionResources,
  subscriptionErrorMessage,
} from "./connection-resources";
import { buildReconnectingConnection, isDevelopmentToken } from "./reconnect";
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
export type NetworkState = import("./connection-session").ConnectionStatus;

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
    ownStationVisit: "admission",
    ownLockPanel: "admission",
    ownStationRole: "admission",
    visibleStations: "admission",
    visibleOwnStations: "admission",
    visibleDrones: "combat",
    ownStationNotices: "combat",
    ownReactions: "combat",
    ownStationAlarm: "combat",
    ownStationMaps: "admission",
    ownStationState: "admission",
    visibleCaptains: "combat",
    ownDialogue: "combat",
    ownScene: "combat",
    ownQuests: "combat",
    ownQuestPast: "combat",
    ownStationWork: "combat",
    ownKnowledge: "combat",
    ownLeads: "combat",
    ownReading: "combat",
    ownHearing: "combat",
    visibleBrokenCameras: "admission",
    // Another camera on the screen shows at once.
    ownScreenFeeds: "admission",
    visibleScreenPeople: "world",
    visibleScreenLooks: "appearance",
    visibleWatchingCameras: "combat",
    arenaBoard: "combat",
    ownArenaPrizes: "combat",
    ownTestItems: "inventory",
    visibleRackSlots: "world",
    visibleFactoryLines: "inventory",
    // A door or lift that waits for the next slow refresh looks stuck.
    visibleStationDoors: "admission",
    visibleStationLifts: "admission",
    visibleStationGates: "admission",
    visibleStationSections: "admission",
    visibleStationBatteries: "admission",
    visibleStationMachines: "admission",
    ownStationPower: "admission",
    ownStationWarnings: "combat",
    ownStationCautions: "combat",
    ownConstructionGrants: "admission",
    // Own-ship flight physics, authored flight fittings & actuator outputs
    ownAuthoredFlights: "flight",
    ownAuthoredFlightFittings: "flight",
    ownAuthoredFlightPhysics: "flight",
    ownAuthoredFlightActuators: "flight",
    ownAuthoredFlightPowerFittings: "flight",
    ownShipSwitches: "flight",
    ownRepairBays: "flight",
    ownShipBuildQueue: "admission",
    ownStationRepairOffer: "admission",
    ownStationRepairReport: "admission",
    ownDockedShips: "admission",
    ownHullPlans: "admission",
    ownActuatorOutputs: "flight",
    // Ship logic, power, atmosphere, damage, cargo containers & zones
    visibleShipLogic: "shipLogic",
    ownSupercruise: "shipLogic",
    ownShipAutopilot: "shipLogic",
    ownRockAhead: "shipLogic",
    ownPirateNotices: "shipLogic",
    ownFlightCalls: "shipLogic",
    ownPatrolNotices: "shipLogic",
    ownAfterburner: "shipLogic",
    ownShipPower: "shipLogic",
    ownShipRunningDark: "shipLogic",
    ownSensorPing: "shipLogic",
    visibleSensorPings: "shipLogic",
    visibleShipsRunningDark: "shipLogic",
    visibleShipLamps: "shipLogic",
    ownShipScreens: "shipLogic",
    visibleShipLampAims: "shipLogic",
    visibleShipCovers: "shipLogic",
    ownFireAlarms: "shipLogic",
    visibleFireScene: "shipLogic",
    ownShipAtmosphere: "shipLogic",
    ownShipComponentDamage: "shipLogic",
    ownShipCargoContainers: "shipLogic",
    ownShipZones: "shipLogic",
    // Nearby asteroid field & mining
    nearbyFieldAsteroids: "asteroids",
    nearbyFieldRockVeins: "world",
    nearbyRockShapes: "world",
    nearbyGiantAsteroids: "world",
    visibleMiningBeams: "eva",
    ownShipMiningNotice: "inventory",
    ownShipPickupQueue: "inventory",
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
    ownShipInventoryGrants: "inventory",
    visibleSalvageContainers: "inventory",
    visibleSalvageItems: "inventory",
    visibleShipSalvageDrones: "inventory",
    ownTractorBeamLinks: "eva",
    visibleTractorBeamLinks: "eva",
    publishedItemDefinitions: "inventory",
    ownItemDefinitionPins: "inventory",
    ownItemRolls: "inventory",
    ownItemBindings: "inventory",
    ownPlayerTrade: "inventory",
    ownItemEffects: "inventory",
    // Wallet and the shops in reach
    ownCharacterWallet: "inventory",
    visibleStationShops: "inventory",
    visibleShopShelves: "inventory",
    ownResaleOffers: "inventory",
    ownCargoResaleOffers: "inventory",
    ownBulkOffers: "inventory",
    visibleStationOrders: "inventory",
    visibleStationHauls: "inventory",
    visibleSecondHand: "inventory",
    visibleYardShips: "inventory",
    ownYardOffers: "inventory",
    ownStationOffers: "inventory",
    ownStationGuests: "admission",
    ownStationAttacks: "admission",
    visibleEconomy: "inventory",
    visibleStationPurse: "inventory",
    visibleStationDeliveries: "inventory",
    visibleTradeNews: "inventory",
    ownStationFreight: "inventory",
    // Contraband: the hidden place beside the player, and the law
    ownContrabandOffers: "inventory",
    ownResearch: "inventory",
    ownSpareShipParts: "inventory",
    ownLawCase: "combat",
    ownSubstanceState: "combat",
    ownCurrencies: "inventory",
    ownCurrencyChanges: "inventory",
    ownJobs: "inventory",
    // Character/crew appearance & component catalog snapshots
    ownAppearance: "appearance",
    visibleCrewPresentation: "appearance",
    componentCatalogSnapshots: "appearance",
    // Combat & vitals
    visibleCombatActions: "combat",
    ownCombatAction: "combat",
    visibleActiveEffects: "combat",
    ownShipShots: "combat",
    visibleShipRailCharges: "combat",
    ownShipDefense: "combat",
    ownShipAttackQueue: "combat",
    ownShipRearm: "combat",
    ownShipWeapons: "combat",
    ownMissileLock: "combat",
    ownIncomingMissiles: "combat",
    visibleShipTubes: "combat",
    ownFactions: "combat",
    ownScannerContacts: "combat",
    ownShipShields: "combat",
    ownShipRadiation: "combat",
    visibleShipLightning: "combat",
    ownShipPropellant: "combat",
    ownSimulationStats: "world",
    ownShipTanks: "combat",
    ownRearmStation: "combat",
    ownShipMountSlots: "combat",
    ownShipVoxelDamage: "combat",
    ownShipServiceRoutes: "combat",
    ownCombat: "combat",
    visibleSurfaceDamage: "combat",
    ownCombatImpact: "combat",
    ownCharacterVitals: "combat",
    ownStruck: "combat",
    ownMedkitUse: "combat",
    ownHandRepair: "combat",
    visibleMedkitUse: "combat",
    ownProgress: "combat",
    ownSkills: "combat",
    ownTalents: "combat",
    ownAbilities: "combat",
    visibleAbilityCues: "combat",
    visiblePlacedGear: "combat",
    visibleAirCaches: "combat",
    visibleShipWakes: "combat",
    visibleSkillPacts: "combat",
    visibleShipCues: "combat",
    // EVA bodies, suits & airlock cycles
    ownEvaBody: "eva",
    ownEvaAirlockCycle: "eva",
    visibleEvaBodies: "eva",
    ownEvaSuit: "eva",
    ownShipGravity: "eva",
    ownExposure: "eva",
    ownRescueSuit: "eva",
    ownShipDockingLinks: "eva",
    ownDockedBoardingRequests: "eva",
    visibleShipDockingLinks: "eva",
    visibleStationBerths: "eva",
    visibleStationHatches: "eva",
    ownArrivalScenery: "eva",
    visibleTransitGates: "eva",
    visibleShipJumpDrives: "eva",
    visibleShipTows: "eva",
    ownStationBerth: "eva",
    ownHangars: "eva",
    visibleStationCargo: "eva",
    visibleStationCranes: "world",
    visibleDeliveryShips: "eva",
    ownStationCargo: "eva",
    ownEvaTetherLinks: "eva",
    visibleEvaTetherLinks: "eva",
    // World, characters, ships, stations, space bodies & construction interior
    ownConstructionInstances: "world",
    ownConstructionDecks: "world",
    ownConstructionLocation: "world",
    ownConstructionSeat: "world",
    currentPassengerInterior: "world",
    currentInteriorCrew: "world",
    visibleBusyScreens: "world",
    visibleCrewStance: "world",
    visibleCrewWork: "world",
    visibleCrewCarry: "world",
    ownInteriorVisibility: "world",
    ownStationRooms: "world",
    ownInteriorRooms: "world",
    ownConstructionDoors: "world",
    ownConstructionNativePressure: "world",
    ownNativeAirlocks: "world",
    ownCharacters: "world",
    ownBackground: "world",
    ownChat: "world",
    ownChatLinks: "world",
    ownActiveCharacter: "world",
    ownShips: "world",
    ownStations: "world",
    ownEditReceipts: "world",
    ownSpaceBodies: "world",
    admittedSystemScapes: "world",
    ownStarSystems: "world",
    ownStarLanes: "world",
    ownInteractions: "world",
  });

const SHARED_SUPPLEMENTARY_TABLE_DOMAINS = Object.freeze({
  ownWorldAdmission: "admission",
  visibleShipDescriptions: "appearance",
  // Joined and subscribed by ship-sight.ts
  visibleShipExhaust: "exhaust",
  visibleShipMountTraces: "combat",
  visibleMissiles: "combat",
  visibleOrdnanceImpacts: "combat",
  visibleShieldImpacts: "combat",
  visibleShipWounds: "shipLogic",
  ownRosterEquipment: "appearance",
} as const satisfies Record<string, RevisionDomain>);
const JOINED_TABLE_KEYS = [
  "visibleShipExhaust",
  "visibleShipMountTraces",
  "visibleMissiles",
  "visibleOrdnanceImpacts",
  "visibleShieldImpacts",
  "visibleShipWounds",
] as const;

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
  onChange?: (
    domains: ReadonlySet<RevisionDomain>,
    tables?: ReadonlySet<string>,
  ) => void;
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
  let allTablesPending = false;
  const pendingDomains = new Set<RevisionDomain>();
  const pendingTables = new Set<string>();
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
      pendingTables.clear();
      allTablesPending = false;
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
    const finish = publications.get(db)?.();
    const changed = new Set(pendingDomains);
    const changedTables = allTablesPending ? undefined : new Set(pendingTables);
    pendingDomains.clear();
    pendingTables.clear();
    allTablesPending = false;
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
    onChange?.(changed, changedTables);
    finish?.();
  }

  function bump(
    domain: RevisionDomain,
    immediate = false,
    sideEffect?: "snapshots" | "presentation",
    tableKey?: string,
  ) {
    if (disposed) return;
    counts[domain]++;
    counts.global++;
    snapshotDirty = true;
    pendingDomains.add(domain);
    if (tableKey) pendingTables.add(tableKey);
    else allTablesPending = true;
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
    tableKey: string,
    attachOptions?: {
      insertOnly?: boolean;
      immediate?: boolean;
      sideEffect?: "snapshots" | "presentation";
    },
  ) {
    if (!table) return;
    const handler = () =>
      bump(
        domain,
        attachOptions?.immediate,
        attachOptions?.sideEffect,
        tableKey,
      );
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
    // Polled directly. Neither diagnostic ticks nor off-screen staging pages
    // may invalidate current-world stores, map, scanner or controls.
    if (key === "ownSimulationStats" || key === "ownArrivalScenery") continue;
    const domain = GAME_TABLE_DOMAINS[key];
    if (key === "componentCatalogSnapshots") {
      attachTable(db[key], domain, key, {
        insertOnly: true,
        sideEffect: "snapshots",
      });
    } else if (
      key === "publishedItemDefinitions" ||
      key === "ownItemDefinitionPins" ||
      key === "ownItemRolls" ||
      key === "visibleEconomy" ||
      key === "ownItemBindings" ||
      key === "ownPlayerTrade" ||
      key === "ownItemEffects" ||
      key === "ownTestItems"
    ) {
      attachTable(db[key], domain, key, { sideEffect: "presentation" });
    } else {
      attachTable(db[key], domain, key, { immediate: domain === "admission" });
    }
  }

  attachTable(
    db.ownWorldAdmission,
    SHARED_SUPPLEMENTARY_TABLE_DOMAINS.ownWorldAdmission,
    "ownWorldAdmission",
    { immediate: true },
  );
  attachTable(
    db.visibleShipDescriptions,
    SHARED_SUPPLEMENTARY_TABLE_DOMAINS.visibleShipDescriptions,
    "visibleShipDescriptions",
  );
  for (const key of JOINED_TABLE_KEYS)
    attachTable(db[key], SHARED_SUPPLEMENTARY_TABLE_DOMAINS[key], key);
  attachTable(
    db.ownRosterEquipment,
    SHARED_SUPPLEMENTARY_TABLE_DOMAINS.ownRosterEquipment,
    "ownRosterEquipment",
  );

  resources.listen(() => {
    disposed = true;
    flushQueued = false;
    pendingDomains.clear();
    pendingTables.clear();
    allTablesPending = false;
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
    allTablesPending = true;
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
  onChange: (
    domains?: ReadonlySet<RevisionDomain>,
    tables?: ReadonlySet<string>,
  ) => void,
  onStatus: (
    status: NetworkState,
    error?: string,
    options?: ConnectionStatusOptions,
  ) => void,
  auth?: GameAuthentication,
  pageKey = gameplayPageKey(),
): GameConnection {
  const resources = createConnectionResources();
  const constructionReview = new URLSearchParams(location.search).has(
    "constructionReview",
  );
  const url = new URL(window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const requireProof = !!auth && !isDevelopmentToken(auth.token);
  let waitingPlace = false;
  let domainHandle: DomainRevisionHandle | undefined;
  let sharedBinding: ReturnType<typeof bindSharedWorld> | undefined;
  const worldWatch = createWorldWatch({
    ready: () => !!sharedBinding?.readiness.getSnapshot(),
    onStuck: () => onStatus("offline", "The world did not answer."),
  });
  const subscribeGame = (connection: DbConnection) => {
    const subscription = connection
      .subscriptionBuilder()
      .onApplied(() => {
        if (!resources.applied(subscription) || !connection.isActive) return;
        installComponentSnapshots(connection);
        installItemPresentation(connection);
        onStatus("ready");
        worldWatch.start();
        domainHandle?.markAll();
      })
      .onError((e) => onStatus("offline", subscriptionErrorMessage(e)))
      .subscribe(gameViewKeys(constructionReview).map((key) => tables[key]));
    resources.retain("game", subscription);
    // On its own, because an older server without this view rejects every query
    // that shares a subscription with it. The roster then shows last-seen outfits.
    const roster = connection
      .subscriptionBuilder()
      .onApplied(() => void resources.applied(roster))
      .onError(() => {})
      .subscribe(tables.ownRosterEquipment);
    resources.retain("roster", roster);
  };
  const builder = DbConnection.builder()
    .withUri(url.origin)
    .withDatabaseName(import.meta.env.VITE_DATABASE)
    .withToken(
      auth?.token ?? localStorage.getItem("sidereal.lab.token") ?? undefined,
    );
  const connection = buildReconnectingConnection({
    builder,
    origin: url.origin,
    database: import.meta.env.VITE_DATABASE,
    auth,
    requireProof,
    onStatus,
    onTransportLost: (conn, willReconnect) => {
      // Recheck the position from a fresh snapshot after a dropped waiting socket.
      if (waitingPlace && willReconnect) conn.disconnect();
      worldWatch.stop();
      sharedBinding?.onDisconnect(willReconnect && !requireProof);
    },
    replaceOnReconnect: true,
    onSessionEstablished: (conn, { isReconnect, token }) => {
      // Preserve the original development credential: browser reconnects may
      // return only a short-lived host WebSocket ticket.
      if (
        !isReconnect &&
        !auth &&
        token &&
        !localStorage.getItem("sidereal.lab.token")
      )
        localStorage.setItem("sidereal.lab.token", token);
      // Wait for the private admission query before opening any world subscription.
      const line = conn.db.ownPlayerPlace;
      let applied = false,
        started = false,
        cancelling = false;
      const proceed = () => {
        if (started || cancelling || !conn.isActive) return;
        started = true;
        stop();
        resources.remove("line");
        if (waitingPlace) onStatus("connecting");
        waitingPlace = false;
        void admitGameplay(conn, pageKey).then((result) => {
          if (!conn.isActive) return;
          if (result === "busy") {
            onStatus("offline", GAMEPLAY_BUSY, { terminal: true });
            return;
          }
          if (result !== "ready") {
            onStatus("offline", "Could not join the game.");
            return;
          }
          if (!sharedBinding) {
            sharedBinding = bindSharedWorld({
              connection: conn,
              resources,
              onError: (message) => onStatus("offline", message),
            });
            sharedBindings.set(conn, sharedBinding);
          } else {
            sharedBinding.resumeAfterReconnect();
          }
          subscribeGame(conn);
        });
      };
      const changed = () => {
        if (!applied || started || cancelling || !conn.isActive) return;
        const row = line.id.find("own");
        if (!row) return proceed();
        const { place, total, paused } = row;
        waitingPlace = true;
        onStatus("waiting", undefined, {
          line: {
            place,
            total,
            paused,
            cancel: async () => {
              if (started || cancelling) return;
              cancelling = true;
              await conn.reducers.cancelPlayerLine({});
            },
          },
        });
      };
      const stop = () => {
        line.removeOnInsert(changed);
        line.removeOnUpdate(changed);
        line.removeOnDelete(changed);
      };
      resources.listen(stop);
      line.onInsert(changed);
      line.onUpdate(changed);
      line.onDelete(changed);
      const subscription = conn
        .subscriptionBuilder()
        .onApplied(() => {
          if (!resources.applied(subscription)) return;
          applied = true;
          changed();
        })
        .onError(() =>
          onStatus("offline", "Could not check your place in line."),
        )
        .subscribe(tables.ownPlayerPlace);
      resources.retain("line", subscription);
    },
    onDispose: () => {
      worldWatch.stop();
      resources.dispose();
      // The input guard ends a connection that stopped answering, the SDK one
      // whose rows it cannot trust. Unsaid, the session keeps the dead one.
      onStatus("offline");
    },
  });
  // Everybody reads the ships in sight from the joined tables that this puts into `connection.db`.
  rememberFrameSource(connection);
  shipSight(connection);
  crewSight(connection);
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
  return connection as GameConnection;
}
