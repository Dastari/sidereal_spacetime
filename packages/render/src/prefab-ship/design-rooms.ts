/** The rooms of a design as somebody sees them through a hole in the hull: floors, walls and what stands there. */
import {
  deriveInterior,
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { P2 } from "@sidereal/sim/eva";
import {
  planRectToShip,
  prefabShipObjects,
} from "@sidereal/sim/prefab-deck-objects";

export interface OpenRooms {
  /** Cells of one metre with a floor, by the key of `cellOf`. */
  floors: ReadonlySet<string>;
  /** From a to b, in the frame of the ship, metres. */
  walls: readonly { a: P2; b: P2 }[];
  things: readonly { corners: readonly P2[]; topM: number }[];
}
export const cellOf = (x: number, y: number) =>
  Math.floor(x + 1e-6) + "," + Math.floor(y + 1e-6);

/** In steps: the plan of a large ship takes a while to be read. */
export function* openRooms(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): Generator<void, OpenRooms> {
  const { floors, partitions, exteriorWalls } = deriveInterior(doc, 0, catalog),
    [ox, oy] = prefabOrigin(doc),
    ship = ([x, y]: readonly [number, number]): P2 => [oy - y, x - ox];
  yield;
  const objects = prefabShipObjects(doc, catalog);
  yield;
  return {
    floors: new Set(
      floors.map(({ cell: [x, y] }) => cellOf(...ship([x + 0.5, y + 0.5]))),
    ),
    walls: [...partitions, ...exteriorWalls].map(({ a, b }) => ({
      ...{ a: ship(a), b: ship(b) },
    })),
    things: objects
      .filter(({ view, blocks }) => view === "deck" && blocks)
      .map(({ min, max }) => ({
        corners: planRectToShip(doc, [min[0], min[1], max[0], max[1]]),
        topM: max[2],
      })),
  };
}
