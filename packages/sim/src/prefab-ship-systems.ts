/**
 * Prefab ship -> ship-systems compile (S4-1). One pure adapter from a trusted prefab binding
 * (grammar document + pinned component catalogue revision) and the ship's component damage to
 * `compileShipSystems`, shared by the world authority (private `ship_systems_state` rows) and the
 * client estimator, so the two can never disagree about the same inputs.
 *
 * - Placement ids are the placed-object ids combat damage uses (`mount:<mountId>`), never the
 *   reusable catalogue id.
 * - Every non-interior mount gets its own synthetic hardpoint at exactly its placement (the
 *   prefab grammar already validated the mount; this only restates it in ship-systems terms).
 * - Networks use bus mode (every compatible port on the ship joined), the default for prefab
 *   ships; explicit routes arrive with the Shipyard route tools.
 * - Tanks and magazines are reported full: fuel and ammunition contents are S4-3 runtime state.
 * - Roof mount tiles add their plinth/ring mass to the hull. The drive of a large one is drawn by
 *   the guns on it (`mount-draw.ts`); that of a smaller one is not in the budget.
 *
 * This is a budget, not a resource simulation: nothing here moves fuel or energy or grants
 * control. Deterministic and bounded; inputs are never mutated.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { composedShipComponentCatalog } from "./component-catalogs";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  SHIP_COMPONENT_CATALOG_ID,
  SHIP_COMPONENT_CATALOG_REVISIONS,
  buildShipComponentCatalog,
  type ShipComponentCatalogRevision,
} from "@sidereal/content/ship-components-source";
import {
  SHIP_SIZE_CELLS,
  SHIP_SIZE_CLASSES,
  type ShipComponentCatalog,
  type ShipComponentDefinition,
  type ShipComponentPlacement,
  type ShipHardpoint,
  type ShipHullSystemsProfile,
  type ShipSizeClass,
} from "@sidereal/content/ship-components";
import {
  installedPropulsion,
  placeMount,
  prefabStats,
  volumeGeometry,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { mountTileSpec } from "@sidereal/content/ship-mount-tiles";
import { G } from "@sidereal/content/construction-grammar";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { shipOuterAreaM2 } from "./ship-outer-area";
import { prefabToShipMetres } from "./prefab-construction";
import {
  SHIP_SYSTEMS_MODES,
  compileShipSystems,
  degradeShipComponent,
  shipPowerDemandKw,
  shipPowerPriority,
  type ShipNetworkReport,
  type ShipSystemsInput,
  type ShipSystemsMode,
  type ShipSystemsReport,
} from "./ship-systems";
import { mountedDraw, withMount } from "./mount-draw";
import { MOUNT_FRAME_SPECS, isValidMountFrameKind } from "./ship-mounts";
import {
  allocateShipChannelViaRoutes,
  channelToServiceNetworkKind,
  deriveDefaultPrefabServiceGraph,
  type PersistedServiceFeedthroughInput,
  type PersistedServiceRouteInput,
} from "./ship-service-routes";

/** Bump when the adapter's mapping changes, so stored compiles are recomputed. */
export const PREFAB_SHIP_SYSTEMS_REVISION = 2;
/** Placed-object id of a prefab mount (same as `ship_component_damage.objectId`). */
export const prefabMountObjectId = (mountId: string) => `mount:${mountId}`;

const SIZE: Record<string, ShipSizeClass> = {
  S: "SM",
  M: "MD",
  L: "LG",
  XL: "XL",
};
/** Bare-hull radiative rejection by size (kW), as in the reference fits. Proposed. */
const PASSIVE_REJECTION_KW: Record<ShipSizeClass, number> = {
  SM: 15,
  MD: 30,
  LG: 60,
  XL: 120,
  // No hull is that large: a size of parts only.
  XXL: 240,
};

/** The hardpoint the mount was validated against: the component's own size, or for edge
 * openings (measured by width, 2 m per size cell) the opening exactly as wide as the part. */
function hardpointSize(
  d: ShipComponentDefinition | undefined,
  attach: string,
): ShipSizeClass {
  if (!d) return "SM";
  if (attach === "edge")
    return (
      SHIP_SIZE_CLASSES.find(
        (s) => 2 * SHIP_SIZE_CELLS[s] === d.mount.cells[0],
      ) ?? d.sizeClass
    );
  return d.sizeClass;
}

const catalogs = new Map<string, ShipComponentCatalog>();
/** The full ship component catalogue for a prefab binding's pinned revision string. */
export function shipComponentCatalogFor(
  revision: string,
): ShipComponentCatalog {
  const composed = composedShipComponentCatalog(revision);
  if (composed) return composed;
  let catalog = catalogs.get(revision);
  if (!catalog) {
    const n = SHIP_COMPONENT_CATALOG_REVISIONS.find(
      (r) => revision === `${SHIP_COMPONENT_CATALOG_ID}@${r}`,
    );
    if (n === undefined)
      throw Error(`Unsupported ship component catalog ${revision}`);
    catalog = buildShipComponentCatalog(n as ShipComponentCatalogRevision);
    catalogs.set(revision, catalog);
  }
  return catalog;
}

export interface PrefabComponentCondition {
  /** `mount:<mountId>` */
  objectId: string;
  /** Damage-state performance 0..1. */
  performance: number;
}

export interface PersistedMountSlotInput {
  mountId: string;
  deckId: string;
  frameKind: string;
  socketedItemId: string;
  componentDefinitionId: string;
}

export interface PrefabShipSystemsOptions {
  mountSlots?: readonly PersistedMountSlotInput[];
  serviceRoutes?: readonly PersistedServiceRouteInput[];
  serviceFeedthroughs?: readonly PersistedServiceFeedthroughInput[];
}

const orderText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const r2 = (v: number) => Math.round(v * 100) / 100;

/** What is installed where in a prefab ship, with the ratings of its engines, and the heat that its
 * hull loses by itself. The part of `prefabShipSystemsInput` that costs little. */
export function prefabInstalledParts(
  doc: ShipPrefabDocumentV1,
  catalogRevision: string,
  options?: Pick<PrefabShipSystemsOptions, "mountSlots">,
) {
  const base = shipComponentCatalogFor(catalogRevision);
  const rating = installedPropulsion(doc);
  // Use the same installed ratings for the shipyard estimate, power and
  // fuel metering as for IFCS. Never mutate the shared catalogue snapshot.
  const catalog = rating
    ? {
        ...base,
        components: base.components.map((part) => {
          const drive = part.propulsion;
          const scale = rating.scale(part.id);
          if (!drive || scale === 1) return part;
          return {
            ...part,
            propulsion: {
              ...drive,
              thrustKn: drive.thrustKn * scale,
              specificImpulseS: Math.round(drive.specificImpulseS * scale),
              ...(drive.reverseThrustKn !== undefined
                ? {
                    reverseThrustKn:
                      drive.reverseThrustKn * rating.scale(part.id, true),
                  }
                : {}),
            },
          };
        }),
      }
    : base;
  const specs = prefabComponentCatalogFor(catalogRevision);
  const toShip = prefabToShipMetres(doc);
  const geoms = doc.volumes.map(volumeGeometry);
  const hardpoints: ShipHardpoint[] = [];
  const components: ShipComponentPlacement[] = [];
  const defs = new Map(catalog.components.map((c) => [c.id, c]));
  for (const m of doc.mounts) {
    const spec = specs.get(m.component);
    const mp = placeMount(m, spec, geoms, doc);
    const [x, y] = toShip(mp.anchor);
    const position: [number, number, number] = [x, y, mp.anchorZ / 16];
    const id = prefabMountObjectId(m.id);
    let hardpointId: string | null = null;
    if (m.attach !== "interior") {
      hardpointId = `hardpoint:${m.id}`;
      hardpoints.push({
        id: hardpointId,
        socket:
          m.attach === "face"
            ? mp.rear && spec?.attach.includes("rear")
              ? "rear"
              : "face"
            : m.attach,
        sizeClass: hardpointSize(defs.get(m.component), m.attach),
        position,
        quarterTurns: mp.quarterTurns,
        reflected: false,
      });
    }
    components.push({
      id,
      componentId: m.component,
      position,
      quarterTurns: mp.quarterTurns,
      reflected: false,
      hardpointId,
      ...(defs.get(m.component)?.weapon && {
        mountDraw: mountedDraw(doc, m.id),
      }),
    });
  }
  const mountSlots = options?.mountSlots ?? [];
  if (mountSlots.length > 0) {
    for (const slot of [...mountSlots].sort((a, b) =>
      orderText(a.mountId, b.mountId),
    )) {
      const id = prefabMountObjectId(slot.mountId);
      const existingIdx = components.findIndex((c) => c.id === id);
      if (!slot.socketedItemId || !slot.componentDefinitionId) {
        if (existingIdx >= 0) components.splice(existingIdx, 1);
        continue;
      }
      const def = defs.get(slot.componentDefinitionId);
      if (!def) continue;
      if (existingIdx >= 0) {
        components[existingIdx] = {
          ...components[existingIdx],
          componentId: def.id,
        };
      } else {
        const frameSpec = isValidMountFrameKind(slot.frameKind)
          ? MOUNT_FRAME_SPECS[slot.frameKind]
          : undefined;
        const socket = frameSpec?.socket ?? "interior";
        let hardpointId: string | null = null;
        if (socket !== "interior") {
          hardpointId = `hardpoint:${slot.mountId}`;
          hardpoints.push({
            id: hardpointId,
            socket,
            sizeClass: frameSpec?.maxComponentSizeClass ?? def.sizeClass,
            position: [0, 0, 0],
            quarterTurns: 0,
            reflected: false,
          });
        }
        components.push({
          id,
          componentId: def.id,
          position: [0, 0, 0],
          quarterTurns: 0,
          reflected: false,
          hardpointId,
        });
      }
    }
  }
  const sizeClass = SIZE[doc.sizeClass] ?? "SM";
  return {
    ...{ catalog, components, hardpoints, sizeClass },
    passiveHeatRejectionKw: PASSIVE_REJECTION_KW[sizeClass],
  };
}

/** The `compileShipSystems` input for a prefab ship at a catalogue revision and damage state. */
export function prefabShipSystemsInput(
  doc: ShipPrefabDocumentV1,
  catalogRevision: string,
  damage: readonly PrefabComponentCondition[] = [],
  options?: PrefabShipSystemsOptions,
): ShipSystemsInput {
  const { catalog, components, hardpoints, sizeClass, passiveHeatRejectionKw } =
      prefabInstalledParts(doc, catalogRevision, options),
    stats = prefabStats(doc, prefabComponentCatalogFor(catalogRevision));
  const tileMassKg = (doc.mountTiles ?? []).reduce(
    (kg, t) => kg + (mountTileSpec(t.kind, t.size)?.massKg ?? 0),
    0,
  );
  const heightM = Math.max(
    0,
    ...doc.volumes.map((v) => {
      const [z0, z1] = G.heightClasses[v.height].z;
      return (z1 - z0) / 16;
    }),
  );
  const hull: ShipHullSystemsProfile = {
    id: `prefab:${doc.id}:r${doc.revision}`,
    sizeClass,
    massKg: stats.structureMassKg + tileMassKg,
    lengthM: stats.lengthM,
    beamM: stats.beamM,
    heightM,
    outerAreaM2: shipOuterAreaM2(doc),
    decks: doc.decks.length,
    passiveHeatRejectionKw,
    hardpoints,
  };
  const known = new Set(components.map((c) => c.id));
  const performance: Record<string, number> = {};
  for (const d of [...damage].sort((a, b) =>
    a.objectId < b.objectId ? -1 : a.objectId > b.objectId ? 1 : 0,
  ))
    if (
      known.has(d.objectId) &&
      Number.isFinite(d.performance) &&
      d.performance < 1
    )
      performance[d.objectId] = Math.min(1, Math.max(0, d.performance));
  return {
    catalog,
    hull,
    components,
    ...(Object.keys(performance).length ? { performance } : {}),
  };
}

export interface PrefabShipSystemsCompile {
  /** Side jet thrust relative to the axial nozzle at equal throttle. */
  lateralRcsMultiplier?: number;
  input: ShipSystemsInput;
  report: ShipSystemsReport;
  /** sha256 of everything the report depends on (dirty detection, not authority). */
  inputHash: string;
  damaged: number;
  destroyed: number;
}

function applyPersistedServiceRoutes(
  input: ShipSystemsInput,
  report: ShipSystemsReport,
  serviceRoutes: readonly PersistedServiceRouteInput[],
  serviceFeedthroughs: readonly PersistedServiceFeedthroughInput[],
): ShipSystemsReport {
  if (serviceRoutes.length === 0) return report;
  const activeKinds = new Set(serviceRoutes.map((r) => r.networkKind));
  const defs = new Map(input.catalog.components.map((c) => [c.id, c]));
  const resolved = input.components
    .map((p) => {
      const base = defs.get(p.componentId);
      if (!base) return undefined;
      const perf = input.performance?.[p.id];
      return {
        p,
        d: withMount(
          perf !== undefined ? degradeShipComponent(base, perf) : base,
          p.mountDraw,
          perf,
        ),
      };
    })
    .filter(
      (r): r is { p: ShipComponentPlacement; d: ShipComponentDefinition } =>
        !!r,
    );

  const nextNetworks: ShipNetworkReport[] = [];
  const routedChannels = new Set<string>();
  const channelSpecs: readonly {
    channel: "power" | "coolant" | "fuel" | "data" | "ventilation";
    rate: (d: ShipComponentDefinition) => [number, number];
    unit: string;
  }[] = [
    {
      channel: "power",
      rate: (d) => [
        d.power.generationKw +
          (d.kind === "battery" ? d.power.maxDischargeKw : 0),
        d.power.activeKw,
      ],
      unit: "kW",
    },
    {
      channel: "coolant",
      rate: (d) => [d.fluids.coolantSupplyLps, d.fluids.coolantDemandLps],
      unit: "L/s",
    },
    {
      channel: "fuel",
      rate: (d) => [
        d.ports.find((p) => p.id === "fuel-out")?.capacity ?? 0,
        d.fluids.fuelActiveLps,
      ],
      unit: "L/s",
    },
    {
      channel: "data",
      rate: (d) => [d.data.supplyKbps, d.data.demandKbps],
      unit: "kbit/s",
    },
    {
      channel: "ventilation",
      rate: (d) => [
        d.fluids.airSupplyM3s,
        d.ports.find((p) => p.id === "air-in")?.capacity ?? 0,
      ],
      unit: "m3/s",
    },
  ];

  const byId = new Map(resolved.map((r) => [r.p.id, r]));
  for (const spec of channelSpecs) {
    const kind = channelToServiceNetworkKind(spec.channel);
    if (!kind || !activeKinds.has(kind)) continue;
    routedChannels.add(spec.channel);
    const channelMembers = resolved.filter((r) =>
      r.d.ports.some((port) => port.channel === spec.channel),
    );
    const alloc = allocateShipChannelViaRoutes({
      channel: spec.channel,
      nodeIds: channelMembers.map((r) => r.p.id),
      routes: serviceRoutes,
      feedthroughs: serviceFeedthroughs,
      supplies: [],
      demands: [],
      seconds: 1,
    });
    for (const islandMembers of alloc.islands) {
      const supply = islandMembers.reduce(
        (n, id) => n + (byId.has(id) ? spec.rate(byId.get(id)!.d)[0] : 0),
        0,
      );
      const demand = islandMembers.reduce(
        (n, id) => n + (byId.has(id) ? spec.rate(byId.get(id)!.d)[1] : 0),
        0,
      );
      nextNetworks.push({
        channel: spec.channel,
        members: islandMembers,
        supply: r2(supply),
        demand: r2(demand),
        unit: spec.unit,
      });
    }
  }

  // Keep unrouted channels on their existing bus networks.
  const mergedNetworks = [
    ...report.networks.filter((n) => !routedChannels.has(n.channel)),
    ...nextNetworks,
  ];

  // For routed power networks, recompute per-mode power supply via allocateConstructionServices.
  const nextModes = { ...report.power.modes };
  if (activeKinds.has("power")) {
    const powerMembers = resolved.filter((r) =>
      r.d.ports.some((port) => port.channel === "power"),
    );
    const nodeIds = powerMembers.map((r) => r.p.id);
    for (const mode of SHIP_SYSTEMS_MODES) {
      const supplies = powerMembers
        .map((r) => ({
          portId: r.p.id,
          availableQuantity:
            (r.d.power.generationKw +
              (r.d.kind === "battery" ? r.d.power.maxDischargeKw : 0)) *
            1000,
        }))
        .filter((s) => s.availableQuantity > 0);
      const demands = powerMembers
        .filter((r) =>
          r.d.ports.some(
            (port) =>
              port.channel === "power" &&
              (port.direction === "in" || port.direction === "both"),
          ),
        )
        .map((r) => ({
          portId: r.p.id,
          requestedQuantity: shipPowerDemandKw(r.d, mode, r.p) * 1000,
          priority: Math.max(0, Math.min(255, 255 - shipPowerPriority(r.d))),
        }));
      const alloc = allocateShipChannelViaRoutes({
        channel: "power",
        nodeIds,
        routes: serviceRoutes,
        feedthroughs: serviceFeedthroughs,
        supplies,
        demands,
        seconds: 1,
      });
      const supply: Record<string, number> = {
        ...report.power.modes[mode].supply,
      };
      let brownout = report.power.modes[mode].brownout;
      for (const dem of demands) {
        const frac = r2(alloc.deliveredFraction[dem.portId] ?? 0);
        supply[dem.portId] = frac;
        if (dem.requestedQuantity > 0 && frac < 1) brownout = true;
      }
      nextModes[mode] = {
        ...report.power.modes[mode],
        brownout,
        supply,
      };
    }
  }

  return {
    ...report,
    connectionMode: "explicit",
    power: {
      ...report.power,
      modes: nextModes,
    },
    networks: mergedNetworks,
  };
}

/** Compile a prefab ship's systems budget. Throws only on malformed prefab or catalogue input. */
export function compilePrefabShipSystems(
  doc: ShipPrefabDocumentV1,
  catalogRevision: string,
  damage: readonly PrefabComponentCondition[] = [],
  options?: PrefabShipSystemsOptions,
): PrefabShipSystemsCompile {
  const input = prefabShipSystemsInput(doc, catalogRevision, damage, options);
  const performance = input.performance ?? {};
  const mountSlots = options?.mountSlots ?? [];
  const serviceRoutes = options?.serviceRoutes ?? [];
  const serviceFeedthroughs = options?.serviceFeedthroughs ?? [];
  const hasPersistedTopology =
    mountSlots.length > 0 ||
    serviceRoutes.length > 0 ||
    serviceFeedthroughs.length > 0;
  const hashPayload: Record<string, unknown> = {
    adapter: PREFAB_SHIP_SYSTEMS_REVISION,
    propulsion: installedPropulsion(doc)?.revision,
    catalog: catalogRevision,
    prefab: [doc.id, doc.revision],
    hull: input.hull,
    components: input.components,
    performance,
  };
  if (hasPersistedTopology) {
    hashPayload.mountSlots = [...mountSlots].sort((a, b) =>
      orderText(a.mountId, b.mountId),
    );
    hashPayload.serviceRoutes = [...serviceRoutes].sort((a, b) =>
      orderText(a.routeId, b.routeId),
    );
    hashPayload.serviceFeedthroughs = [...serviceFeedthroughs].sort((a, b) =>
      orderText(a.feedthroughId, b.feedthroughId),
    );
  }
  if (doc.serviceLines) hashPayload.serviceLines = doc.serviceLines;
  const inputHash = bytesToHex(
    sha256(utf8ToBytes(JSON.stringify(hashPayload))),
  );
  const values = Object.values(performance);
  const baseReport = compileShipSystems(input);
  // Nobody laid lines in this ship: those of its design count, when it has any of its own.
  const lines =
    serviceRoutes.length > 0
      ? { routes: serviceRoutes, feedthroughs: serviceFeedthroughs }
      : doc.serviceLines &&
        deriveDefaultPrefabServiceGraph(doc, catalogRevision, { mountSlots });
  const report = lines
    ? applyPersistedServiceRoutes(
        input,
        baseReport,
        lines.routes,
        lines.feedthroughs,
      )
    : baseReport;
  return {
    input,
    report,
    inputHash,
    lateralRcsMultiplier: installedPropulsion(doc)?.lateralRcsMultiplier,
    damaged: values.filter((v) => v < 1).length,
    destroyed: values.filter((v) => v <= 0).length,
  };
}

/**
 * What a placed component can deliver by the compiled budget (S4-1 interface for flight and module
 * performance; S4-1 itself gates nothing on it):
 * - `power`: supplied fraction of its power demand in `mode` after priority brownout (1 when it
 *   draws no power);
 * - `fuel`: 1 when it burns fuel and shares a fuel network with a tank that is not destroyed (or it
 *   burns none), else 0 (bus mode joins every fuel port);
 * - `performance`: its damage-state output multiplier.
 * Keys are placement ids (`mount:<mountId>`); flight fittings name the same mount as
 * `mount-<mountId>` (reversers `mount-<mountId>#reverser`).
 */
export interface PlacementAvailability {
  power: number;
  fuel: number;
  performance: number;
}
export function shipSystemsAvailability(
  compiled: Pick<PrefabShipSystemsCompile, "input" | "report">,
  mode: ShipSystemsMode = "combat",
): Record<string, PlacementAvailability> {
  const { input, report } = compiled;
  const defs = new Map(input.catalog.components.map((c) => [c.id, c]));
  const perf = (id: string) => input.performance?.[id] ?? 1;
  const componentOf = new Map(input.components.map((p) => [p.id, p]));
  const fed = new Set<string>();
  for (const network of report.networks) {
    if (network.channel !== "fuel") continue;
    const live = network.members.some((id) => {
      const d = defs.get(componentOf.get(id)?.componentId ?? "");
      return !!d && d.fluids.fuelCapacityL > 0 && perf(id) > 0;
    });
    if (live) for (const id of network.members) fed.add(id);
  }
  const supply = report.power.modes[mode].supply;
  const out: Record<string, PlacementAvailability> = {};
  for (const p of [...input.components].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )) {
    const d = defs.get(p.componentId);
    if (!d) continue;
    const burns = d.fluids.fuelActiveLps > 0 || d.fluids.fuelIdleLps > 0;
    out[p.id] = {
      power: d.power.peakKw > 0 ? (supply[p.id] ?? 0) : 1,
      fuel: burns ? (fed.has(p.id) ? 1 : 0) : 1,
      performance: perf(p.id),
    };
  }
  return out;
}
