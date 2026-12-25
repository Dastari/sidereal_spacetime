/**
 * Pure under-floor service routing geometry, validation, voxel-breach intersection,
 * and `allocateConstructionServices` bridge (issue #188).
 *
 * - Persisted routes run on a deck (`deckId`) along bounded finite orthogonal 2D waypoints `[x, y]`.
 * - Multi-deck risers (`ship_service_feedthrough`) bridge two distinct decks at `[x, y]`.
 * - Voxel structural breaches intersecting a route segment or feedthrough sever it deterministically.
 * - Live allocation delegates to `allocateConstructionServices` from `./construction-services`
 *   with severed routes/feedthroughs passed in `availability.disabledRouteIds`/`disabledNodeIds`,
 *   ensuring severed conduits genuinely cut downstream power/fuel/coolant/data/life-support supply.
 */
import {
  SHIP_COMPONENT_CATALOG_ID,
  SHIP_COMPONENT_CATALOG_REVISIONS,
  buildShipComponentCatalog,
  type ShipComponentCatalogRevision,
} from "@sidereal/content/ship-components-source";
import type {
  ShipComponentCatalog,
  ShipComponentChannel,
  ShipComponentDefinition,
} from "@sidereal/content/ship-components";
import {
  placeMount,
  volumeGeometry,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { composedShipComponentCatalog } from "./component-catalogs";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import { PREFAB_DECK_ID, prefabToShipMetres } from "./prefab-construction";
import {
  allocateConstructionServices,
  type CompiledServiceNetwork,
  type ConstructionServiceChannel,
  type ServiceDemand,
  type ServicePort,
  type ServiceRoute,
  type ServiceSupply,
} from "./construction-services";

export const SERVICE_ROUTE_NETWORK_KINDS = [
  "power",
  "data",
  "fluid",
  "life_support",
] as const;

export type ServiceRouteNetworkKind =
  (typeof SERVICE_ROUTE_NETWORK_KINDS)[number];

export const SHIP_SERVICE_ROUTE_LIMITS = Object.freeze({
  maxRoutesPerShip: 256,
  maxFeedthroughsPerShip: 128,
  maxReceiptsPerActor: 4096,
  maxGraphRoutesJsonBytes: 131072,
  maxGraphFeedthroughsJsonBytes: 65536,
  minWaypoints: 2,
  maxWaypoints: 32,
  maxCoordM: 128,
  maxSegmentLengthM: 128,
  maxTotalLengthM: 256,
  orthoEpsilonM: 1e-4,
  minSegmentLengthM: 1e-4,
  /** Exterior mount margin in metres around ship volume boxes for ship-local deck bounds. */
  defaultBoundsMarginM: 1.0,
  /** 1/16 m ship voxel half-cell margin for breach-to-conduit intersection. */
  hitMarginM: 1 / 16,
  /** Default conduit capacity per second in construction-services base units (J/s, kg/s, byte/s, mol/s). */
  defaultConduitRatePerSecond: 1e9,
});

export type RouteWaypoint2D = [number, number];

export interface PersistedServiceRouteInput {
  routeId: string;
  deckId: string;
  networkKind: ServiceRouteNetworkKind;
  fromNodeId: string;
  toNodeId: string;
  waypoints: readonly RouteWaypoint2D[];
  severed: boolean;
  /** What the trunk carries at most. Ships leave it out: any conduit is enough. */
  capacityPerSecond?: number;
}

export interface PersistedServiceFeedthroughInput {
  feedthroughId: string;
  fromDeckId: string;
  toDeckId: string;
  x: number;
  y: number;
  networkKind: ServiceRouteNetworkKind;
  severed: boolean;
}

const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/;
const NODE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:@-]{0,79}$/;
const JUNCTION_NODE_RE = /^junction:[a-zA-Z0-9][a-zA-Z0-9._:-]{0,69}$/;
const OP_ID_RE = /^[a-zA-Z0-9:_./-]{1,80}$/;

function round4(v: number): number {
  return Math.round(v * 1e4) / 1e4 + 0;
}

export function isValidServiceNetworkKind(
  value: string,
): value is ServiceRouteNetworkKind {
  return (SERVICE_ROUTE_NETWORK_KINDS as readonly string[]).includes(value);
}

export function assertValidServiceNetworkKind(
  value: string,
): ServiceRouteNetworkKind {
  if (typeof value !== "string" || !isValidServiceNetworkKind(value))
    throw Error(`Unsupported service network kind: ${String(value)}`);
  return value;
}

export function assertValidServiceRouteId(routeId: string): string {
  if (typeof routeId !== "string" || !ID_RE.test(routeId))
    throw Error("Invalid service route ID");
  return routeId;
}

export function assertValidFeedthroughId(feedthroughId: string): string {
  if (typeof feedthroughId !== "string" || !ID_RE.test(feedthroughId))
    throw Error("Invalid service feedthrough ID");
  return feedthroughId;
}

export function assertValidServiceNodeId(nodeId: string): string {
  if (typeof nodeId !== "string" || !NODE_ID_RE.test(nodeId))
    throw Error("Invalid service node ID");
  return nodeId;
}

export function assertValidServiceDeckId(deckId: string): string {
  if (typeof deckId !== "string" || !ID_RE.test(deckId))
    throw Error("Invalid deck ID");
  return deckId;
}

export function assertValidServiceOperationId(operationId: string): string {
  if (typeof operationId !== "string" || !OP_ID_RE.test(operationId))
    throw Error("Invalid service route operation ID");
  return operationId;
}

export function serviceRouteKey(shipId: string, routeId: string): string {
  if (typeof shipId !== "string" || !shipId.trim())
    throw Error("Ship ID is required");
  return `${shipId}/${assertValidServiceRouteId(routeId)}`;
}

export function serviceFeedthroughKey(
  shipId: string,
  feedthroughId: string,
): string {
  if (typeof shipId !== "string" || !shipId.trim())
    throw Error("Ship ID is required");
  return `${shipId}/${assertValidFeedthroughId(feedthroughId)}`;
}

export function serviceRouteReceiptKey(
  actorId: string,
  operationId: string,
): string {
  if (typeof actorId !== "string" || !actorId.trim())
    throw Error("Actor ID is required");
  return `${actorId}:${assertValidServiceOperationId(operationId)}`;
}

/** Map high-level service route network kinds to ship-systems channels. */
export function serviceNetworkKindChannels(
  networkKind: ServiceRouteNetworkKind,
): readonly ShipComponentChannel[] {
  switch (networkKind) {
    case "power":
      return ["power"];
    case "data":
      return ["data"];
    case "fluid":
      return ["fuel", "coolant"];
    case "life_support":
      return ["ventilation"];
  }
}

/** Map ship-systems channel back to persisted route networkKind. */
export function channelToServiceNetworkKind(
  channel: ShipComponentChannel,
): ServiceRouteNetworkKind | null {
  switch (channel) {
    case "power":
      return "power";
    case "data":
      return "data";
    case "fuel":
    case "coolant":
      return "fluid";
    case "ventilation":
      return "life_support";
    case "ammo":
    case "quantum":
      return null;
  }
}

/** Validate finite feedthrough coordinates `[x, y]` in ship-local metres. */
export function assertValidFeedthroughCoords(
  x: number,
  y: number,
): RouteWaypoint2D {
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  )
    throw Error("Feedthrough coordinates must be finite");
  if (
    Math.abs(x) > SHIP_SERVICE_ROUTE_LIMITS.maxCoordM ||
    Math.abs(y) > SHIP_SERVICE_ROUTE_LIMITS.maxCoordM
  )
    throw Error(
      `Feedthrough coordinates exceed ±${SHIP_SERVICE_ROUTE_LIMITS.maxCoordM} m`,
    );
  return [round4(x), round4(y)];
}

/**
 * Validate a parsed array of `[x, y]` ship-local metre waypoints.
 * Enforces bounded count, finite bounded coordinates, non-zero orthogonal segments,
 * and per-segment + total route length limits.
 */
export function validateRouteWaypoints(parsed: unknown): RouteWaypoint2D[] {
  if (!Array.isArray(parsed)) throw Error("Waypoints must be an array");
  if (
    parsed.length < SHIP_SERVICE_ROUTE_LIMITS.minWaypoints ||
    parsed.length > SHIP_SERVICE_ROUTE_LIMITS.maxWaypoints
  )
    throw Error(
      `Waypoints must contain between ${SHIP_SERVICE_ROUTE_LIMITS.minWaypoints} and ${SHIP_SERVICE_ROUTE_LIMITS.maxWaypoints} points`,
    );

  const points: RouteWaypoint2D[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const pt = parsed[i];
    if (
      !Array.isArray(pt) ||
      pt.length !== 2 ||
      typeof pt[0] !== "number" ||
      typeof pt[1] !== "number" ||
      !Number.isFinite(pt[0]) ||
      !Number.isFinite(pt[1])
    )
      throw Error(`Waypoint ${i} must be a finite [x, y] pair`);
    if (
      Math.abs(pt[0]) > SHIP_SERVICE_ROUTE_LIMITS.maxCoordM ||
      Math.abs(pt[1]) > SHIP_SERVICE_ROUTE_LIMITS.maxCoordM
    )
      throw Error(
        `Waypoint ${i} exceeds ship bounds (±${SHIP_SERVICE_ROUTE_LIMITS.maxCoordM} m)`,
      );
    points.push([round4(pt[0]), round4(pt[1])]);
  }

  let totalLengthM = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const dx = Math.abs(b[0] - a[0]);
    const dy = Math.abs(b[1] - a[1]);
    const len = Math.hypot(dx, dy);
    if (len < SHIP_SERVICE_ROUTE_LIMITS.minSegmentLengthM)
      throw Error(`Route segment ${i - 1} has zero length`);
    if (
      dx > SHIP_SERVICE_ROUTE_LIMITS.orthoEpsilonM &&
      dy > SHIP_SERVICE_ROUTE_LIMITS.orthoEpsilonM
    )
      throw Error(`Route segment ${i - 1} must be orthogonal (axis-aligned)`);
    if (len > SHIP_SERVICE_ROUTE_LIMITS.maxSegmentLengthM)
      throw Error(
        `Route segment ${i - 1} exceeds ${SHIP_SERVICE_ROUTE_LIMITS.maxSegmentLengthM} m`,
      );
    totalLengthM += len;
    if (totalLengthM > SHIP_SERVICE_ROUTE_LIMITS.maxTotalLengthM + 1e-6)
      throw Error(
        `Route total length exceeds ${SHIP_SERVICE_ROUTE_LIMITS.maxTotalLengthM} m`,
      );
  }
  return points;
}

/**
 * Parse and validate `waypointsJson`: JSON array of `[x, y]` ship-local metre points.
 * Enforces bounded count, finite bounded coordinates, non-zero orthogonal segments,
 * and per-segment + total route length limits.
 */
export function parseAndValidateRouteWaypoints(
  waypointsJson: string,
): RouteWaypoint2D[] {
  if (typeof waypointsJson !== "string" || waypointsJson.length > 8192)
    throw Error("Invalid waypoints JSON");
  let parsed: unknown;
  try {
    parsed = JSON.parse(waypointsJson);
  } catch {
    throw Error("Waypoints must be valid JSON");
  }
  return validateRouteWaypoints(parsed);
}

/** Exact Euclidean distance from point `(px, py)` to line segment `[(ax, ay), (bx, by)]`. */
export function pointToSegmentDistance2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax,
    vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-12) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

/** True when any segment of `waypoints` intersects a circle `(x, y, radiusM + hitMarginM)`. */
export function routeIntersectsCircle(
  waypoints: readonly RouteWaypoint2D[],
  x: number,
  y: number,
  radiusM: number,
  marginM: number = SHIP_SERVICE_ROUTE_LIMITS.hitMarginM,
): boolean {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(radiusM) ||
    radiusM < 0
  )
    return false;
  const threshold = radiusM + marginM;
  for (let i = 1; i < waypoints.length; i++) {
    const [ax, ay] = waypoints[i - 1];
    const [bx, by] = waypoints[i];
    if (pointToSegmentDistance2D(x, y, ax, ay, bx, by) <= threshold)
      return true;
  }
  return false;
}

/** True when a feedthrough at `(fx, fy)` intersects a circle `(x, y, radiusM + hitMarginM)`. */
export function feedthroughIntersectsCircle(
  fx: number,
  fy: number,
  x: number,
  y: number,
  radiusM: number,
  marginM: number = SHIP_SERVICE_ROUTE_LIMITS.hitMarginM,
): boolean {
  if (
    !Number.isFinite(fx) ||
    !Number.isFinite(fy) ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(radiusM) ||
    radiusM < 0
  )
    return false;
  return Math.hypot(fx - x, fy - y) <= radiusM + marginM;
}

/** Normalize a node reference to match placement IDs (`mount:<id>` or feedthrough/junction IDs). */
export function normalizeServiceNodeId(
  nodeId: string,
  knownPlacementIds: ReadonlySet<string>,
): string {
  if (knownPlacementIds.has(nodeId)) return nodeId;
  const prefixed = `mount:${nodeId}`;
  if (knownPlacementIds.has(prefixed)) return prefixed;
  return nodeId;
}

export interface ChannelSupplyAllocation {
  /** Fraction `[0, 1]` delivered to each demanded node ID. */
  deliveredFraction: Record<string, number>;
  /** Exact delivered quantity per demanded node ID. */
  deliveredQuantity: Record<string, number>;
  /** Connected components (node ID sets) over active (non-severed) routes. */
  islands: string[][];
}

const CHANNEL_MEDIA: Record<ConstructionServiceChannel, [string, string]> = {
  power: ["electric-dc", "pwr-std"],
  data: ["optical", "dat-std"],
  coolant: ["glycol-water", "cool-std"],
  fuel: ["fuel", "fuel-std"],
  ventilation: ["air", "atm-std"],
};

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Run `allocateConstructionServices` over persisted ship service routes & feedthroughs
 * for a specific channel.
 *
 * - Every persisted route for `channel`'s `networkKind` is represented as a directed conduit edge
 *   (plus a reverse edge so bidirectional buses/junctions work unless severed); severed routes
 *   are explicitly passed in `availability.disabledRouteIds` so flow through them is strictly 0.
 * - Multi-deck feedthroughs connect `feedthrough:<id>` (and deck-scoped aliases
 *   `feedthrough:<id>@<fromDeckId>` <-> `feedthrough:<id>@<toDeckId>`); severed feedthroughs
 *   are passed in `availability.disabledNodeIds` so cross-deck flow is cut.
 * - Priority is `0..255` where HIGHER priority is allocated first (matching `allocateConstructionServices`).
 */
export function allocateShipChannelViaRoutes(params: {
  channel: ConstructionServiceChannel;
  nodeIds: readonly string[];
  routes: readonly PersistedServiceRouteInput[];
  feedthroughs?: readonly PersistedServiceFeedthroughInput[];
  supplies: readonly ServiceSupply[];
  demands: readonly ServiceDemand[];
  seconds: number;
  conduitRatePerSecond?: number;
}): ChannelSupplyAllocation {
  const networkKind = channelToServiceNetworkKind(params.channel);
  const matchingRoutes = networkKind
    ? params.routes.filter((r) => r.networkKind === networkKind)
    : [];
  const matchingFeedthroughs = networkKind
    ? (params.feedthroughs ?? []).filter((f) => f.networkKind === networkKind)
    : [];
  const knownNodes = new Set(params.nodeIds);
  const allNodeIds = new Set(params.nodeIds);

  const rate =
    params.conduitRatePerSecond ??
    SHIP_SERVICE_ROUTE_LIMITS.defaultConduitRatePerSecond;
  const [medium, connectorFamily] = CHANNEL_MEDIA[params.channel];

  // Collect extra junction/feedthrough nodes referenced by routes or feedthroughs.
  const disabledNodeIds: string[] = [];
  const feedthroughEdges: {
    id: string;
    from: string;
    to: string;
    severed: boolean;
  }[] = [];
  for (const ft of matchingFeedthroughs) {
    const canonical = `feedthrough:${ft.feedthroughId}`;
    const fromAlias = `${canonical}@${ft.fromDeckId}`;
    const toAlias = `${canonical}@${ft.toDeckId}`;
    allNodeIds.add(canonical);
    allNodeIds.add(fromAlias);
    allNodeIds.add(toAlias);
    if (ft.severed) disabledNodeIds.push(canonical);
    feedthroughEdges.push(
      {
        id: `ft:${ft.feedthroughId}:a2c`,
        from: fromAlias,
        to: canonical,
        severed: ft.severed,
      },
      {
        id: `ft:${ft.feedthroughId}:c2a`,
        from: canonical,
        to: fromAlias,
        severed: ft.severed,
      },
      {
        id: `ft:${ft.feedthroughId}:c2b`,
        from: canonical,
        to: toAlias,
        severed: ft.severed,
      },
      {
        id: `ft:${ft.feedthroughId}:b2c`,
        from: toAlias,
        to: canonical,
        severed: ft.severed,
      },
    );
  }

  const normalizedRoutes: {
    id: string;
    from: string;
    to: string;
    severed: boolean;
    capacity?: number;
  }[] = [];
  for (const r of [...matchingRoutes].sort((a, b) =>
    order(a.routeId, b.routeId),
  )) {
    const from = normalizeServiceNodeId(r.fromNodeId, knownNodes);
    const to = normalizeServiceNodeId(r.toNodeId, knownNodes);
    if (from === to) continue;
    allNodeIds.add(from);
    allNodeIds.add(to);
    normalizedRoutes.push({
      id: `route:${r.routeId}:fwd`,
      from,
      to,
      severed: r.severed,
      capacity: r.capacityPerSecond,
    });
    normalizedRoutes.push({
      id: `route:${r.routeId}:rev`,
      from: to,
      to: from,
      severed: r.severed,
      capacity: r.capacityPerSecond,
    });
  }

  // Build union-find over active (non-severed) edges for island reporting.
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let p = parent.get(a) ?? a;
    if (p !== a) {
      p = find(p);
      parent.set(a, p);
    }
    return p;
  };
  const join = (a: string, b: string) => {
    const x = find(a),
      y = find(b);
    if (x !== y) parent.set(x < y ? y : x, x < y ? x : y);
  };
  const disabledNodeSet = new Set(disabledNodeIds);
  for (const e of [...normalizedRoutes, ...feedthroughEdges]) {
    if (
      !e.severed &&
      !disabledNodeSet.has(e.from) &&
      !disabledNodeSet.has(e.to)
    )
      join(e.from, e.to);
  }

  const islandGroups = new Map<string, string[]>();
  for (const id of [...params.nodeIds].sort(order)) {
    const root = find(id);
    const list = islandGroups.get(root);
    if (list) list.push(id);
    else islandGroups.set(root, [id]);
  }
  const islands = [...islandGroups.values()].sort((a, b) =>
    order(a[0] ?? "", b[0] ?? ""),
  );

  // Build CompiledServiceNetwork and invoke allocateConstructionServices.
  const supplySet = new Set(params.supplies.map((s) => s.portId));
  const demandSet = new Set(params.demands.map((d) => d.portId));
  const sortedNodes = [...allNodeIds].sort(order);
  const serviceNodes: ServicePort[] = sortedNodes.map((id, idx) => ({
    id,
    kind: supplySet.has(id) || demandSet.has(id) ? "port" : "junction",
    definitionId: "ship-service-node",
    position: [idx, 0, 0],
    regionId: "hull",
    deckId: "deck-0",
    channel: params.channel,
    medium,
    connectorFamily,
    direction: "both",
    capacityPerSecond: rate,
  }));

  const serviceRoutes: ServiceRoute[] = [];
  const disabledRouteIds: string[] = [];
  const allEdges: typeof normalizedRoutes = [
    ...normalizedRoutes,
    ...feedthroughEdges,
  ].sort((a, b) => order(a.id, b.id));
  for (const edge of allEdges) {
    serviceRoutes.push({
      id: edge.id,
      fromPortId: edge.from,
      toPortId: edge.to,
      definitionId: "ship-service-conduit",
      channel: params.channel,
      medium,
      connectorFamily,
      capacityPerSecond: edge.capacity ?? rate,
      clearanceUnits: 1,
      path: [
        [0, 0, 0],
        [1, 0, 0],
      ],
      feedthroughIds: [],
      riserDefinitionId: null,
    });
    if (edge.severed) disabledRouteIds.push(edge.id);
  }

  const compiledNetwork: CompiledServiceNetwork = {
    valid: true,
    diagnostics: [],
    nodes: serviceNodes,
    routes: serviceRoutes,
  };

  // Deduplicate supplies/demands if a node is both (e.g., battery or self-powered generator):
  // `allocateConstructionServices` forbids a port from appearing in both supplies and demands.
  const validSupplies: ServiceSupply[] = [];
  const validDemands: ServiceDemand[] = [];
  const selfDelivered: Record<string, number> = {};
  const supplyByPort = new Map<string, number>();
  for (const s of params.supplies) {
    if (!allNodeIds.has(s.portId) || !(s.availableQuantity >= 0)) continue;
    supplyByPort.set(
      s.portId,
      (supplyByPort.get(s.portId) ?? 0) + s.availableQuantity,
    );
  }
  const demandByPort = new Map<string, { qty: number; priority: number }>();
  for (const d of params.demands) {
    if (!allNodeIds.has(d.portId) || !(d.requestedQuantity >= 0)) continue;
    const prev = demandByPort.get(d.portId);
    demandByPort.set(d.portId, {
      qty: (prev?.qty ?? 0) + d.requestedQuantity,
      priority: prev ? Math.max(prev.priority, d.priority) : d.priority,
    });
  }
  for (const [portId, avail] of supplyByPort) {
    const dem = demandByPort.get(portId);
    if (dem) {
      const selfUsed = Math.min(avail, dem.qty);
      selfDelivered[portId] = selfUsed;
      const remSupply = avail - selfUsed;
      const remDemand = dem.qty - selfUsed;
      if (remSupply > 0)
        validSupplies.push({ portId, availableQuantity: remSupply });
      if (remDemand > 0 && remSupply === 0)
        validDemands.push({
          portId,
          requestedQuantity: remDemand,
          priority: Math.max(0, Math.min(255, Math.round(dem.priority))),
        });
    } else {
      validSupplies.push({ portId, availableQuantity: avail });
    }
  }
  for (const [portId, dem] of demandByPort) {
    if (!supplyByPort.has(portId)) {
      validDemands.push({
        portId,
        requestedQuantity: dem.qty,
        priority: Math.max(0, Math.min(255, Math.round(dem.priority))),
      });
    }
  }

  const deliveredQuantity: Record<string, number> = { ...selfDelivered };
  if (validDemands.length > 0 && validSupplies.length > 0) {
    const allocated = allocateConstructionServices(
      compiledNetwork,
      validSupplies,
      validDemands,
      params.seconds,
      { disabledNodeIds, disabledRouteIds },
    );
    for (const c of allocated.consumers) {
      deliveredQuantity[c.portId] =
        (deliveredQuantity[c.portId] ?? 0) + c.deliveredQuantity;
    }
  }

  const deliveredFraction: Record<string, number> = {};
  for (const [portId, dem] of demandByPort) {
    const got = deliveredQuantity[portId] ?? 0;
    if (dem.qty <= 0) {
      // Zero-demand port: considered powered only if in an island with at least one supply.
      const root = find(portId);
      const hasSupplyInIsland = [...supplyByPort.entries()].some(
        ([sid, qty]) => qty > 0 && find(sid) === root,
      );
      deliveredFraction[portId] = hasSupplyInIsland ? 1 : 0;
    } else {
      deliveredFraction[portId] = Math.min(1, Math.max(0, got / dem.qty));
    }
  }

  return { deliveredFraction, deliveredQuantity, islands };
}

// ---------------------------------------------------------------- prefab endpoints, bounds & graph validation (issue #279)

export interface ServiceDeckRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface ServiceDeckBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Optional ship-local hull/wing volume rectangles (with exterior mount margin) refining the envelope. */
  regions?: readonly ServiceDeckRect[];
}

export interface ServiceMountSlotInput {
  mountId: string;
  deckId: string;
  frameKind?: string;
  socketedItemId: string;
  componentDefinitionId: string;
}

export interface PrefabServiceEndpoint {
  nodeId: string;
  mountId: string;
  deckId: string;
  x: number;
  y: number;
  channels: readonly ShipComponentChannel[];
  networkKinds: readonly ServiceRouteNetworkKind[];
  isProducerByKind: Partial<Record<ServiceRouteNetworkKind, boolean>>;
  isConsumerByKind: Partial<Record<ServiceRouteNetworkKind, boolean>>;
}

export interface DerivedPrefabServiceEndpoints {
  deckIds: string[];
  deckBoundsByDeck: Record<string, ServiceDeckBounds>;
  endpoints: PrefabServiceEndpoint[];
}

export interface DeriveDefaultPrefabServiceGraphOptions {
  mountSlots?: readonly ServiceMountSlotInput[];
  /** Optional mapping from canonical prefab deck ID (e.g. "deck-0") to instance deck ID (e.g. "deck-a-0"). */
  deckIdBySourceDeckId?: Readonly<Record<string, string>>;
  /** Exterior mount margin around hull/wing volume rects in metres (default 1.0 m). */
  boundsMarginM?: number;
}

export interface DerivedShipServiceGraph {
  routes: PersistedServiceRouteInput[];
  feedthroughs: PersistedServiceFeedthroughInput[];
}

export interface ServiceRouteDraftInput {
  routeId: string;
  deckId: string;
  networkKind: string;
  fromNodeId: string;
  toNodeId: string;
  waypoints: unknown;
}

export interface ServiceFeedthroughDraftInput {
  feedthroughId: string;
  fromDeckId: string;
  toDeckId: string;
  x: number;
  y: number;
  networkKind: string;
}

export interface ValidateShipServiceGraphInput {
  routes: readonly ServiceRouteDraftInput[];
  feedthroughs: readonly ServiceFeedthroughDraftInput[];
  deckIds?: readonly string[];
  deckBoundsByDeck?: Readonly<Record<string, ServiceDeckBounds>>;
  /** Optional mapping from instance/alias deck ID to canonical deck ID for deck-equality checks. */
  deckAliases?: Readonly<Record<string, string>>;
  endpoints?: readonly PrefabServiceEndpoint[];
  allowUnboundEndpoints?: boolean;
}

export interface ValidatedShipServiceRoute {
  routeId: string;
  deckId: string;
  networkKind: ServiceRouteNetworkKind;
  fromNodeId: string;
  toNodeId: string;
  waypoints: RouteWaypoint2D[];
}

export interface ValidatedShipServiceFeedthrough {
  feedthroughId: string;
  fromDeckId: string;
  toDeckId: string;
  x: number;
  y: number;
  networkKind: ServiceRouteNetworkKind;
}

export interface ValidatedShipServiceGraph {
  routes: ValidatedShipServiceRoute[];
  feedthroughs: ValidatedShipServiceFeedthrough[];
}

const serviceComponentCatalogCache = new Map<string, ShipComponentCatalog>();

function resolveShipComponentCatalog(revision: string): ShipComponentCatalog {
  const composed = composedShipComponentCatalog(revision);
  if (composed) return composed;
  let catalog = serviceComponentCatalogCache.get(revision);
  if (!catalog) {
    const n = SHIP_COMPONENT_CATALOG_REVISIONS.find(
      (r) => revision === `${SHIP_COMPONENT_CATALOG_ID}@${r}`,
    );
    if (n === undefined)
      throw Error(`Unsupported ship component catalog ${revision}`);
    catalog = buildShipComponentCatalog(n as ShipComponentCatalogRevision);
    serviceComponentCatalogCache.set(revision, catalog);
  }
  return catalog;
}

function clampCoordM(v: number): number {
  return round4(
    Math.max(
      -SHIP_SERVICE_ROUTE_LIMITS.maxCoordM,
      Math.min(SHIP_SERVICE_ROUTE_LIMITS.maxCoordM, v),
    ),
  );
}

const BOUNDS_EPS = 1e-4;

/** True when ship-local point `(x, y)` lies inside `bounds` (envelope + optional volume regions). */
export function isPointWithinDeckBounds(
  x: number,
  y: number,
  bounds: ServiceDeckBounds,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (
    x < bounds.minX - BOUNDS_EPS ||
    x > bounds.maxX + BOUNDS_EPS ||
    y < bounds.minY - BOUNDS_EPS ||
    y > bounds.maxY + BOUNDS_EPS
  )
    return false;
  const regions = bounds.regions;
  if (!regions || regions.length === 0) return true;
  return regions.some(
    (r) =>
      x >= r.minX - BOUNDS_EPS &&
      x <= r.maxX + BOUNDS_EPS &&
      y >= r.minY - BOUNDS_EPS &&
      y <= r.maxY + BOUNDS_EPS,
  );
}

/** True when axis-aligned segment `[(ax, ay), (bx, by)]` stays continuously inside `bounds`. */
export function isSegmentWithinDeckBounds(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  bounds: ServiceDeckBounds,
): boolean {
  if (
    !isPointWithinDeckBounds(ax, ay, bounds) ||
    !isPointWithinDeckBounds(bx, by, bounds)
  )
    return false;
  const regions = bounds.regions;
  if (!regions || regions.length === 0) return true;

  const horizontal =
    Math.abs(by - ay) <= SHIP_SERVICE_ROUTE_LIMITS.orthoEpsilonM;
  const vertical = Math.abs(bx - ax) <= SHIP_SERVICE_ROUTE_LIMITS.orthoEpsilonM;
  if (!horizontal && !vertical) {
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    return isPointWithinDeckBounds(mx, my, bounds);
  }

  const intervals: [number, number][] = [];
  let lo: number;
  let hi: number;
  if (horizontal) {
    const y = (ay + by) / 2;
    lo = Math.min(ax, bx);
    hi = Math.max(ax, bx);
    for (const r of regions) {
      if (y >= r.minY - BOUNDS_EPS && y <= r.maxY + BOUNDS_EPS) {
        intervals.push([r.minX - BOUNDS_EPS, r.maxX + BOUNDS_EPS]);
      }
    }
  } else {
    const x = (ax + bx) / 2;
    lo = Math.min(ay, by);
    hi = Math.max(ay, by);
    for (const r of regions) {
      if (x >= r.minX - BOUNDS_EPS && x <= r.maxX + BOUNDS_EPS) {
        intervals.push([r.minY - BOUNDS_EPS, r.maxY + BOUNDS_EPS]);
      }
    }
  }
  if (intervals.length === 0) return false;
  intervals.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  let coveredEnd = -Infinity;
  for (const [start, end] of intervals) {
    if (end < lo) continue;
    if (coveredEnd === -Infinity) {
      if (start > lo) return false;
      coveredEnd = end;
    } else if (start <= coveredEnd + BOUNDS_EPS) {
      if (end > coveredEnd) coveredEnd = end;
    } else {
      return false;
    }
    if (coveredEnd >= hi) return true;
  }
  return coveredEnd >= hi;
}

/** True when every waypoint and segment of `waypoints` lies inside `bounds`. */
export function isRouteWithinDeckBounds(
  waypoints: readonly RouteWaypoint2D[],
  bounds: ServiceDeckBounds,
): boolean {
  if (waypoints.length === 0) return false;
  for (const [x, y] of waypoints) {
    if (!isPointWithinDeckBounds(x, y, bounds)) return false;
  }
  for (let i = 1; i < waypoints.length; i++) {
    const [ax, ay] = waypoints[i - 1];
    const [bx, by] = waypoints[i];
    if (!isSegmentWithinDeckBounds(ax, ay, bx, by, bounds)) return false;
  }
  return true;
}

/** Assert every waypoint and segment of a route lies within the ship-local bounds for `deckId`. */
export function assertRouteWithinDeckBounds(
  waypoints: readonly RouteWaypoint2D[],
  bounds: ServiceDeckBounds,
  deckId: string,
): void {
  for (let i = 0; i < waypoints.length; i++) {
    const [x, y] = waypoints[i];
    if (!isPointWithinDeckBounds(x, y, bounds))
      throw Error(
        `Waypoint ${i} (${x}, ${y}) is outside ship bounds for deck '${deckId}'`,
      );
  }
  for (let i = 1; i < waypoints.length; i++) {
    const [ax, ay] = waypoints[i - 1];
    const [bx, by] = waypoints[i];
    if (!isSegmentWithinDeckBounds(ax, ay, bx, by, bounds))
      throw Error(
        `Route segment ${i - 1} leaves ship bounds for deck '${deckId}'`,
      );
  }
}

/** Assert a feedthrough coordinate `[x, y]` lies within ship-local bounds for `deckId`. */
export function assertFeedthroughWithinDeckBounds(
  x: number,
  y: number,
  bounds: ServiceDeckBounds,
  deckId: string,
): void {
  if (!isPointWithinDeckBounds(x, y, bounds))
    throw Error(
      `Feedthrough (${x}, ${y}) is outside ship bounds for deck '${deckId}'`,
    );
}

/**
 * Derive ship-local 2D deck bounds (envelope + hull/wing volume rects with exterior mount margin)
 * for every declared deck in `doc`.
 */
export function derivePrefabServiceDeckBounds(
  doc: ShipPrefabDocumentV1,
  marginM: number = SHIP_SERVICE_ROUTE_LIMITS.defaultBoundsMarginM,
): { deckIds: string[]; deckBoundsByDeck: Record<string, ServiceDeckBounds> } {
  const safeMargin = Math.max(0, Number.isFinite(marginM) ? marginM : 1.0);
  const toShip = prefabToShipMetres(doc);
  const geoms = doc.volumes.map(volumeGeometry);
  const sortedDecks = [...doc.decks].sort((a, b) => a.index - b.index);
  const deckIds =
    sortedDecks.length > 0
      ? sortedDecks.map((d) =>
          d.index === 0 ? PREFAB_DECK_ID : `deck-${d.index}`,
        )
      : [PREFAB_DECK_ID];

  const rectFromGeom = (
    g: ReturnType<typeof volumeGeometry>,
  ): ServiceDeckRect => {
    const [p0x, p0y, p1x, p1y] = g.bounds;
    const [sx0, sy0] = toShip([p0x, p0y]);
    const [sx1, sy1] = toShip([p1x, p1y]);
    return {
      minX: clampCoordM(Math.min(sx0, sx1) - safeMargin),
      maxX: clampCoordM(Math.max(sx0, sx1) + safeMargin),
      minY: clampCoordM(Math.min(sy0, sy1) - safeMargin),
      maxY: clampCoordM(Math.max(sy0, sy1) + safeMargin),
    };
  };

  const boundsFromRects = (rects: ServiceDeckRect[]): ServiceDeckBounds => {
    if (rects.length === 0) {
      return {
        minX: -safeMargin,
        maxX: safeMargin,
        minY: -safeMargin,
        maxY: safeMargin,
      };
    }
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const r of rects) {
      if (r.minX < minX) minX = r.minX;
      if (r.maxX > maxX) maxX = r.maxX;
      if (r.minY < minY) minY = r.minY;
      if (r.maxY > maxY) maxY = r.maxY;
    }
    return { minX, maxX, minY, maxY, regions: rects };
  };

  const allRects = geoms
    .filter((g) => g.volume.tiles.length > 0)
    .map(rectFromGeom);
  const fallbackBounds = boundsFromRects(allRects);
  const deckBoundsByDeck: Record<string, ServiceDeckBounds> = {};
  for (const d of sortedDecks.length > 0
    ? sortedDecks
    : [{ index: 0, name: "Main deck" }]) {
    const deckId = d.index === 0 ? PREFAB_DECK_ID : `deck-${d.index}`;
    const deckRects = geoms
      .filter((g) => g.volume.deck === d.index && g.volume.tiles.length > 0)
      .map(rectFromGeom);
    deckBoundsByDeck[deckId] =
      deckRects.length > 0 ? boundsFromRects(deckRects) : fallbackBounds;
  }

  return { deckIds, deckBoundsByDeck };
}

function buildEndpointFromDef(
  mountId: string,
  deckId: string,
  x: number,
  y: number,
  def: ShipComponentDefinition,
): PrefabServiceEndpoint {
  const channelSet = new Set<ShipComponentChannel>();
  const kindSet = new Set<ServiceRouteNetworkKind>();
  const isProducerByKind: Partial<Record<ServiceRouteNetworkKind, boolean>> =
    {};
  const isConsumerByKind: Partial<Record<ServiceRouteNetworkKind, boolean>> =
    {};

  for (const port of def.ports) {
    channelSet.add(port.channel);
    const kind = channelToServiceNetworkKind(port.channel);
    if (!kind) continue;
    kindSet.add(kind);
    if (port.direction === "out" || port.direction === "both") {
      isProducerByKind[kind] = true;
    }
    if (port.direction === "in" || port.direction === "both") {
      isConsumerByKind[kind] = true;
    }
  }
  if (
    def.power.generationKw > 0 ||
    (def.kind === "battery" && def.power.maxDischargeKw > 0)
  ) {
    if (kindSet.has("power")) isProducerByKind.power = true;
  }

  const channels = [...channelSet].sort(order);
  const networkKinds = SERVICE_ROUTE_NETWORK_KINDS.filter((k) =>
    kindSet.has(k),
  );
  return {
    nodeId: `mount:${mountId}`,
    mountId,
    deckId,
    x: round4(x),
    y: round4(y),
    channels,
    networkKinds,
    isProducerByKind,
    isConsumerByKind,
  };
}

/**
 * Derive authoritative ship-local deck bounds and service endpoints from a prefab document,
 * pinned component catalog revision, and optional persisted mount-slot overrides.
 */
export function derivePrefabServiceEndpoints(
  doc: ShipPrefabDocumentV1,
  catalogRevision: string,
  mountSlots?: readonly ServiceMountSlotInput[],
  marginM: number = SHIP_SERVICE_ROUTE_LIMITS.defaultBoundsMarginM,
): DerivedPrefabServiceEndpoints {
  const catalog = resolveShipComponentCatalog(catalogRevision);
  const specs = prefabComponentCatalogFor(catalogRevision);
  const defs = new Map(catalog.components.map((c) => [c.id, c]));
  const toShip = prefabToShipMetres(doc);
  const geoms = doc.volumes.map(volumeGeometry);
  const { deckIds, deckBoundsByDeck } = derivePrefabServiceDeckBounds(
    doc,
    marginM,
  );

  const volumeDeckById = new Map(doc.volumes.map((v) => [v.id, v.deck]));
  const roomDeckById = new Map(doc.rooms.map((r) => [r.id, r.deck]));

  const entries = new Map<
    string,
    {
      mountId: string;
      deckId: string;
      x: number;
      y: number;
      def: ShipComponentDefinition;
    }
  >();

  for (const m of doc.mounts) {
    const def = defs.get(m.component);
    if (!def) continue;
    const mp = placeMount(m, specs.get(m.component), geoms, doc);
    const [x, y] = toShip(mp.anchor);
    const deckIndex =
      (mp.host !== null ? volumeDeckById.get(mp.host) : undefined) ??
      (mp.host !== null ? roomDeckById.get(mp.host) : undefined) ??
      0;
    const deckId = deckIndex === 0 ? PREFAB_DECK_ID : `deck-${deckIndex}`;
    entries.set(m.id, { mountId: m.id, deckId, x, y, def });
  }

  if (mountSlots && mountSlots.length > 0) {
    for (const slot of [...mountSlots].sort((a, b) =>
      order(a.mountId, b.mountId),
    )) {
      if (!slot.socketedItemId || !slot.componentDefinitionId) {
        entries.delete(slot.mountId);
        continue;
      }
      const def = defs.get(slot.componentDefinitionId);
      if (!def) continue;
      const existing = entries.get(slot.mountId);
      if (existing) {
        entries.set(slot.mountId, {
          ...existing,
          deckId: slot.deckId || existing.deckId,
          def,
        });
      } else {
        entries.set(slot.mountId, {
          mountId: slot.mountId,
          deckId: slot.deckId || PREFAB_DECK_ID,
          x: 0,
          y: 0,
          def,
        });
      }
    }
  }

  // Ensure every endpoint position lies within its deck bounds (covers any custom mount slot).
  for (const entry of entries.values()) {
    const b = deckBoundsByDeck[entry.deckId];
    if (b && !isPointWithinDeckBounds(entry.x, entry.y, b)) {
      const patch: ServiceDeckRect = {
        minX: clampCoordM(entry.x - 0.5),
        maxX: clampCoordM(entry.x + 0.5),
        minY: clampCoordM(entry.y - 0.5),
        maxY: clampCoordM(entry.y + 0.5),
      };
      const regions = [...(b.regions ?? []), patch];
      deckBoundsByDeck[entry.deckId] = {
        minX: Math.min(b.minX, patch.minX),
        maxX: Math.max(b.maxX, patch.maxX),
        minY: Math.min(b.minY, patch.minY),
        maxY: Math.max(b.maxY, patch.maxY),
        regions,
      };
    }
  }

  const endpoints = [...entries.values()]
    .map((e) => buildEndpointFromDef(e.mountId, e.deckId, e.x, e.y, e.def))
    .sort((a, b) => order(a.nodeId, b.nodeId));

  return { deckIds, deckBoundsByDeck, endpoints };
}

function dedupeCloseWaypoints(
  points: readonly RouteWaypoint2D[],
): RouteWaypoint2D[] {
  const out: RouteWaypoint2D[] = [];
  for (const [rawX, rawY] of points) {
    const p: RouteWaypoint2D = [round4(rawX), round4(rawY)];
    const prev = out[out.length - 1];
    if (
      prev &&
      Math.hypot(p[0] - prev[0], p[1] - prev[1]) <
        SHIP_SERVICE_ROUTE_LIMITS.minSegmentLengthM
    ) {
      continue;
    }
    out.push(p);
  }
  return out;
}

function buildOrthogonalWaypoints(
  from: RouteWaypoint2D,
  to: RouteWaypoint2D,
  bounds: ServiceDeckBounds,
): RouteWaypoint2D[] {
  const ax = round4(from[0]);
  const ay = round4(from[1]);
  const bx = round4(to[0]);
  const by = round4(to[1]);
  const dx = Math.abs(bx - ax);
  const dy = Math.abs(by - ay);

  // Coincident endpoints: emit a short valid orthogonal tap strictly within deck bounds.
  if (
    dx < SHIP_SERVICE_ROUTE_LIMITS.minSegmentLengthM &&
    dy < SHIP_SERVICE_ROUTE_LIMITS.minSegmentLengthM
  ) {
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    const dirX = ax <= cx ? 1 : -1;
    const dirY = ay <= cy ? 1 : -1;
    const stubs: RouteWaypoint2D[][] = [
      [
        [ax, ay],
        [round4(ax + dirX * 0.25), ay],
      ],
      [
        [ax, ay],
        [round4(ax - dirX * 0.25), ay],
      ],
      [
        [ax, ay],
        [ax, round4(ay + dirY * 0.25)],
      ],
      [
        [ax, ay],
        [ax, round4(ay - dirY * 0.25)],
      ],
    ];
    for (const stub of stubs) {
      if (isRouteWithinDeckBounds(stub, bounds)) return stub;
    }
    return stubs[0];
  }

  const candidates: RouteWaypoint2D[][] = [];
  if (
    dx <= SHIP_SERVICE_ROUTE_LIMITS.orthoEpsilonM ||
    dy <= SHIP_SERVICE_ROUTE_LIMITS.orthoEpsilonM
  ) {
    candidates.push([
      [ax, ay],
      [bx, by],
    ]);
  } else {
    // Vertical-first keeps wing/pod taps hugging the main hull spine before branching out.
    candidates.push([
      [ax, ay],
      [ax, by],
      [bx, by],
    ]);
    candidates.push([
      [ax, ay],
      [bx, ay],
      [bx, by],
    ]);
    const midX = round4((bounds.minX + bounds.maxX) / 2);
    const midY = round4((bounds.minY + bounds.maxY) / 2);
    candidates.push(
      dedupeCloseWaypoints([
        [ax, ay],
        [midX, ay],
        [midX, by],
        [bx, by],
      ]),
    );
    candidates.push(
      dedupeCloseWaypoints([
        [ax, ay],
        [ax, midY],
        [bx, midY],
        [bx, by],
      ]),
    );
  }

  for (const cand of candidates) {
    if (cand.length < 2) continue;
    try {
      const valid = validateRouteWaypoints(cand);
      if (isRouteWithinDeckBounds(valid, bounds)) return valid;
    } catch {
      continue;
    }
  }
  return validateRouteWaypoints(candidates[0]);
}

/** Straight pieces along the deck through all the points: the longer leg first. */
export function linePath(points: readonly RouteWaypoint2D[]) {
  const path: RouteWaypoint2D[] = [];
  const add = (p: RouteWaypoint2D) => {
    const last = path.at(-1);
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.001) return;
    // A corner on the way of a straight piece is none.
    const before = path.at(-2);
    if (
      last &&
      before &&
      ((before[0] === last[0] && last[0] === p[0]) ||
        (before[1] === last[1] && last[1] === p[1]))
    )
      path.pop();
    path.push(p);
  };
  for (const p of points) {
    const last = path.at(-1);
    if (last && last[0] !== p[0] && last[1] !== p[1])
      add(
        Math.abs(p[0] - last[0]) >= Math.abs(p[1] - last[1])
          ? [p[0], last[1]]
          : [last[0], p[1]],
      );
    add(p);
  }
  return path;
}

/**
 * The lines that a designer laid (`serviceLines`) instead of the standard ones. A line follows its
 * machines; one whose machine is gone is left out. Whatever then has no way to a source of its kind gets
 * its standard line, so that a machine that somebody adds later works too.
 */
function designedRoutes(
  doc: ShipPrefabDocumentV1,
  standard: readonly PersistedServiceRouteInput[],
  feedthroughs: readonly PersistedServiceFeedthroughInput[],
  { endpoints, deckBoundsByDeck }: DerivedPrefabServiceEndpoints,
  mapDeckId: (id: string) => string,
): PersistedServiceRouteInput[] {
  const nodes = new Map<
    string,
    {
      at: RouteWaypoint2D;
      deck: string;
      kinds: readonly ServiceRouteNetworkKind[];
      source?: Readonly<Partial<Record<ServiceRouteNetworkKind, boolean>>>;
    }
  >();
  for (const e of endpoints)
    nodes.set(e.nodeId, {
      at: [e.x, e.y],
      ...{ deck: e.deckId, kinds: e.networkKinds, source: e.isProducerByKind },
    });
  // Lines name a deck as the design does, the stored ends of a pipe as the ship does.
  const live = new Map<string, string>();
  for (const f of feedthroughs)
    for (const deck of Object.keys(deckBoundsByDeck)) {
      const id = `feedthrough:${f.feedthroughId}@${mapDeckId(deck)}`;
      if (![f.fromDeckId, f.toDeckId].includes(mapDeckId(deck))) continue;
      nodes.set(id, { at: [f.x, f.y], deck, kinds: [f.networkKind] });
      live.set(`feedthrough:${f.feedthroughId}@${deck}`, id);
    }
  const toShip = prefabToShipMetres(doc),
    out: PersistedServiceRouteInput[] = [];
  for (const line of doc.serviceLines ?? []) {
    const from = live.get(line.from) ?? line.from,
      to = live.get(line.to) ?? line.to,
      a = nodes.get(from),
      b = nodes.get(to),
      bounds = a && deckBoundsByDeck[a.deck];
    if (!a || !b || a.deck !== b.deck || !bounds) continue;
    if (!a.kinds.includes(line.kind) || !b.kinds.includes(line.kind)) continue;
    // A design is on a grid of its own; the ends stand under their machines.
    const corners = line.corners.map(toShip);
    for (const [corner, end] of [
      [corners[0], a.at],
      [corners.at(-1), b.at],
    ] as const)
      for (const i of [0, 1] as const)
        if (corner && Math.abs(corner[i] - end[i]) < 0.03) corner[i] = end[i];
    let waypoints: RouteWaypoint2D[] | undefined;
    try {
      waypoints = validateRouteWaypoints(linePath([a.at, ...corners, b.at]));
    } catch {
      // The machines moved: the corners do not fit any more.
    }
    if (!waypoints || !isRouteWithinDeckBounds(waypoints, bounds))
      waypoints = buildOrthogonalWaypoints(a.at, b.at, bounds);
    out.push({
      ...{ routeId: line.id, deckId: mapDeckId(a.deck) },
      ...{ networkKind: line.kind, fromNodeId: from, toNodeId: to },
      ...{ waypoints, severed: false },
    });
  }
  for (const kind of SERVICE_ROUTE_NETWORK_KINDS) {
    const joined = new Map<string, string>(),
      rootOf = (id: string): string => {
        const up = joined.get(id);
        return up === undefined ? id : rootOf(up);
      },
      join = (a: string, b: string) => {
        const [p, q] = [rootOf(a), rootOf(b)];
        if (p !== q) joined.set(p, q);
      },
      drawn = new Set<string>();
    for (const f of feedthroughs)
      if (f.networkKind === kind)
        join(
          `feedthrough:${f.feedthroughId}@${f.fromDeckId}`,
          `feedthrough:${f.feedthroughId}@${f.toDeckId}`,
        );
    for (const r of out)
      if (r.networkKind === kind) {
        join(r.fromNodeId, r.toNodeId);
        drawn.add(r.fromNodeId).add(r.toNodeId);
      }
    const fed = (id: string) => {
      const mine = rootOf(id);
      return [...nodes].some(
        ([other, { source }]) => source?.[kind] && rootOf(other) === mine,
      );
    };
    const missing = standard.filter(
      ({ networkKind, fromNodeId, toNodeId }) =>
        networkKind === kind &&
        rootOf(fromNodeId) !== rootOf(toNodeId) &&
        !(drawn.has(toNodeId) && fed(toNodeId)),
    );
    for (const route of missing) {
      if (rootOf(route.fromNodeId) === rootOf(route.toNodeId)) continue;
      join(route.fromNodeId, route.toNodeId);
      const taken = out.some(({ routeId }) => routeId === route.routeId);
      out.push(taken ? { ...route, routeId: `more-${route.routeId}` } : route);
    }
  }
  return out;
}

function selectPrimaryRootEndpoint(
  kind: ServiceRouteNetworkKind,
  endpoints: readonly PrefabServiceEndpoint[],
  defsByMountId: ReadonlyMap<string, ShipComponentDefinition>,
): PrefabServiceEndpoint {
  const preferredIdByKind: Record<ServiceRouteNetworkKind, readonly string[]> =
    {
      power: ["mount:reactor", "mount:reactor-1", "mount:battery"],
      data: ["mount:core", "mount:computer-core"],
      fluid: ["mount:fuel", "mount:coolant", "mount:reactor"],
      life_support: ["mount:life", "mount:life-support"],
    };
  for (const prefId of preferredIdByKind[kind]) {
    const match = endpoints.find((ep) => ep.nodeId === prefId);
    if (match) return match;
  }
  if (kind === "power") {
    const generators = endpoints.filter(
      (ep) => (defsByMountId.get(ep.mountId)?.power.generationKw ?? 0) > 0,
    );
    if (generators.length > 0) return generators[0];
  }
  const producers = endpoints.filter((ep) => ep.isProducerByKind[kind]);
  if (producers.length > 0) return producers[0];
  return endpoints[0];
}

/**
 * Deterministically derive a complete, valid, orthogonal, in-bounds baseline service routing
 * graph for a prefab ship across all supported network kinds (`power`, `data`, `fluid`, `life_support`).
 */
export function deriveDefaultPrefabServiceGraph(
  doc: ShipPrefabDocumentV1,
  catalogRevision: string,
  options?: DeriveDefaultPrefabServiceGraphOptions,
): DerivedShipServiceGraph {
  const catalog = resolveShipComponentCatalog(catalogRevision);
  const defs = new Map(catalog.components.map((c) => [c.id, c]));
  const derived = derivePrefabServiceEndpoints(
    doc,
    catalogRevision,
    options?.mountSlots,
    options?.boundsMarginM,
  );
  const defsByMountId = new Map<string, ShipComponentDefinition>();
  for (const m of doc.mounts) {
    const d = defs.get(m.component);
    if (d) defsByMountId.set(m.id, d);
  }
  for (const slot of options?.mountSlots ?? []) {
    if (!slot.socketedItemId || !slot.componentDefinitionId) {
      defsByMountId.delete(slot.mountId);
      continue;
    }
    const d = defs.get(slot.componentDefinitionId);
    if (d) defsByMountId.set(slot.mountId, d);
  }

  const mapDeckId = (sourceDeckId: string) =>
    options?.deckIdBySourceDeckId?.[sourceDeckId] ?? sourceDeckId;

  const routes: PersistedServiceRouteInput[] = [];
  const feedthroughs: PersistedServiceFeedthroughInput[] = [];

  for (const kind of SERVICE_ROUTE_NETWORK_KINDS) {
    const members = derived.endpoints.filter((ep) =>
      ep.networkKinds.includes(kind),
    );
    if (members.length < 2) continue;

    const root = selectPrimaryRootEndpoint(kind, members, defsByMountId);
    const rootSourceDeck = root.deckId;
    const rootDeckId = mapDeckId(rootSourceDeck);
    const rootBounds = derived.deckBoundsByDeck[rootSourceDeck];

    const byDeck = new Map<string, PrefabServiceEndpoint[]>();
    for (const ep of members) {
      const list = byDeck.get(ep.deckId);
      if (list) list.push(ep);
      else byDeck.set(ep.deckId, [ep]);
    }

    // Same-deck connections from root to all other endpoints on root's deck.
    for (const ep of (byDeck.get(rootSourceDeck) ?? []).sort((a, b) =>
      order(a.mountId, b.mountId),
    )) {
      if (ep.nodeId === root.nodeId) continue;
      const waypoints = buildOrthogonalWaypoints(
        [root.x, root.y],
        [ep.x, ep.y],
        rootBounds,
      );
      routes.push({
        routeId: `auto-${kind}-${ep.mountId}`,
        deckId: rootDeckId,
        networkKind: kind,
        fromNodeId: root.nodeId,
        toNodeId: ep.nodeId,
        waypoints,
        severed: false,
      });
    }

    // Multi-deck risers for any endpoints on secondary decks.
    const otherDecks = [...byDeck.keys()]
      .filter((d) => d !== rootSourceDeck)
      .sort(order);
    for (const otherSourceDeck of otherDecks) {
      const otherDeckId = mapDeckId(otherSourceDeck);
      const otherBounds =
        derived.deckBoundsByDeck[otherSourceDeck] ?? rootBounds;
      const ftId = `auto-ft-${kind}-${otherSourceDeck}`;
      const fx = round4(
        Math.max(
          Math.max(rootBounds.minX, otherBounds.minX),
          Math.min(Math.min(rootBounds.maxX, otherBounds.maxX), root.x),
        ),
      );
      const fy = round4(
        Math.max(
          Math.max(rootBounds.minY, otherBounds.minY),
          Math.min(Math.min(rootBounds.maxY, otherBounds.maxY), root.y),
        ),
      );
      feedthroughs.push({
        feedthroughId: ftId,
        fromDeckId: rootDeckId,
        toDeckId: otherDeckId,
        x: fx,
        y: fy,
        networkKind: kind,
        severed: false,
      });
      routes.push({
        routeId: `auto-${kind}-riser-${otherSourceDeck}`,
        deckId: rootDeckId,
        networkKind: kind,
        fromNodeId: root.nodeId,
        toNodeId: `feedthrough:${ftId}@${rootDeckId}`,
        waypoints: buildOrthogonalWaypoints(
          [root.x, root.y],
          [fx, fy],
          rootBounds,
        ),
        severed: false,
      });
      for (const ep of (byDeck.get(otherSourceDeck) ?? []).sort((a, b) =>
        order(a.mountId, b.mountId),
      )) {
        routes.push({
          routeId: `auto-${kind}-${ep.mountId}`,
          deckId: otherDeckId,
          networkKind: kind,
          fromNodeId: `feedthrough:${ftId}@${otherDeckId}`,
          toNodeId: ep.nodeId,
          waypoints: buildOrthogonalWaypoints(
            [fx, fy],
            [ep.x, ep.y],
            otherBounds,
          ),
          severed: false,
        });
      }
    }
  }

  routes.sort((a, b) => order(a.routeId, b.routeId));
  feedthroughs.sort((a, b) => order(a.feedthroughId, b.feedthroughId));
  return {
    routes: doc.serviceLines
      ? designedRoutes(doc, routes, feedthroughs, derived, mapDeckId).sort(
          (a, b) => order(a.routeId, b.routeId),
        )
      : routes,
    feedthroughs,
  };
}

/**
 * Validate and canonicalize a single route endpoint (`fromNodeId` or `toNodeId`) against
 * known prefab mount endpoints, declared feedthroughs, and `junction:*` nodes.
 */
export function validateServiceRouteNodeEndpoint(params: {
  nodeId: string;
  deckId: string;
  networkKind: ServiceRouteNetworkKind;
  endpointsByNodeId: ReadonlyMap<string, PrefabServiceEndpoint>;
  feedthroughsById: ReadonlyMap<
    string,
    Pick<
      ValidatedShipServiceFeedthrough,
      "feedthroughId" | "fromDeckId" | "toDeckId" | "networkKind"
    >
  >;
  canonicalDeckId?: (deckId: string) => string;
}): string {
  const validId = assertValidServiceNodeId(params.nodeId);
  const canonDeck = params.canonicalDeckId ?? ((d: string) => d);
  const routeCanonDeck = canonDeck(params.deckId);

  if (validId.startsWith("junction:")) {
    if (!JUNCTION_NODE_RE.test(validId))
      throw Error(`Invalid junction node ID '${validId}'`);
    return validId;
  }

  if (validId.startsWith("feedthrough:")) {
    const rest = validId.slice("feedthrough:".length);
    const atIdx = rest.indexOf("@");
    const ftId = atIdx >= 0 ? rest.slice(0, atIdx) : rest;
    const atDeck = atIdx >= 0 ? rest.slice(atIdx + 1) : undefined;
    assertValidFeedthroughId(ftId);
    const ft = params.feedthroughsById.get(ftId);
    if (!ft) throw Error(`Unknown service feedthrough '${ftId}'`);
    if (ft.networkKind !== params.networkKind)
      throw Error(
        `Feedthrough '${ftId}' carries '${ft.networkKind}', not '${params.networkKind}'`,
      );
    const connectsDeck =
      canonDeck(ft.fromDeckId) === routeCanonDeck ||
      canonDeck(ft.toDeckId) === routeCanonDeck;
    if (!connectsDeck)
      throw Error(
        `Feedthrough '${ftId}' does not connect deck '${params.deckId}'`,
      );
    if (atDeck !== undefined) {
      assertValidServiceDeckId(atDeck);
      if (canonDeck(atDeck) !== routeCanonDeck)
        throw Error(
          `Feedthrough node '${validId}' deck does not match route deck '${params.deckId}'`,
        );
    }
    return validId;
  }

  const ep =
    params.endpointsByNodeId.get(validId) ??
    params.endpointsByNodeId.get(`mount:${validId}`);
  if (!ep) throw Error(`Unknown service endpoint '${validId}'`);
  if (!ep.networkKinds.includes(params.networkKind))
    throw Error(
      `Service endpoint '${ep.nodeId}' does not support '${params.networkKind}'`,
    );
  return ep.nodeId;
}

/**
 * Authoritatively validate and canonicalize a complete ship service graph (`routes` + `feedthroughs`)
 * against deck membership, ship-local deck bounds, endpoint/channel compatibility, and graph budgets.
 */
export function validateShipServiceGraph(
  input: ValidateShipServiceGraphInput,
): ValidatedShipServiceGraph {
  if (!Array.isArray(input.routes))
    throw Error("Service graph routes must be an array");
  if (!Array.isArray(input.feedthroughs))
    throw Error("Service graph feedthroughs must be an array");
  if (input.routes.length > SHIP_SERVICE_ROUTE_LIMITS.maxRoutesPerShip)
    throw Error(
      `Ship service route count exceeds ${SHIP_SERVICE_ROUTE_LIMITS.maxRoutesPerShip}`,
    );
  if (
    input.feedthroughs.length > SHIP_SERVICE_ROUTE_LIMITS.maxFeedthroughsPerShip
  )
    throw Error(
      `Ship service feedthrough count exceeds ${SHIP_SERVICE_ROUTE_LIMITS.maxFeedthroughsPerShip}`,
    );

  const allowedDecks = input.deckIds ? new Set(input.deckIds) : undefined;
  const canonicalDeckId = (deckId: string) =>
    input.deckAliases?.[deckId] ?? deckId;
  const resolveDeckBounds = (deckId: string): ServiceDeckBounds | undefined =>
    input.deckBoundsByDeck?.[deckId] ??
    input.deckBoundsByDeck?.[canonicalDeckId(deckId)];

  // 1. Validate feedthroughs first so routes can reference them.
  const seenFeedthroughIds = new Set<string>();
  const feedthroughs: ValidatedShipServiceFeedthrough[] = [];
  const feedthroughsById = new Map<string, ValidatedShipServiceFeedthrough>();

  for (let i = 0; i < input.feedthroughs.length; i++) {
    const raw = input.feedthroughs[i];
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw Error(`Feedthrough ${i} must be an object`);
    const feedthroughId = assertValidFeedthroughId(raw.feedthroughId);
    if (seenFeedthroughIds.has(feedthroughId))
      throw Error(`Duplicate service feedthrough ID '${feedthroughId}'`);
    seenFeedthroughIds.add(feedthroughId);

    const fromDeckId = assertValidServiceDeckId(raw.fromDeckId);
    const toDeckId = assertValidServiceDeckId(raw.toDeckId);
    if (canonicalDeckId(fromDeckId) === canonicalDeckId(toDeckId))
      throw Error("Feedthrough must connect two distinct decks");
    if (allowedDecks && !allowedDecks.has(fromDeckId))
      throw Error(`Deck '${fromDeckId}' does not exist on ship`);
    if (allowedDecks && !allowedDecks.has(toDeckId))
      throw Error(`Deck '${toDeckId}' does not exist on ship`);

    const networkKind = assertValidServiceNetworkKind(raw.networkKind);
    const [x, y] = assertValidFeedthroughCoords(raw.x, raw.y);

    const fromBounds = resolveDeckBounds(fromDeckId);
    if (fromBounds)
      assertFeedthroughWithinDeckBounds(x, y, fromBounds, fromDeckId);
    const toBounds = resolveDeckBounds(toDeckId);
    if (toBounds) assertFeedthroughWithinDeckBounds(x, y, toBounds, toDeckId);

    const validated: ValidatedShipServiceFeedthrough = {
      feedthroughId,
      fromDeckId,
      toDeckId,
      x,
      y,
      networkKind,
    };
    feedthroughs.push(validated);
    feedthroughsById.set(feedthroughId, validated);
  }

  // 2. Validate routes.
  const endpointsByNodeId =
    input.endpoints && !input.allowUnboundEndpoints
      ? new Map(input.endpoints.map((ep) => [ep.nodeId, ep]))
      : undefined;

  const seenRouteIds = new Set<string>();
  const routes: ValidatedShipServiceRoute[] = [];

  for (let i = 0; i < input.routes.length; i++) {
    const raw = input.routes[i];
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw Error(`Route ${i} must be an object`);
    const routeId = assertValidServiceRouteId(raw.routeId);
    if (seenRouteIds.has(routeId))
      throw Error(`Duplicate service route ID '${routeId}'`);
    seenRouteIds.add(routeId);

    const deckId = assertValidServiceDeckId(raw.deckId);
    if (allowedDecks && !allowedDecks.has(deckId))
      throw Error(`Deck '${deckId}' does not exist on ship`);
    const networkKind = assertValidServiceNetworkKind(raw.networkKind);
    const waypoints = validateRouteWaypoints(raw.waypoints);
    const deckBounds = resolveDeckBounds(deckId);
    if (deckBounds) assertRouteWithinDeckBounds(waypoints, deckBounds, deckId);

    let fromNodeId: string;
    let toNodeId: string;
    if (endpointsByNodeId) {
      fromNodeId = validateServiceRouteNodeEndpoint({
        nodeId: raw.fromNodeId,
        deckId,
        networkKind,
        endpointsByNodeId,
        feedthroughsById,
        canonicalDeckId,
      });
      toNodeId = validateServiceRouteNodeEndpoint({
        nodeId: raw.toNodeId,
        deckId,
        networkKind,
        endpointsByNodeId,
        feedthroughsById,
        canonicalDeckId,
      });
    } else {
      fromNodeId = assertValidServiceNodeId(raw.fromNodeId);
      toNodeId = assertValidServiceNodeId(raw.toNodeId);
    }
    if (fromNodeId === toNodeId)
      throw Error("Service route endpoints must be distinct");

    routes.push({
      routeId,
      deckId,
      networkKind,
      fromNodeId,
      toNodeId,
      waypoints,
    });
  }

  routes.sort((a, b) => order(a.routeId, b.routeId));
  feedthroughs.sort((a, b) => order(a.feedthroughId, b.feedthroughId));
  return { routes, feedthroughs };
}
