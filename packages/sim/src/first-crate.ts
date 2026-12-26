/**
 * The one empty crate that a new ship comes with (owner's direction of 2026-12-25): ships load rounds,
 * ore and scrap only from and into containers on their cargo grid. Pure: the server puts it there, and
 * the yard counts it in the price.
 */
import type { CargoContainerSizeClass } from "@sidereal/content/cargo-containers";
import {
  reservedCargoGrids,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "./cargo-containers";

/** Biggest first. */
export const FIRST_CRATES: readonly {
  readonly sizeClass: CargoContainerSizeClass;
  readonly label: string;
}[] = [
  { sizeClass: "cargo-crate-large", label: "Large crate" },
  { sizeClass: "cargo-crate-medium", label: "Medium crate" },
  { sizeClass: "cargo-crate-small", label: "Small crate" },
];

/** The biggest that stands on a cargo grid of this ship. Undefined: it has none. A hold that a player
 * built came without a crate. */
export function firstCrate(
  ship: Pick<ShipPrefabDocumentV1, "rooms">,
): CargoContainerSizeClass | undefined {
  const grids = reservedCargoGrids(ship);
  return FIRST_CRATES.find(({ sizeClass }) =>
    [0, 1].some((turns) => {
      const { width, height } = cargoFootprintForRotation(
        cargoContainerSpec(sizeClass)!,
        turns,
      )!;
      return grids.some(
        ({ rect }) =>
          rect[2]! - rect[0]! >= width && rect[3]! - rect[1]! >= height,
      );
    }),
  )?.sizeClass;
}
