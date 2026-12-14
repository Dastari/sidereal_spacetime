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
import type { ShipComponentChannel } from "@sidereal/content/ship-components";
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
  minWaypoints: 2,
  maxWaypoints: 32,
  maxCoordM: 128,
  maxSegmentLengthM: 128,
  maxTotalLengthM: 256,
  orthoEpsilonM: 1e-4,
  minSegmentLengthM: 1e-4,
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
  if (typeof nodeId !== "string" || !ID_RE.test(nodeId))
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
    });
    normalizedRoutes.push({
      id: `route:${r.routeId}:rev`,
      from: to,
      to: from,
      severed: r.severed,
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
  const allEdges = [...normalizedRoutes, ...feedthroughEdges].sort((a, b) =>
    order(a.id, b.id),
  );
  for (const edge of allEdges) {
    serviceRoutes.push({
      id: edge.id,
      fromPortId: edge.from,
      toPortId: edge.to,
      definitionId: "ship-service-conduit",
      channel: params.channel,
      medium,
      connectorFamily,
      capacityPerSecond: rate,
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
