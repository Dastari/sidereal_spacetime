import { stationVisitFor } from "./station-visit";
import { thrustByMount } from "./remote-exhaust";
import { shipReadings, visibleInstruments } from "./part-readings";
import { kilowatts } from "@sidereal/sim/component-control";
import { shipName } from "@sidereal/content/display-names";
import { systemsMap } from "./systems-map";
import { tables, type DbConnection } from "@sidereal/net";
import {
  createShipSystemsWindow,
  type ShipSystemsState,
} from "@sidereal/canvas-ui/ship-systems";
import {
  coverKindsFor,
  readShipCovers,
  shipCover,
} from "@sidereal/content/ship-covers";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import type { ShieldStrength } from "@sidereal/sim/shield-endurance";
import { plannedShield } from "@sidereal/sim/ship-outer-area";
import { createOperationId } from "./operation-id";
import { shieldLines } from "./ship-shield-words";
import { carriedStacks } from "./carried-goods";
import {
  budgetLines,
  budgetOfReport,
  budgetStatus,
  estimateShipSystems,
} from "./ship-systems-budget";
import { componentDirectory } from "./component-inspector";
import { gameAudio } from "./game-audio";
import { createPowerSource } from "@sidereal/canvas-ui/screens";
import type { PageOptions } from "./page-screens";
import { shipEngines } from "./engine-names";
import { systemsDesignSource } from "./systems-design-source";
import type { openSystemsDesign } from "./systems-design";
import {
  enrichMountDirectoryEntries,
  withRepairBays,
  hullDamageDirectoryEntries,
  runInstallMountFrame,
  runRepairShipServiceRoute,
  runRepairShipVoxel,
  runSocketShipComponent,
  runUnsocketShipComponent,
  partDamageDirectoryEntries,
  severedRouteDirectoryEntries,
} from "./ship-repair-fit";
import {
  meteredDevices,
  powerText,
  reactorsKw,
  restingParts,
} from "./ship-stores";
import { quantumTankState, runFillQuantumTank } from "./quantum-tank";
import {
  buyStationRepair,
  repairProgress,
  lastRepair,
  stationRepairOffer,
} from "./station-repair";
import { isCrewHere } from "./component-control-ship";
import { buildShipFuelState, runRefuelShipFromCanister } from "./ship-refuel";
/** What each part gets of the power it asks for, when that is not all. */
/** Of the plan's own check, what a page about power has to say. */
const isPowerIssue = ({ severity, code }: { severity: string; code: string }) =>
  severity !== "info" &&
  /^(power-|no-power-|gun-without-power$|capacitor-)/.test(code);

function shortSupply(grid: { shortJson: string } | undefined) {
  return grid && (JSON.parse(grid.shortJson || "{}") as Record<string, number>);
}
/** SDK state/commands only. All service and inspection chrome is drawn by CanvasUI. */
export function openShipSystemsService(
  connection: DbConnection,
  callbacks: {
    close: () => void;
    invalidate: () => void;
    error: (message: string) => void;
    canvas: () => HTMLCanvasElement | null;
    openRepairStock: (deviceId: string) => void;
    rights?: () => void;
    services?: () => void;
  },
) {
  gameAudio.prepare("engine-switch");
  let disposed = false,
    ready = false,
    pending = "",
    error = "";
  let inspection: ReturnType<typeof openSystemsDesign> | undefined;
  let inspectionLoading = false;
  let inspectionJson: string | undefined;
  let inspectionShip: string | undefined;
  let inspectionActor: string | undefined;
  let state: ShipSystemsState = {
    ready,
    name: "Ship systems",
    status: "",
    error,
    pending,
    budget: [],
    issues: [],
    engines: [],
    canInspect: false,
  };
  function context() {
    const actors = [...connection.db.ownCharacters.iter()].filter(
      (row) => row.connected,
    );
    const connected = actors.length === 1 ? actors[0] : undefined;
    const visit = stationVisitFor(
      connected,
      connection.db.ownStationVisit.iter(),
    );
    const actor = visit ? undefined : connected;
    const owned = [...connection.db.ownShips.iter()].some(
      (row) => row.id === actor?.shipId,
    );
    const binding = [...connection.db.ownAuthoredFlights.iter()].find(
      (row) => row.shipId === actor?.shipId,
    );
    const instance = owned
      ? [...connection.db.ownConstructionInstances.iter()].find(
          (row) => row.id === actor?.shipId,
        )
      : undefined;
    return { actor, owned, binding, instance, visit };
  }
  let map: ReturnType<typeof systemsMap> | undefined;
  function closeInspection() {
    map = undefined;
    inspection?.dispose();
    inspection = undefined;
    inspectionJson = undefined;
    inspectionShip = undefined;
    inspectionActor = undefined;
  }
  let source: ReturnType<typeof systemsDesignSource>;
  let documentJson: string | undefined;
  let signature = "";
  /** The name that its owner gave this ship, else that of its design. */
  const nameHere = () => {
    const { actor } = context();
    const own = [...connection.db.ownShips.iter()].find(
      (ship) => ship.id === actor?.shipId,
    )?.name;
    return own || (source ? shipName(source.doc) : "Current ship");
  };
  function refreshDirectory() {
    if (disposed) return;
    const { actor, instance } = context();
    const db = connection.db;
    const shipId = instance?.id ?? actor?.shipId ?? "";
    const thrust = thrustByMount(
      ready && shipId ? db.visibleShipExhaust.shipId.find(shipId) : undefined,
    );
    const available =
      ready &&
      actor &&
      instance &&
      source &&
      instance.documentJson === documentJson;
    const baseDirectory =
      available && source
        ? componentDirectory(source, instance.id, {
            thrust,
            slots: db.ownShipMountSlots.iter(),
            routes: db.ownShipServiceRoutes.iter(),
            devices: meteredDevices(db),
            damage: db.ownShipComponentDamage.iter(),
            logic: db.visibleShipLogic.iter(),
            cargo: db.ownShipCargoContainers.iter(),
            off: new Set([
              ...restingParts(
                instance.id,
                db.ownShipSwitches.iter(),
                undefined,
              ),
              ...state.engines.flatMap(({ id, connected }) =>
                connected ? [] : [`mount:${id}`],
              ),
            ]),
            short: shortSupply(gridOf(instance)),
          })
        : undefined;
    const deckId =
      (actor
        ? [...db.ownConstructionLocation.iter()].find(
            (l) => l.characterId === actor.id,
          )?.deckId
        : undefined) ??
      [...db.ownConstructionDecks.iter()].find((d) => d.instanceId === shipId)
        ?.id ??
      "";
    const hullEntries =
      ready && shipId
        ? [
            ...(source && instance
              ? partDamageDirectoryEntries(
                  db,
                  shipId,
                  source.doc,
                  prefabComponentCatalogFor(source.catalogRevision),
                )
              : []),
            ...hullDamageDirectoryEntries(db, shipId, source?.doc),
            ...severedRouteDirectoryEntries(db, shipId),
          ]
        : [];
    const mountEntries =
      baseDirectory && shipId
        ? enrichMountDirectoryEntries(
            withRepairBays(baseDirectory, db, shipId),
            db,
            shipId,
            deckId,
            Boolean(instance),
          )
        : undefined;
    const directory =
      mountEntries || hullEntries.length
        ? [...(mountEntries ?? []), ...hullEntries]
        : undefined;
    const key =
      available && actor && instance
        ? JSON.stringify([actor.id, instance.id, String(instance.revision)])
        : shipId && hullEntries.length
          ? JSON.stringify([actor?.id ?? "", shipId, "hull"])
          : "";
    const samples =
      ready && actor && shipId ? db.ownShipInstruments : undefined;
    state.readings = samples && shipReadings(shipId, samples.iter());
    state.instruments =
      samples &&
      visibleInstruments(
        shipId,
        samples.iter(),
        (id) => db.ownShipPowerDevices.id.find(id),
        thrust,
      );
    const next = JSON.stringify([
      key,
      directory,
      state.readings,
      state.instruments,
    ]);
    state.directory = directory;
    state.directoryKey = key;
    refreshPower();
    if (next !== signature) {
      signature = next;
      callbacks.invalidate();
    }
  }
  const gridOf = (instance: { id: string; revision: bigint }) =>
    [...connection.db.ownShipPower.iter()].find(
      (r) =>
        r.shipId === instance.id && r.instanceRevision === instance.revision,
    );
  // The owner can check the design revision. Crew have no owner document.
  // Negative demand is the server's "unavailable" for other passengers.
  const readableGrid = ({ actor, instance, owned } = context()) => {
    if (!ready || !actor) return;
    const grid = instance
      ? gridOf(instance)
      : !owned
        ? connection.db.ownShipPower.shipId.find(actor.shipId)
        : undefined;
    if (!grid || grid.demandW < 0 || grid.generationW < 0) return;
    // Only the owner has the full reactor list. A visitor's visible subset
    // says nothing about the ship's total generating capacity.
    const ratedKw = owned
      ? reactorsKw(actor.shipId, connection.db.ownShipPowerDevices.iter())
      : undefined;
    return { grid, ratedKw };
  };
  let listedShort: string | undefined;
  // Power summaries advance every simulation tick. Never rebuild the device list for a tick, only
  // when other parts go short.
  function refreshPower() {
    if (disposed) return;
    const here = context(),
      supply = readableGrid(here),
      grid = supply?.grid;
    if (grid?.shortJson !== listedShort) {
      listedShort = grid?.shortJson;
      scheduleDirectory();
    }
    const power = grid
      ? (grid.brownout
          ? "Too little power"
          : grid.corePowered
            ? "Core on"
            : "Core off") +
        " · " +
        (supply?.ratedKw === undefined
          ? kilowatts(grid.demandW / 1000) + " demand"
          : powerText(grid, supply.ratedKw))
      : here.visit
        ? "On foot at a station"
        : "Grid reading unavailable";
    if (state.power !== power) {
      state.power = power;
      callbacks.invalidate();
    }
  }
  function refresh() {
    if (disposed) return;
    const { actor, owned, binding, instance, visit } = context();
    if (
      inspection &&
      (!owned ||
        !actor?.connected ||
        actor.id !== inspectionActor ||
        instance?.id !== inspectionShip ||
        instance?.documentJson !== inspectionJson)
    )
      closeInspection();
    map = undefined;
    if (documentJson !== instance?.documentJson) {
      documentJson = instance?.documentJson;
      source = systemsDesignSource(documentJson);
    }
    const crew = !visit && isCrewHere(connection.db);
    const network = [...connection.db.ownShipNetworks.iter()].find(
      (r) => r.shipId === actor?.shipId,
    );
    const report = [...connection.db.ownShipSystemsReport.iter()].find(
      (r) => r.shipId === actor?.shipId,
    );
    const estimate =
      !network && owned
        ? estimateShipSystems(
            instance?.documentJson,
            [...connection.db.ownShipComponentDamage.iter()]
              .filter((r) => r.shipId === actor?.shipId)
              .map((r) => ({
                objectId: r.objectId,
                performance: r.performance,
              })),
          )
        : undefined;
    const budget =
      network ??
      (estimate &&
        budgetOfReport(estimate.report, estimate.damaged, estimate.destroyed));
    let issues: string[] = [],
      powerIssue: string | undefined,
      shield: ShieldStrength | undefined;
    try {
      const parsed = report?.reportJson
        ? JSON.parse(report.reportJson)
        : estimate?.report;
      powerIssue = parsed?.issues?.find(isPowerIssue)?.message;
      issues =
        parsed?.issues
          // The size of the bubble no longer matters, but a ship keeps its last report until something in it changes.
          ?.filter(
            (i: { severity: string; code: string }) =>
              i.severity !== "info" && i.code !== "shield-bubble-small",
          )
          .slice(0, 5)
          .map((i: { message: string }) => i.message) ?? [];
      shield = parsed?.defense?.shieldPerM2;
    } catch {
      /* A missing compile is disclosed by the status line. */
    }
    const engines = shipEngines(
      [...connection.db.ownAuthoredFlightPowerFittings.iter()].filter(
        (r) => r.shipId === actor?.shipId,
      ),
      source?.doc,
    );
    const fitted = new Set(
      readShipCovers(
        [...connection.db.visibleShipCovers.iter()].find(
          (r) => r.shipId === actor?.shipId,
        )?.kinds,
      ),
    );
    const carried = new Set(
      carriedStacks(connection.db).map((item) => item.definitionId),
    );
    state = {
      ready,
      name: visit ? "Ship systems" : nameHere(),
      status: visit
        ? "Board a ship to check its systems"
        : budget
          ? (estimate ? "Estimate · " : "") + budgetStatus(budget)
          : !owned && !crew
            ? "Only the owner and crew can read ship systems"
            : "No compatible power installation",
      error,
      pending,
      budget: budget
        ? [
            ...budgetLines(budget),
            ...shieldLines(
              shield,
              source && plannedShield(source.doc, source.catalogRevision),
            ),
          ]
        : [],
      issues,
      powerIssue,
      canInspect: !!actor?.connected && !!source,
      engines: engines.map(({ mountId, label, on }) => ({
        id: mountId,
        label,
        connected: on,
        enabled: owned && binding?.lifecycle === "active",
      })),
      covers: coverKindsFor(
        source?.doc.mounts.map((mount) => mount.component) ?? [],
      ).map((kind) => {
        const { id, name } = shipCover(kind)!,
          on = fitted.has(kind);
        return {
          kind,
          label: name,
          on,
          owned: on || carried.has(id),
          enabled: owned,
        };
      }),
      fuel:
        actor?.shipId && (owned || crew)
          ? buildShipFuelState(connection.db, {
              shipId: actor.shipId,
              owned,
              crew,
            })
          : undefined,
      repairReport: actor?.shipId
        ? lastRepair(connection.db, actor.shipId)
        : undefined,
      repairProgress: actor?.shipId
        ? repairProgress(connection.db, actor.shipId)?.text
        : undefined,
      repair: actor?.shipId
        ? stationRepairOffer(connection.db, actor.shipId)
        : undefined,
      quantum: actor?.shipId
        ? quantumTankState(connection.db, { shipId: actor.shipId, owned })
        : undefined,
    };
    refreshDirectory();
    callbacks.invalidate();
  }
  async function power(mountId: string, enabled: boolean) {
    if (disposed || pending || !ready || !connection.isActive) return;
    const { owned, binding } = context();
    if (!owned || !binding) {
      error = "Your ship access changed. Reopen ship systems.";
      refresh();
      return;
    }
    pending = mountId;
    error = "";
    refresh();
    try {
      await connection.reducers.setShipEngineEnabled({
        shipId: binding.shipId,
        mountId,
        enabled,
      });
      if (!disposed && connection.isActive)
        gameAudio.play("engine-switch", 0.69);
    } catch (e) {
      if (!disposed) {
        error = String(e);
        callbacks.error(error);
      }
    } finally {
      pending = "";
      refresh();
    }
  }
  async function cover(kind: string, on: boolean) {
    const { actor, owned } = context();
    const revision = [...connection.db.ownInventoryState.iter()][0]?.revision;
    if (
      disposed ||
      pending ||
      !ready ||
      !connection.isActive ||
      !owned ||
      !actor?.shipId ||
      revision === undefined
    )
      return;
    pending = "cover:" + kind;
    error = "";
    refresh();
    try {
      await connection.reducers.fitShipCover({
        shipId: actor.shipId,
        kind,
        on,
        expectedRevision: revision,
        operationId: createOperationId(),
      });
    } catch (e) {
      if (!disposed) {
        error = String(e);
        callbacks.error(error);
      }
    } finally {
      pending = "";
      refresh();
    }
  }
  function readMap() {
    if (map) return map;
    const { actor, instance } = context();
    if (
      !ready ||
      disposed ||
      !source ||
      !actor ||
      !instance ||
      instance.documentJson !== documentJson
    )
      return;
    let storage: Storage | undefined;
    try {
      storage = window.localStorage;
    } catch {
      /* Session-only plans remain available. */
    }
    try {
      map = systemsMap(
        source,
        { actorId: actor.id, shipId: instance.id },
        connection.db.ownShipServiceRoutes.iter(),
        connection.db.ownShipCargoContainers.iter(),
        storage,
      );
      return map;
    } catch {
      error = "Map unavailable for this installation.";
      state.error = error;
      callbacks.invalidate();
      return;
    }
  }
  async function press(deviceId: string) {
    const { actor, instance } = context();
    if (
      disposed ||
      !ready ||
      pending ||
      !connection.isActive ||
      !actor ||
      !instance ||
      !state.directory?.some((d) => d.buttonId === deviceId)
    )
      return;
    const actorId = actor.id;
    pending = "panel:" + deviceId;
    error = "";
    refresh();
    try {
      await connection.reducers.pressShipButton({
        shipId: instance.id,
        deviceId,
      });
    } catch (e) {
      if (
        !disposed &&
        context().actor?.id === actorId &&
        context().instance?.id === instance.id
      )
        error = String(e);
    } finally {
      pending = "";
      refresh();
    }
  }
  async function runRepairOrFit(tag: string, fn: () => Promise<void>) {
    if (disposed || !ready || pending || !connection.isActive) return;
    pending = tag;
    error = "";
    refresh();
    try {
      await fn();
    } catch (e) {
      if (!disposed) {
        error = e instanceof Error ? e.message : String(e);
        callbacks.error(error);
      }
    } finally {
      pending = "";
      refresh();
      scheduleDirectory();
    }
  }
  const actions: Parameters<typeof createShipSystemsWindow>[1] = {
    map: readMap,
    press: (id) => void press(id),
    close: callbacks.close,
    power: (id, connected) => void power(id, connected),
    cover: (kind, on) => void cover(kind, on),
    repairVoxel: (spotId, amount) =>
      void runRepairOrFit("repair:" + spotId, () =>
        runRepairShipVoxel(connection, spotId, amount),
      ),
    workByHand: (targetId, withKits) =>
      void runRepairOrFit("hand:" + targetId, async () => {
        await connection.reducers.startHandRepair({ targetId, withKits });
        // The work shows on the HUD, and moving away ends it.
        callbacks.close();
      }),
    stripPart: (targetId, donorId) =>
      void runRepairOrFit("hand:" + targetId, async () => {
        await connection.reducers.stripShipPart({ targetId, donorId });
      }),
    aimDrones: (targetId, first) =>
      void runRepairOrFit("hand:" + targetId, async () => {
        await connection.reducers.aimRepairDrones({
          objectId: first ? targetId : "",
        });
      }),
    repairRoute: (routeId) => {
      const shipId = context().instance?.id ?? context().actor?.shipId;
      if (!shipId) return;
      void runRepairOrFit("route:" + routeId, () =>
        runRepairShipServiceRoute(connection, shipId, routeId),
      );
    },
    installFrame: (mountId, deckId, frameKind) => {
      const shipId = context().instance?.id;
      if (!shipId) return;
      void runRepairOrFit("frame:" + mountId, () =>
        runInstallMountFrame(connection, {
          shipId,
          mountId,
          deckId,
          frameKind,
        }),
      );
    },
    socketPart: (mountId, itemId) => {
      const shipId = context().instance?.id;
      if (!shipId) return;
      void runRepairOrFit("socket:" + mountId, () =>
        runSocketShipComponent(connection, { shipId, mountId, itemId }),
      );
    },
    unsocketPart: (mountId) => {
      const shipId = context().instance?.id;
      if (!shipId) return;
      void runRepairOrFit("unsocket:" + mountId, () =>
        runUnsocketShipComponent(connection, { shipId, mountId }),
      );
    },
    openRepairBay: callbacks.openRepairStock,
    rights: callbacks.rights,
    services: callbacks.services,
    switchRepairBay: (deviceId, enabled) => {
      const bay = [...connection.db.ownRepairBays.iter()].find(
        (row) => row.deviceId === deviceId,
      );
      if (bay)
        void runRepairOrFit("repair-bay:" + deviceId, () =>
          connection.reducers.setRepairBay({
            ...{ deviceId, enabled, expectedRevision: bay.revision },
          }),
        );
    },
    refuel: (containerId, litres) =>
      void runRepairOrFit("ship-refuel", () =>
        runRefuelShipFromCanister(connection, containerId, litres),
      ),
    buyFuel: (litres, credits) => {
      const { fuel } = state;
      if (!fuel?.sale) return;
      const { shipId, sale } = fuel;
      void runRepairOrFit("ship-fuel", () =>
        connection.reducers.buyShipFuel({
          ...{ shipId, litres, stationId: sale.stationId },
          mostCredits: credits,
          operationId: createOperationId(),
        }),
      );
    },
    buyRepair: (credits) => {
      const shipId = context().actor?.shipId;
      if (shipId)
        void runRepairOrFit("ship-repair", () =>
          buyStationRepair(connection, shipId, credits),
        );
    },
    fillQuantum: (canisterId) =>
      void runRepairOrFit("quantum-fill", () =>
        runFillQuantumTank(connection, canisterId),
      ),
    inspect: () => {
      const { instance, actor } = context();
      const source = systemsDesignSource(instance?.documentJson);
      if (
        !ready ||
        !source ||
        !actor?.connected ||
        !instance ||
        inspection ||
        inspectionLoading
      )
        return;
      inspectionLoading = true;
      inspectionJson = instance?.documentJson;
      inspectionShip = instance.id;
      inspectionActor = actor.id;
      void import("./systems-design")
        .then(({ openSystemsDesign }) => {
          inspectionLoading = false;
          if (disposed || inspection) return;
          const current = context();
          if (
            !current.actor?.connected ||
            current.actor.id !== inspectionActor ||
            current.instance?.id !== inspectionShip ||
            current.instance?.documentJson !== inspectionJson
          )
            return;

          inspection = openSystemsDesign(
            source,
            nameHere(),
            closeInspection,
            callbacks.canvas() ?? undefined,
            (message) => {
              error = message;
              refresh();
            },
            { actorId: actor.id, shipId: instance.id },
          );
        })
        .catch((e) => {
          inspectionLoading = false;
          if (!disposed) {
            error = String(e);
            refresh();
          }
        });
    },
  };
  const display = createShipSystemsWindow(() => state, actions);
  const live = () => {
    const supply = readableGrid();
    return (
      supply && {
        usedKw: supply.grid.demandW / 1000,
        madeKw: supply.grid.generationW / 1000,
        ratedKw: supply.ratedKw,
        brownout: supply.grid.brownout,
      }
    );
  };
  const page = ({ window, change }: PageOptions) =>
    createPowerSource(() => state, live, actions, { window, change });
  const watched = [
    connection.db.ownConstructionInstances,
    connection.db.ownCharacters,
    connection.db.ownStationVisit,
    connection.db.ownShips,
    connection.db.ownAuthoredFlights,
    connection.db.ownAuthoredFlightPowerFittings,
    connection.db.ownShipNetworks,
    connection.db.ownShipSystemsReport,
    connection.db.ownShipComponentDamage,
    connection.db.ownShipVoxelDamage,
    connection.db.ownShipPropellant,
    connection.db.ownShipTanks,
    connection.db.ownRearmStation,
    connection.db.ownStationRepairOffer,
    connection.db.ownStationRepairReport,
    connection.db.ownShipBuildQueue,
    connection.db.ownCharacterWallet,
    connection.db.visibleShipCovers,
    connection.db.ownInventoryState,
    connection.db.ownInventoryItems,
    connection.db.ownInventoryContainers,
  ];
  for (const table of watched) {
    table.onInsert(refresh);
    table.onDelete(refresh);
    table.onUpdate(refresh);
  }
  // Coalesce one replicated transaction without recompiling the budget for power ticks.
  let scheduled = false;
  function scheduleDirectory() {
    if (disposed || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      refreshDirectory();
    });
  }
  const topology = [
    connection.db.ownShipServiceRoutes,
    connection.db.ownShipCargoContainers,
    connection.db.ownShipMountSlots,
  ];
  function topologyChanged() {
    map = undefined;
    scheduleDirectory();
  }
  for (const table of topology) {
    table.onInsert(topologyChanged);
    table.onDelete(topologyChanged);
    table.onUpdate(topologyChanged);
  }
  const readings = [
    connection.db.ownShipPowerDevices,
    connection.db.ownShipInstruments,
    connection.db.visibleShipLogic,
    connection.db.visibleShipExhaust,
    connection.db.ownShipSwitches,
    connection.db.ownRepairBays,
    connection.db.ownReachableCargoItems,
    connection.db.visibleShipJumpDrives,
  ];
  for (const table of readings) {
    table.onInsert(scheduleDirectory);
    table.onUpdate(scheduleDirectory);
    table.onDelete(scheduleDirectory);
  }
  const grid = connection.db.ownShipPower;
  grid.onInsert(refreshPower);
  grid.onUpdate(refreshPower);
  grid.onDelete(refreshPower);
  const subscription = connection
    .subscriptionBuilder()
    .onApplied(() => {
      if (disposed) subscription.unsubscribe();
      else {
        ready = true;
        refresh();
      }
    })
    .onError(() => {
      if (!disposed) {
        ready = false;
        closeInspection();
        error = "Ship systems are unavailable. Reconnect and try again.";
        refresh();
      }
    })
    .subscribe([
      tables.ownAuthoredFlights,
      tables.ownAuthoredFlightPowerFittings,
      tables.ownShipNetworks,
      tables.ownShipSystemsReport,
      tables.ownShipMountSlots,
      tables.ownRepairBays,
      tables.ownReachableCargoItems,
      tables.ownShipVoxelDamage,
      tables.ownShipPropellant,
      tables.ownShipTanks,
      tables.ownShipServiceRoutes,
      tables.ownShipPowerDevices,
      tables.ownShipInstruments,
      tables.visibleShipJumpDrives,
    ]);
  refresh();
  return {
    ...{ display, page },
    dispose() {
      if (disposed) return;
      disposed = true;
      closeInspection();
      for (const table of watched) {
        table.removeOnInsert(refresh);
        table.removeOnDelete(refresh);
        table.removeOnUpdate(refresh);
      }
      for (const table of readings) {
        table.removeOnInsert(scheduleDirectory);
        table.removeOnUpdate(scheduleDirectory);
        table.removeOnDelete(scheduleDirectory);
      }
      for (const table of topology) {
        table.removeOnInsert(topologyChanged);
        table.removeOnDelete(topologyChanged);
        table.removeOnUpdate(topologyChanged);
      }
      grid.removeOnInsert(refreshPower);
      grid.removeOnUpdate(refreshPower);
      grid.removeOnDelete(refreshPower);
      if (subscription.isActive()) subscription.unsubscribe();
    },
  };
}
