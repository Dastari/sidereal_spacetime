/**
 * Canonical multi-size ship cargo container size classes (issue #186).
 *
 * Pure content definitions only: grid footprint on ship decks, internal item-grid
 * dimensions, slot capacity, mass limit, volume and mount type. Balance numbers
 * are provisional and server-authoritative.
 */

export const CARGO_CONTAINER_SIZE_CLASSES = [
  "cargo-crate-small",
  "cargo-crate-medium",
  "cargo-crate-large",
  "cargo-locker-wall",
] as const;

export type CargoContainerSizeClass =
  (typeof CARGO_CONTAINER_SIZE_CLASSES)[number];

export type CargoContainerMountKind = "floor" | "wall";

export interface CargoContainerSpec {
  readonly sizeClass: CargoContainerSizeClass;
  readonly displayName: string;
  readonly mountKind: CargoContainerMountKind;
  /** Deck grid footprint in whole 1 m cells before quarter-turn rotation. */
  readonly footprintCellsX: number;
  readonly footprintCellsY: number;
  /** Internal item-grid dimensions (`gridWidth * gridHeight === slotCount`). */
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly slotCount: number;
  readonly maxMassKg: number;
  readonly volumeM3: number;
  readonly tareMassKg: number;
}

export const CARGO_CONTAINER_SPECS: Readonly<
  Record<CargoContainerSizeClass, CargoContainerSpec>
> = {
  "cargo-crate-small": {
    sizeClass: "cargo-crate-small",
    displayName: "Small Cargo Crate",
    mountKind: "floor",
    footprintCellsX: 1,
    footprintCellsY: 1,
    gridWidth: 4,
    gridHeight: 2,
    slotCount: 8,
    maxMassKg: 250,
    volumeM3: 0.5,
    tareMassKg: 18,
  },
  "cargo-crate-medium": {
    sizeClass: "cargo-crate-medium",
    displayName: "Medium Cargo Crate",
    mountKind: "floor",
    footprintCellsX: 2,
    footprintCellsY: 1,
    gridWidth: 6,
    gridHeight: 3,
    slotCount: 18,
    maxMassKg: 600,
    volumeM3: 1.2,
    tareMassKg: 42,
  },
  "cargo-crate-large": {
    sizeClass: "cargo-crate-large",
    displayName: "Large Cargo Crate",
    mountKind: "floor",
    footprintCellsX: 2,
    footprintCellsY: 2,
    gridWidth: 6,
    gridHeight: 6,
    slotCount: 36,
    maxMassKg: 1400,
    volumeM3: 2.8,
    tareMassKg: 95,
  },
  "cargo-locker-wall": {
    sizeClass: "cargo-locker-wall",
    displayName: "Wall Cargo Locker",
    mountKind: "wall",
    footprintCellsX: 1,
    footprintCellsY: 1,
    gridWidth: 4,
    gridHeight: 3,
    slotCount: 12,
    maxMassKg: 300,
    volumeM3: 0.6,
    tareMassKg: 24,
  },
} as const;

export function isCargoContainerSizeClass(
  value: string,
): value is CargoContainerSizeClass {
  return Object.hasOwn(CARGO_CONTAINER_SPECS, value);
}
