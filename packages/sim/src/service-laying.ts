/**
 * Pipes and cables that somebody lays under the floor of their ship (#188). A plan
 * is the complete set of lines of the ship: the server takes it as a whole, so that
 * a half finished change never runs. Pure: the client edits with it, and the server
 * checks the ends with the same rule.
 */
import type { Bill } from "@sidereal/content/industry-core";
import {
  addBill,
  DECK_LINE_M,
  LINE_MATERIALS_PER_M,
} from "@sidereal/content/ship-materials";
import {
  serviceNetworkKindChannels,
  validateRouteWaypoints,
  SHIP_SERVICE_ROUTE_LIMITS,
  type PersistedServiceFeedthroughInput,
  type PersistedServiceRouteInput,
  type PrefabServiceEndpoint,
  type RouteWaypoint2D,
  type ServiceRouteNetworkKind,
} from "./ship-service-routes";
import type { ControlLine } from "./component-control";

export interface LinePlan {
  routes: readonly PersistedServiceRouteInput[];
  feedthroughs: readonly PersistedServiceFeedthroughInput[];
}
/** Corners lie on half tiles. */
export const LAY_STEP_M = 0.5;
/** A line starts and ends under its machine, at most this far from its middle. */
export const LINE_END_REACH_M = 1.5;
export const snapCorner = ([x, y]: RouteWaypoint2D): RouteWaypoint2D => [
  Math.round(x / LAY_STEP_M) * LAY_STEP_M,
  Math.round(y / LAY_STEP_M) * LAY_STEP_M,
];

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

export interface LineNode {
  id: string;
  at: RouteWaypoint2D;
  deckId: string;
  kinds: readonly ServiceRouteNetworkKind[];
}
/** Everything a line can start or end at: machines, and the pipes between decks. */
export const lineNodes = (
  plan: LinePlan,
  endpoints: readonly PrefabServiceEndpoint[],
  /** Stored lines may name a deck by its live id. */
  deckOf: (deckId: string) => string = (id) => id,
): LineNode[] => [
  ...endpoints.map((e) => ({
    id: e.nodeId,
    at: [e.x, e.y] as RouteWaypoint2D,
    deckId: e.deckId,
    kinds: e.networkKinds,
  })),
  ...plan.feedthroughs.flatMap((f) =>
    [f.fromDeckId, f.toDeckId].map((deckId) => ({
      id: `feedthrough:${f.feedthroughId}@${deckId}`,
      at: [f.x, f.y] as RouteWaypoint2D,
      deckId: deckOf(deckId),
      kinds: [f.networkKind],
    })),
  ),
];

/** The plan with one more line, or why it cannot be laid. */
export function layLine(
  plan: LinePlan,
  nodes: readonly LineNode[],
  line: {
    kind: ServiceRouteNetworkKind;
    from: string;
    to: string;
    corners: readonly RouteWaypoint2D[];
  },
): { plan: LinePlan } | { refusal: string } {
  const a = nodes.find((n) => n.id === line.from),
    b = nodes.find((n) => n.id === line.to);
  if (!a || !b || a === b) return { refusal: "A line joins two machines" };
  if (!a.kinds.includes(line.kind) || !b.kinds.includes(line.kind))
    return { refusal: "That machine has no connection for this line" };
  if (a.deckId !== b.deckId)
    return { refusal: "A line stays on one deck. Use the pipe between decks" };
  if (plan.routes.length >= SHIP_SERVICE_ROUTE_LIMITS.maxRoutesPerShip)
    return { refusal: "There is no room for another line" };
  if (
    plan.routes.some(
      (r) =>
        r.networkKind === line.kind &&
        ((r.fromNodeId === a.id && r.toNodeId === b.id) ||
          (r.fromNodeId === b.id && r.toNodeId === a.id)),
    )
  )
    return { refusal: "These two are joined already" };
  let waypoints: RouteWaypoint2D[];
  try {
    waypoints = validateRouteWaypoints(linePath([a.at, ...line.corners, b.at]));
  } catch {
    return { refusal: "That line is too long or has too many corners" };
  }
  const used = new Set(plan.routes.map((r) => r.routeId));
  let n = plan.routes.length + 1;
  while (used.has(`line-${n}`)) n++;
  return {
    plan: {
      ...plan,
      routes: [
        ...plan.routes,
        {
          routeId: `line-${n}`,
          deckId: a.deckId,
          networkKind: line.kind,
          fromNodeId: a.id,
          toNodeId: b.id,
          waypoints,
          severed: false,
        },
      ],
    },
  };
}
/** A cut line stays until it is repaired: the server refuses to lose it. */
export const removeLine = (plan: LinePlan, routeId: string): LinePlan => ({
  ...plan,
  routes: plan.routes.filter((r) => r.routeId !== routeId || r.severed),
});

/** The pipes between decks join their two ends. */
export const feedthroughLines = (plan: LinePlan): ControlLine[] =>
  plan.feedthroughs.flatMap((f) => {
    const id = `feedthrough:${f.feedthroughId}`,
      channels = serviceNetworkKindChannels(f.networkKind);
    return [f.fromDeckId, f.toDeckId].map((deck) => ({
      id: `${id}@${deck}~`,
      channel: channels.length > 1 ? ("fluid" as const) : channels[0]!,
      from: id,
      to: `${id}@${deck}`,
      cut: f.severed,
    })) as ControlLine[];
  });

/** Whether a line really starts and ends under what it is said to join. */
export function lineEndsMeet(
  waypoints: readonly RouteWaypoint2D[],
  from: RouteWaypoint2D | undefined,
  to: RouteWaypoint2D | undefined,
) {
  const near = (p: RouteWaypoint2D | undefined, q: RouteWaypoint2D) =>
    !p || Math.hypot(p[0] - q[0], p[1] - q[1]) <= LINE_END_REACH_M;
  return near(from, waypoints[0]!) && near(to, waypoints.at(-1)!);
}

type Drawn = {
  routes: readonly Pick<
    PersistedServiceRouteInput,
    "networkKind" | "waypoints"
  >[];
  feedthroughs: readonly Pick<
    PersistedServiceFeedthroughInput,
    "networkKind"
  >[];
};
/** Material in all lines of a plan. */
export function lineBill(plan: Drawn): Bill {
  const metres: Partial<Record<ServiceRouteNetworkKind, number>> = {};
  const add = (kind: ServiceRouteNetworkKind, m: number) =>
    (metres[kind] = (metres[kind] ?? 0) + m);
  for (const { networkKind, waypoints } of plan.routes)
    waypoints.forEach(([x, y], i) => {
      const next = waypoints[i + 1];
      if (next) add(networkKind, Math.hypot(next[0] - x, next[1] - y));
    });
  for (const { networkKind } of plan.feedthroughs)
    add(networkKind, DECK_LINE_M);
  const sum: Bill = {};
  for (const [kind, m] of Object.entries(metres))
    addBill(sum, LINE_MATERIALS_PER_M[kind as ServiceRouteNetworkKind], m);
  for (const id of Object.keys(sum)) sum[id] = Math.ceil(sum[id]! - 1e-6);
  return sum;
}
/** What the owner of a ship has to have paid for its lines. The material of the standard lines, which
 * every ship comes with, is used again but never paid out: that would be material for nothing. */
export function linesCost(plan: Drawn, standard: Drawn): Bill {
  const free = lineBill(standard),
    cost: Bill = {};
  for (const [id, n] of Object.entries(lineBill(plan)))
    if (n > (free[id] ?? 0)) cost[id] = n - (free[id] ?? 0);
  return cost;
}
/** What to take, and what to give back in full, when lines that cost `paid` come to cost `cost`. */
export function costChange(paid: Readonly<Bill>, cost: Readonly<Bill>) {
  const takes: Bill = {},
    back: Bill = {};
  for (const id of new Set([...Object.keys(paid), ...Object.keys(cost)])) {
    const n = (cost[id] ?? 0) - (paid[id] ?? 0);
    if (n > 0) takes[id] = n;
    else if (n < 0) back[id] = -n;
  }
  return { takes, back };
}
