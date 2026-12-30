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

export interface StarterSmallCrateSlot {
  readonly room?: string;
  readonly count: number;
}

/**
 * Real small cargo crates issued on the cargo grid of each current ship plan (replacing the old
 * fixed `cargo.standard.medium` furniture fixtures 1-for-1 in the same hold rooms).
 */
export const STARTER_SMALL_CRATES: Readonly<
  Record<string, readonly StarterSmallCrateSlot[]>
> = {
  "fed.l.bastion-plan": [{ room: "hold", count: 4 }],
  "au.l.cathedral-plan": [{ room: "cargo", count: 3 }],
  "fed.m.crest-plan": [{ room: "hold", count: 1 }],
  "fed.l.kestrel-plan": [{ room: "stores", count: 3 }],
  "rj.m.marauder-plan": [{ room: "hold", count: 4 }],
  "rj.l.maw-plan": [{ room: "throat", count: 2 }],
  "ind.m.mule-plan": [
    { room: "ore", count: 5 },
    { room: "cargo", count: 6 },
  ],
};

export function starterSmallCrates(
  ship: Pick<ShipPrefabDocumentV1, "id">,
): readonly StarterSmallCrateSlot[] {
  return STARTER_SMALL_CRATES[ship.id] ?? [];
}

export function starterSmallCrateCount(
  ship: Pick<ShipPrefabDocumentV1, "id">,
): number {
  return starterSmallCrates(ship).reduce((sum, slot) => sum + slot.count, 0);
}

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
