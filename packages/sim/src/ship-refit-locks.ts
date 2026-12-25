/**
 * What has to stay as it is when a ship is changed (#1492): the pipes and cables that its owner laid,
 * and the rooms with production lines. Everything else can be changed. The server says what is locked
 * and checks it; the ship builder says why with the same words before anything is ordered.
 */
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { prefabToShipMetres } from "./prefab-construction";
import type { LinePlan } from "./service-laying";
import {
  derivePrefabServiceDeckBounds,
  isRouteWithinDeckBounds,
  type PersistedServiceRouteInput,
  type RouteWaypoint2D,
} from "./ship-service-routes";
import { vesselPieces, type VesselPiece } from "./vessel-edit";
import { sameLines } from "./vessel-lines";

/** A room that has to stay where it is, with all in it when `inside`; or a machine. */
export interface ShipLock {
  readonly room?: string;
  readonly inside?: true;
  readonly piece?: string;
  /** Pipes and cables cannot be planned here. */
  readonly lines?: true;
  readonly why: string;
}
type Route = PersistedServiceRouteInput;
type Doc = ShipPrefabDocumentV1;

const INSTEAD =
  "or lay the standard lines again first, at a console of this ship";
const LAID_ABOARD =
  "You laid pipes or cables at a console of this ship. Change them there, or lay the standard lines again first";
const line = (r: Route) =>
  JSON.stringify([r.networkKind, r.fromNodeId, r.toNodeId, r.waypoints]);

/** The lines that somebody laid, and the standard ones that they took away. */
export function ownLines(plan: LinePlan, standard: LinePlan) {
  const usual = new Map(standard.routes.map((r) => [r.routeId, line(r)])),
    there = new Map(plan.routes.map((r) => [r.routeId, line(r)]));
  return {
    own: plan.routes.filter((r) => usual.get(r.routeId) !== line(r)),
    dropped: standard.routes
      .filter((r) => !there.has(r.routeId))
      .map((r) => r.routeId),
  };
}

const crosses = (
  [ax, ay]: RouteWaypoint2D,
  [bx, by]: RouteWaypoint2D,
  [x0, y0, x1, y1]: readonly number[],
) =>
  Math.max(ax, bx) > x0! &&
  Math.min(ax, bx) < x1! &&
  Math.max(ay, by) > y0! &&
  Math.min(ay, by) < y1!;

/** The rooms under which own lines run, and the machines at their ends. */
export function pipeLocks(
  ship: Doc,
  own: readonly Route[],
  /** Standard lines that somebody took away. */
  dropped: readonly string[] = [],
): ShipLock[] {
  const at = prefabToShipMetres(ship),
    locks: ShipLock[] =
      own.length || dropped.length ? [{ lines: true, why: LAID_ABOARD }] : [];
  for (const room of ship.rooms) {
    const [x0, y0, x1, y1] = room.rect,
      [a, b] = [at([x0, y0]), at([x1, y1])],
      box = [
        ...[Math.min(a[0], b[0]), Math.min(a[1], b[1])],
        ...[Math.max(a[0], b[0]), Math.max(a[1], b[1])],
      ];
    if (
      own.some(({ waypoints: w }) =>
        w.some((p, i) => i > 0 && crosses(w[i - 1]!, p, box)),
      )
    )
      locks.push({
        room: room.id,
        why: `Your own pipes or cables run under ${room.label}. Leave this room where it is, ${INSTEAD}`,
      });
  }
  const ends = new Set(own.flatMap((r) => [r.fromNodeId, r.toNodeId]));
  for (const { id } of ship.mounts)
    if (ends.has(`mount:${id}`) || ends.has(id))
      locks.push({
        piece: id,
        why: `One of your own pipes or cables ends at this machine. Leave it where it is, ${INSTEAD}`,
      });
  return locks;
}

const touches = (
  p: RouteWaypoint2D,
  q: RouteWaypoint2D,
  r: readonly number[],
) =>
  Math.max(p[0], q[0]) >= r[0]! &&
  Math.min(p[0], q[0]) <= r[2]! &&
  Math.max(p[1], q[1]) >= r[1]! &&
  Math.min(p[1], q[1]) <= r[3]!;
const inRoom = (
  { rect: [ax, ay, bx, by] }: VesselPiece,
  [x0, y0, x1, y1]: readonly number[],
) => {
  const [x, y] = [(ax + bx) / 2, (ay + by) / 2];
  return x > x0! && x < x1! && y > y0! && y < y1!;
};

/** Why this piece has to stay as it is: a line ends at it, or its whole room is locked. */
export const pieceLock = (
  locks: readonly ShipLock[],
  ship: Doc,
  piece: VesselPiece,
) =>
  locks.find(
    (lock) =>
      lock.piece === piece.id ||
      (lock.inside &&
        ship.rooms.some((r) => r.id === lock.room && inRoom(piece, r.rect))),
  )?.why;

/** The first lock that the changed ship breaks, in words for the player. */
export function brokenLock(
  locks: readonly ShipLock[],
  before: Doc,
  after: Doc,
  catalog: PrefabComponentCatalog,
): string | undefined {
  if (!locks.length || before === after) return undefined;
  const place = (p: VesselPiece) =>
      [p.id, p.what, ...p.at, p.turn, p.on].join(),
    then = vesselPieces(before, catalog),
    now = vesselPieces(after, catalog),
    rect = (ship: Doc, id: string) => ship.rooms.find((r) => r.id === id)?.rect;
  for (const { room, inside, piece, lines, why } of locks) {
    if (lines && !sameLines(before, after)) return why;
    if (piece !== undefined) {
      const [a, b] = [then, now].map((all) => all.find((p) => p.id === piece));
      if (a && (!b || place(a) !== place(b))) return why;
    }
    if (room === undefined) continue;
    const [a, b] = [rect(before, room), rect(after, room)];
    if (!a) continue;
    if (a.join() !== b?.join()) return why;
    const all = (pieces: VesselPiece[]) =>
      pieces
        .filter((p) => inRoom(p, a))
        .map(place)
        .sort()
        .join(";");
    const walls = ({ edges }: Doc) =>
      JSON.stringify(
        edges
          .filter(({ a: p, b: q }) => touches(p, q, a))
          .map((e) => [e.type, e.a, e.b])
          .sort(),
      );
    if (inside && (all(then) !== all(now) || walls(before) !== walls(after)))
      return why;
  }
  return undefined;
}

/** Own lines in the changed ship, whose middle may be elsewhere, or why they cannot stay. */
export function pipesAfter(
  own: readonly Route[],
  before: Doc,
  after: Doc,
  catalog: PrefabComponentCatalog,
  dropped: readonly string[] = [],
): { readonly refusal: string } | { readonly own: Route[] } {
  const why = brokenLock(
    ...([pipeLocks(before, own, dropped), before, after, catalog] as const),
  );
  if (why) return { refusal: why };
  const [a, b] = [before, after].map((doc) => prefabToShipMetres(doc)([0, 0])),
    round = (n: number) => Math.round(n * 1e4) / 1e4 + 0,
    { deckBoundsByDeck } = derivePrefabServiceDeckBounds(after),
    moved = own.map((r) => ({
      ...r,
      waypoints: r.waypoints.map(([x, y]): RouteWaypoint2D => [
        round(x + b![0] - a![0]),
        round(y + b![1] - a![1]),
      ]),
    }));
  return moved.every((r) => {
    const bounds = deckBoundsByDeck[r.deckId];
    return !bounds || isRouteWithinDeckBounds(r.waypoints, bounds);
  })
    ? { own: moved }
    : {
        refusal: `One of your own pipes or cables needs this part of the hull. Leave it there, ${INSTEAD}`,
      };
}

/** All lines of the changed ship: the own ones as they were, and the standard ones for the rest, also
 * for machines that are new. */
export function linesTogether(
  own: readonly Route[],
  dropped: readonly string[],
  standard: LinePlan,
): Route[] {
  const not = new Set([...dropped, ...own.map((r) => r.routeId)]);
  return [...own, ...standard.routes.filter((r) => !not.has(r.routeId))];
}
