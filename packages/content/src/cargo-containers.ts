/**
 * Canonical multi-size ship cargo container size classes (issues #186, #225).
 *
 * Pure content definitions only: half-metre snapped deck footprints (X/Y metres),
 * vertical height (Z metres), internal item-grid dimensions, slot capacity, mass
 * limit, volume, freight framing, stackability and mount type.
 *
 * Framed tank classes (`cargo-tank-*`) represent sealed fluid freight containers
 * (stackable grid freight frames) — they do NOT imply live fluid piping or fluid
 * simulation. Wall lockers (`cargo-locker-wall`) are excluded from stacking.
 */

/** Exact deck placement snap step in metres (0.5 m = quarter-SCU side length). */
export const CARGO_GRID_STEP_M = 0.5;

export const CARGO_CONTAINER_SIZE_CLASSES = [
  "cargo-crate-quarter",
  "cargo-crate-half",
  "cargo-crate-flat",
  "cargo-crate-long",
  "cargo-crate-small",
  "cargo-crate-tall",
  "cargo-crate-medium",
  "cargo-crate-large",
  "cargo-tank-half",
  "cargo-tank-small",
  "cargo-tank-medium",
  "cargo-tank-large",
  "cargo-locker-wall",
] as const;

/**
 * Server-fitted ship stores (#186). They share the placed-container footprint, stacking,
 * access and mass rules, but only a trusted fit creates them. Players cannot place new ones,
 * so they are not part of `CARGO_CONTAINER_SIZE_CLASSES`.
 */
export const SHIP_STORES_SIZE_CLASSES = [
  "ship-part-box",
  "suit-locker-wall",
  "suit-propellant-tank",
] as const;

export type CargoContainerSizeClass =
  | (typeof CARGO_CONTAINER_SIZE_CLASSES)[number]
  | (typeof SHIP_STORES_SIZE_CLASSES)[number];

/** True for the classes a player may place from the cargo manager. */
export function isPlayerCargoSizeClass(value: string): boolean {
  return CARGO_CONTAINER_SIZE_CLASSES.some((c) => c === value);
}

/** Cold-gas propellant for suit thruster packs. One litre is one kilogram. */
export const SUIT_PROPELLANT_LIQUID = "suit-propellant";

export type CargoContainerMountKind = "floor" | "wall";

/**
 * Freight framing:
 * - `"dry"`: standard dry cargo crate/case
 * - `"sealed-fluid"`: framed sealed fluid freight tank (sealed grid freight, not live fluid simulation)
 * - `"locker"`: wall-mounted locker (excluded from floor/crate stacking)
 * - `"boxed-part"`: a single manufactured component on the floor of a cargo grid
 */
export type CargoContainerFreightKind =
  "dry" | "sealed-fluid" | "locker" | "boxed-part";

export interface CargoContainerSpec {
  readonly sizeClass: CargoContainerSizeClass;
  readonly displayName: string;
  readonly mountKind: CargoContainerMountKind;
  readonly freightKind: CargoContainerFreightKind;
  /** Whether this container can stack on level cargo and support stacked cargo above it. */
  readonly stackable: boolean;
  /** Deck footprint X dimension in metres (exact multiple of 0.5 m) before quarter-turn rotation. */
  readonly footprintCellsX: number;
  /** Deck footprint Y dimension in metres (exact multiple of 0.5 m) before quarter-turn rotation. */
  readonly footprintCellsY: number;
  /** Vertical container height in metres (Z). */
  readonly heightM: number;
  /** Internal item-grid dimensions (`gridWidth * gridHeight === slotCount`). */
  readonly gridWidth: number;
  readonly gridHeight: number;
  readonly slotCount: number;
  readonly maxMassKg: number;
  readonly volumeM3: number;
  readonly tareMassKg: number;
  /** A finite liquid reservoir instead of an item grid (the inventory root kind is `liquid`). */
  readonly reservoir?: {
    readonly liquidType: string;
    readonly capacityLitres: number;
  };
}

export const CARGO_CONTAINER_SPECS: Readonly<
  Record<CargoContainerSizeClass, CargoContainerSpec>
> = {
  "cargo-crate-quarter": {
    sizeClass: "cargo-crate-quarter",
    displayName: "Quarter Cargo Crate",
    mountKind: "floor",
    freightKind: "dry",
    stackable: true,
    footprintCellsX: 0.5,
    footprintCellsY: 0.5,
    heightM: 0.5,
    gridWidth: 2,
    gridHeight: 2,
    slotCount: 4,
    maxMassKg: 75,
    volumeM3: 0.125,
    tareMassKg: 6,
  },
  "cargo-crate-half": {
    sizeClass: "cargo-crate-half",
    displayName: "Half Cargo Crate",
    mountKind: "floor",
    freightKind: "dry",
    stackable: true,
    footprintCellsX: 1,
    footprintCellsY: 0.5,
    heightM: 0.5,
    gridWidth: 4,
    gridHeight: 2,
    slotCount: 8,
    maxMassKg: 150,
    volumeM3: 0.25,
    tareMassKg: 11,
  },
  "cargo-crate-flat": {
    sizeClass: "cargo-crate-flat",
    displayName: "Flat Cargo Crate",
    mountKind: "floor",
    freightKind: "dry",
    stackable: true,
    footprintCellsX: 1,
    footprintCellsY: 1,
    heightM: 0.5,
    gridWidth: 4,
    gridHeight: 4,
    slotCount: 16,
    maxMassKg: 300,
    volumeM3: 0.5,
    tareMassKg: 14,
  },
  "cargo-crate-long": {
    sizeClass: "cargo-crate-long",
    displayName: "Long Cargo Crate",
    mountKind: "floor",
    freightKind: "dry",
    stackable: true,
    footprintCellsX: 2,
    footprintCellsY: 0.5,
    heightM: 0.5,
    gridWidth: 8,
    gridHeight: 2,
    slotCount: 16,
    maxMassKg: 300,
    volumeM3: 0.5,
    tareMassKg: 20,
  },
  "cargo-crate-small": {
    sizeClass: "cargo-crate-small",
    displayName: "Small Cargo Crate",
    mountKind: "floor",
    freightKind: "dry",
    stackable: true,
    footprintCellsX: 1,
    footprintCellsY: 1,
    heightM: 1,
    gridWidth: 8,
    gridHeight: 4,
    slotCount: 32,
    maxMassKg: 600,
    volumeM3: 1,
    tareMassKg: 18,
  },
  "cargo-crate-tall": {
    sizeClass: "cargo-crate-tall",
    displayName: "Tall Cargo Crate",
    mountKind: "floor",
    freightKind: "dry",
    stackable: true,
    footprintCellsX: 1,
    footprintCellsY: 1,
    heightM: 1.5,
    gridWidth: 8,
    gridHeight: 6,
    slotCount: 48,
    maxMassKg: 900,
    volumeM3: 1.5,
    tareMassKg: 28,
  },
  "cargo-crate-medium": {
    sizeClass: "cargo-crate-medium",
    displayName: "Medium Cargo Crate",
    mountKind: "floor",
    freightKind: "dry",
    stackable: true,
    footprintCellsX: 2,
    footprintCellsY: 1,
    heightM: 1,
    gridWidth: 8,
    gridHeight: 8,
    slotCount: 64,
    maxMassKg: 1200,
    volumeM3: 2,
    tareMassKg: 42,
  },
  "cargo-crate-large": {
    sizeClass: "cargo-crate-large",
    displayName: "Large Cargo Crate",
    mountKind: "floor",
    freightKind: "dry",
    stackable: true,
    footprintCellsX: 2,
    footprintCellsY: 2,
    heightM: 1.5,
    gridWidth: 16,
    gridHeight: 12,
    slotCount: 192,
    maxMassKg: 3600,
    volumeM3: 6,
    tareMassKg: 95,
  },
  "cargo-tank-half": {
    sizeClass: "cargo-tank-half",
    displayName: "Half Sealed Fluid Tank",
    mountKind: "floor",
    freightKind: "sealed-fluid",
    stackable: true,
    footprintCellsX: 1,
    footprintCellsY: 0.5,
    heightM: 1,
    gridWidth: 3,
    gridHeight: 2,
    slotCount: 6,
    maxMassKg: 220,
    volumeM3: 0.4,
    tareMassKg: 22,
  },
  "cargo-tank-small": {
    sizeClass: "cargo-tank-small",
    displayName: "Small Sealed Fluid Tank",
    mountKind: "floor",
    freightKind: "sealed-fluid",
    stackable: true,
    footprintCellsX: 1,
    footprintCellsY: 1,
    heightM: 1,
    gridWidth: 4,
    gridHeight: 2,
    slotCount: 8,
    maxMassKg: 420,
    volumeM3: 0.85,
    tareMassKg: 36,
  },
  "cargo-tank-medium": {
    sizeClass: "cargo-tank-medium",
    displayName: "Medium Sealed Fluid Tank",
    mountKind: "floor",
    freightKind: "sealed-fluid",
    stackable: true,
    footprintCellsX: 2,
    footprintCellsY: 1,
    heightM: 1,
    gridWidth: 6,
    gridHeight: 3,
    slotCount: 18,
    maxMassKg: 900,
    volumeM3: 1.75,
    tareMassKg: 72,
  },
  "cargo-tank-large": {
    sizeClass: "cargo-tank-large",
    displayName: "Large Sealed Fluid Tank",
    mountKind: "floor",
    freightKind: "sealed-fluid",
    stackable: true,
    footprintCellsX: 2,
    footprintCellsY: 2,
    heightM: 1.5,
    gridWidth: 6,
    gridHeight: 6,
    slotCount: 36,
    maxMassKg: 2100,
    volumeM3: 4.5,
    tareMassKg: 155,
  },
  "cargo-locker-wall": {
    sizeClass: "cargo-locker-wall",
    displayName: "Wall Cargo Locker",
    mountKind: "wall",
    freightKind: "locker",
    stackable: false,
    footprintCellsX: 1,
    footprintCellsY: 1,
    heightM: 1.75,
    gridWidth: 4,
    gridHeight: 3,
    slotCount: 12,
    maxMassKg: 300,
    volumeM3: 0.6,
    tareMassKg: 24,
  },
  // A single sealed part, not another crate for loose goods. The inventory root
  // gets the exact dimensions and mass of the packed item on placement.
  "ship-part-box": {
    sizeClass: "ship-part-box",
    displayName: "Boxed ship part",
    mountKind: "floor",
    freightKind: "boxed-part",
    stackable: false,
    footprintCellsX: 2,
    footprintCellsY: 2,
    heightM: 1.5,
    volumeM3: 6,
    gridWidth: 16,
    gridHeight: 12,
    slotCount: 192,
    maxMassKg: 0,
    tareMassKg: 0,
  },
  // Grid and mass limit match `buildSuitLockerPolicy`: one place per body slot.
  "suit-locker-wall": {
    sizeClass: "suit-locker-wall",
    displayName: "Suit Locker",
    mountKind: "wall",
    freightKind: "locker",
    stackable: false,
    footprintCellsX: 1,
    footprintCellsY: 1,
    heightM: 1.75,
    gridWidth: 12,
    gridHeight: 12,
    slotCount: 144,
    maxMassKg: 100,
    volumeM3: 0.6,
    tareMassKg: 24,
  },
  "suit-propellant-tank": {
    sizeClass: "suit-propellant-tank",
    displayName: "Suit Propellant Tank",
    mountKind: "floor",
    freightKind: "sealed-fluid",
    stackable: false,
    footprintCellsX: 1,
    footprintCellsY: 1,
    heightM: 1.25,
    gridWidth: 1,
    gridHeight: 1,
    slotCount: 1,
    maxMassKg: 120,
    volumeM3: 1.25,
    tareMassKg: 48,
    reservoir: { liquidType: SUIT_PROPELLANT_LIQUID, capacityLitres: 120 },
  },
} as const;

export function isCargoContainerSizeClass(
  value: string,
): value is CargoContainerSizeClass {
  return Object.hasOwn(CARGO_CONTAINER_SPECS, value);
}
