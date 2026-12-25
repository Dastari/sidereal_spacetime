/**
 * Grid storage (#1241): what stands on a cargo grid of a ship is within reach of everything that
 * works by itself: drones, shops, the loading of freight and of guns. Lockers, racks and crates that
 * stand elsewhere hold goods for people only. One rule for the server and for every panel.
 */
import {
  prefabCargoGrids,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "./cargo-containers";

type Plan = Pick<ShipPrefabDocumentV1, "rooms">;

/** The deck of a plan at this height, as crates are placed on it. */
export const planDeckOf = (elevation: number | undefined) =>
  Math.max(0, Math.round((elevation ?? 0) / 3));

/** A crate counts when its whole footprint lies on one cargo grid. What is stacked on it lies over
 * the same cells, so it counts too. */
export function standsOnCargoGrid(
  plan: Plan,
  deck: number,
  crate: {
    readonly sizeClass: string;
    readonly x: number;
    readonly y: number;
    readonly quarterTurns: number;
  },
): boolean {
  const spec = cargoContainerSpec(crate.sizeClass);
  const size =
    spec?.mountKind === "floor" &&
    cargoFootprintForRotation(spec, crate.quarterTurns);
  return (
    !!size &&
    prefabCargoGrids(plan, deck).some(
      ({ rect: [x0, y0, x1, y1] }) =>
        crate.x >= x0 &&
        crate.y >= y0 &&
        crate.x + size.width <= x1 &&
        crate.y + size.height <= y1,
    )
  );
}

/** The name of the room at a point of the plan. */
export const roomNameAt = (
  plan: Plan,
  deck: number,
  [x, y]: readonly [number, number],
) =>
  plan.rooms.find(
    ({ rect, ...room }) =>
      room.deck === deck &&
      x >= rect[0] &&
      x < rect[2] &&
      y >= rect[1] &&
      y < rect[3],
  )?.label;

/** Where goods lie that nothing automatic reaches, and what to do about it. */
export const notOnGridText = (container: string, room?: string) =>
  `In ${container}${room ? ` in ${room}` : ""}: put it in a container on the cargo grid`;
