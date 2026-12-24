import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { canOccupyDeck, sweepDeckCircle } from "./construction-collision";
import { prefabWalkFrame, prefabWalkRoute } from "./prefab-construction";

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
