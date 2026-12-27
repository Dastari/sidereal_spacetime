import { prefabSeats, qualifyPrefabBed } from "./prefab-seats";
import { interiorArtQuarterTurns } from "@sidereal/content/ship-furniture";
import {
  deriveInterior,
  prefabOrigin,
  prefabPilotChair,
  prefabWakePoint,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { canOccupyDeck, sweepDeckCircle } from "./construction-collision";
import { prefabCargoSockets } from "./prefab-cargo-sockets";
import { prefabWalkFrame, prefabWalkRoute } from "./prefab-construction";
import { prefabShipObjects } from "./prefab-deck-objects";
import { walkFrom } from "./ship-build-check";

const catalog = defaultPrefabComponentCatalog();
type Point = readonly [number, number];
const BODY_M = 0.3;

/** From points of the plan to where the game puts them. */
const toShip = (ship: ShipPrefabDocumentV1) => {
  const [ox, oy] = prefabOrigin(ship);
  return ([x, y]: Point): [number, number] => [-(y - oy), x - ox];
};

/** Metres walked with the game's own collision; throws when there is no way. */
export function walkPlan(ship: ShipPrefabDocumentV1, from: Point, to: Point) {
  const local = toShip(ship);
  const stops = [
    local(from),
    ...prefabWalkRoute(ship, catalog, local(from), local(to)),
  ];
  return stops
    .slice(1)
    .reduce(
      (m, p, i) => m + Math.hypot(p[0] - stops[i][0], p[1] - stops[i][1]),
      0,
    );
}

/** Inner doors a body cannot walk straight through, with half a metre before and behind. */
export function blockedDoors(ship: ShipPrefabDocumentV1): string[] {
  const local = toShip(ship);
  const frame = prefabWalkFrame(ship, catalog);
  return ship.edges
    .filter((e) => e.type.startsWith("door."))
    .filter(({ a, b }) => {
      const x = (a[0] + b[0]) / 2,
        y = (a[1] + b[1]) / 2,
        along = a[0] === b[0];
      const from = local(along ? [x - 0.5, y] : [x, y - 0.5]);
      const to = local(along ? [x + 0.5, y] : [x, y + 0.5]);
      const start = {
        shipId: frame.shipId,
        deckId: frame.deckId,
        position: from,
      };
      if (!canOccupyDeck(frame, start, BODY_M)) return true;
      const { position } = sweepDeckCircle(
        frame,
        start,
        [to[0] - from[0], to[1] - from[1]],
        BODY_M,
      );
      return Math.hypot(position[0] - to[0], position[1] - to[1]) > 1e-6;
    })
    .map(({ id }) => id);
}

/** Sat on, used from a chair, or looked at from anywhere. The screens round the helm belong to the pilot chair, and
 * `shipBuildProblems` looks after the way into every bed. */
const NOT_STOOD_AT =
  /seat|sofa|chair|cushion|stool|table|desk|telescope|toilet|cabin\.command\.|cabin\.mess\.|bed|bunk/;
const NORMAL = {
  fore: [1, 0],
  aft: [-1, 0],
  port: [0, 1],
  starboard: [0, -1],
} as const;
/** How far from the front of a piece somebody uses it, as the server puts them there. */
const STAND_M = [0.29, 0.81] as const;

/**
 * Consoles, machines, lockers and kitchens nobody can use: there is no free place right in
 * front of them, on the side they are used from, that one can walk to from the bed. The
 * pilot's chair is among them.
 */
export function piecesOutOfReach(ship: ShipPrefabDocumentV1): string[] {
  const local = toShip(ship);
  const frame = prefabWalkFrame(ship, catalog);
  const { shipId, deckId } = frame;
  const free = (position: Point) =>
    canOccupyDeck(frame, { shipId, deckId, position: [...position] }, BODY_M);
  const reached = walkFrom(
    frame,
    local(
      prefabWakePoint(ship, catalog) ?? prefabPilotChair(ship, catalog)!.at,
    ),
  );
  const chair = prefabPilotChair(ship, catalog);
  const seat = chair && local(chair.at);
  const noSeat =
    !seat ||
    !reached.some(([x, y]) => Math.hypot(x - seat[0], y - seat[1]) < 0.2);
  const { sockets } = deriveInterior(ship, 0, catalog);
  const objects = prefabShipObjects(ship, catalog);
  const furniture = objects.filter(({ kind }) => kind === "furniture");
  const pieces = [
    ...objects
      .filter(({ attach }) => attach === "interior")
      .map((o) => ({
        ...o,
        name: o.sourceId,
        design: o.componentId!,
        facing: ship.mounts.find(({ id }) => id === o.sourceId)!.normal,
      })),
    ...sockets.map((s, i) => ({
      ...furniture[i],
      name: s.fixture ?? furniture[i].sourceId,
      design: s.designId,
      facing: s.facing,
    })),
  ].filter(({ design }) => !NOT_STOOD_AT.test(design));
  const lockers = prefabCargoSockets(ship, 0, catalog);
  const missed = pieces
    .filter(({ min, max, design, facing = "fore" }) => {
      // Whoever works at a console looks the way it faces, and stands behind that.
      const turn = interiorArtQuarterTurns(design) === 2 ? -1 : 1;
      const [nx, ny] = NORMAL[facing].map((n) => n * turn);
      const x = (min[0] + max[0]) / 2,
        y = (min[1] + max[1]) / 2;
      const [cx, cy] = local([x, y]),
        [ax, ay] = local([x + nx, y + ny]);
      const deep = [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2];
      const [half, wide] = nx ? deep : deep.reverse();
      const front = ([px, py]: Point) => {
        const [dx, dy] = [px - cx, py - cy],
          [ux, uy] = [ax - cx, ay - cy];
        const out = dx * ux + dy * uy - half;
        if (
          out < STAND_M[0] ||
          out > STAND_M[1] ||
          Math.abs(dx * uy - dy * ux) > wide
        )
          return false;
        // Not from the other side of a wall.
        const to: [number, number] = [-ux * (out - 0.1), -uy * (out - 0.1)];
        const { position } = sweepDeckCircle(
          frame,
          { shipId, deckId, position: [px, py] },
          to,
          0.05,
        );
        return (
          Math.hypot(position[0] - px - to[0], position[1] - py - to[1]) < 1e-3
        );
      };
      if (!reached.some(front)) return true;
      const locker = lockers.find(
        ({ centreM }) => Math.hypot(centreM[0] - cx, centreM[1] - cy) < 0.02,
      );
      return !!locker && !locker.approachesM.some((p) => free(p) && front(p));
    })
    .map(({ name }) => name);
  // Require a clear transition as well as a route to every place, including both bunk edges.
  const seats = prefabSeats(ship, catalog);
  for (const spot of seats) {
    // When two people get up, the first must not block the second exit.
    if (spot.shares?.length === 2) {
      const [a, b] = spot.shares.map((id) =>
        seats.find((seat) => seat.placementId === id),
      );
      if (
        !a ||
        !b ||
        Math.hypot(a.approachX - b.approachX, a.approachY - b.approachY) <=
          0.60001
      )
        missed.push(spot.placementId);
    }
    if (
      !qualifyPrefabBed(frame, spot) ||
      !reached.some(
        ([x, y]) => Math.hypot(x - spot.approachX, y - spot.approachY) < 0.2,
      )
    )
      missed.push(spot.placementId);
  }
  return noSeat ? ["pilot chair", ...missed] : missed;
}
