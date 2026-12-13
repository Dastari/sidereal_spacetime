import { describe, expect, it } from "vitest";
import {
  CARGO_CONTAINER_SIZE_CLASSES,
  cargoContainerSpec,
  cargoFootprintForRotation,
  validateCargoGridPlacement,
  validateCargoTransfer,
  type CargoTransferContainerState,
  type DeckCargoGridBounds,
} from "./cargo-containers";

const DECK_BOUNDS: DeckCargoGridBounds = {
  minX: 0,
  minY: 0,
  maxX: 6,
  maxY: 4,
};

describe("cargoContainerSpec", () => {
  it("resolves all canonical size classes with consistent grid dimensions", () => {
    expect(CARGO_CONTAINER_SIZE_CLASSES).toEqual([
      "cargo-crate-small",
      "cargo-crate-medium",
      "cargo-crate-large",
      "cargo-locker-wall",
    ]);
    for (const sizeClass of CARGO_CONTAINER_SIZE_CLASSES) {
      const spec = cargoContainerSpec(sizeClass);
      expect(spec).toBeDefined();
      expect(spec!.gridWidth * spec!.gridHeight).toBe(spec!.slotCount);
      expect(spec!.maxMassKg).toBeGreaterThan(0);
    }
    expect(cargoContainerSpec("cargo-crate-small")).toMatchObject({
      footprintCellsX: 1,
      footprintCellsY: 1,
      slotCount: 8,
      maxMassKg: 250,
      volumeM3: 0.5,
      mountKind: "floor",
    });
    expect(cargoContainerSpec("cargo-crate-medium")).toMatchObject({
      footprintCellsX: 2,
      footprintCellsY: 1,
      slotCount: 18,
      maxMassKg: 600,
      volumeM3: 1.2,
    });
    expect(cargoContainerSpec("cargo-crate-large")).toMatchObject({
      footprintCellsX: 2,
      footprintCellsY: 2,
      slotCount: 36,
      maxMassKg: 1400,
      volumeM3: 2.8,
    });
    expect(cargoContainerSpec("cargo-locker-wall")).toMatchObject({
      footprintCellsX: 1,
      footprintCellsY: 1,
      slotCount: 12,
      maxMassKg: 300,
      mountKind: "wall",
    });
    expect(cargoContainerSpec("cargo-crate-giant")).toBeUndefined();
  });

  it("rotates 2x1 medium crate footprints on odd quarter turns", () => {
    const medium = cargoContainerSpec("cargo-crate-medium")!;
    expect(cargoFootprintForRotation(medium, 0)).toEqual({
      width: 2,
      height: 1,
    });
    expect(cargoFootprintForRotation(medium, 1)).toEqual({
      width: 1,
      height: 2,
    });
    expect(cargoFootprintForRotation(medium, 2)).toEqual({
      width: 2,
      height: 1,
    });
    expect(cargoFootprintForRotation(medium, 3)).toEqual({
      width: 1,
      height: 2,
    });
    expect(cargoFootprintForRotation(medium, 4)).toBeUndefined();
    expect(cargoFootprintForRotation(medium, -1)).toBeUndefined();
  });
});

describe("validateCargoGridPlacement", () => {
  it("accepts non-overlapping placements within deck bounds and respects rotation", () => {
    const first = validateCargoGridPlacement({
      deckId: "deck-0",
      sizeClass: "cargo-crate-medium",
      x: 0,
      y: 0,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: [],
    });
    expect(first).toEqual({
      ok: true,
      spec: cargoContainerSpec("cargo-crate-medium"),
      footprint: { x: 0, y: 0, width: 2, height: 1 },
    });

    // Rotated 2x1 placed adjacent at x=2, y=0 occupies [2..3) x [0..2)
    const second = validateCargoGridPlacement({
      deckId: "deck-0",
      sizeClass: "cargo-crate-medium",
      x: 2,
      y: 0,
      quarterTurns: 1,
      bounds: DECK_BOUNDS,
      existing: [
        {
          id: "c-1",
          deckId: "deck-0",
          sizeClass: "cargo-crate-medium",
          x: 0,
          y: 0,
          quarterTurns: 0,
        },
      ],
    });
    expect(second.ok).toBe(true);
    if (second.ok)
      expect(second.footprint).toEqual({ x: 2, y: 0, width: 1, height: 2 });
  });

  it("rejects out-of-bounds, invalid size/rotation, and same-deck AABB overlap", () => {
    const oob = validateCargoGridPlacement({
      deckId: "deck-0",
      sizeClass: "cargo-crate-large",
      x: 5,
      y: 3,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: [],
    });
    expect(oob).toMatchObject({ ok: false, code: "out_of_bounds" });

    const overlap = validateCargoGridPlacement({
      deckId: "deck-0",
      sizeClass: "cargo-crate-large",
      x: 1,
      y: 0,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: [
        {
          id: "c-1",
          deckId: "deck-0",
          sizeClass: "cargo-crate-medium",
          x: 0,
          y: 0,
          quarterTurns: 0,
        },
      ],
    });
    expect(overlap).toMatchObject({ ok: false, code: "overlap" });

    // Same coordinates on a different deck do NOT overlap
    const otherDeck = validateCargoGridPlacement({
      deckId: "deck-1",
      sizeClass: "cargo-crate-large",
      x: 1,
      y: 0,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: [
        {
          id: "c-1",
          deckId: "deck-0",
          sizeClass: "cargo-crate-medium",
          x: 0,
          y: 0,
          quarterTurns: 0,
        },
      ],
    });
    expect(otherDeck.ok).toBe(true);

    // Moving/rotating an existing container ignores its own prior footprint
    const selfRotate = validateCargoGridPlacement({
      containerId: "c-1",
      deckId: "deck-0",
      sizeClass: "cargo-crate-medium",
      x: 0,
      y: 0,
      quarterTurns: 1,
      bounds: DECK_BOUNDS,
      existing: [
        {
          id: "c-1",
          deckId: "deck-0",
          sizeClass: "cargo-crate-medium",
          x: 0,
          y: 0,
          quarterTurns: 0,
        },
      ],
    });
    expect(selfRotate.ok).toBe(true);
  });
});

describe("validateCargoTransfer", () => {
  const makeContainer = (
    over: Partial<CargoTransferContainerState> = {},
  ): CargoTransferContainerState => ({
    id: "src",
    kind: "grid",
    width: 4,
    height: 2,
    maxMassKg: 250,
    items: [],
    ...over,
  });

  it("plans full moves, partial splits, and stack merges deterministically", () => {
    const source = makeContainer({
      id: "src",
      items: [
        {
          id: "item-1",
          definitionId: "power-cell",
          x: 0,
          y: 0,
          rotated: false,
          quantity: 10,
          width: 1,
          height: 1,
          unitMassKg: 1.5,
          maxStack: 20,
        },
      ],
    });
    const dest = makeContainer({
      id: "dst",
      items: [
        {
          id: "item-2",
          definitionId: "power-cell",
          x: 0,
          y: 0,
          rotated: false,
          quantity: 6,
          width: 1,
          height: 1,
          unitMassKg: 1.5,
          maxStack: 20,
        },
      ],
    });

    // Partial split to an empty explicit slot
    const split = validateCargoTransfer({
      itemId: "item-1",
      quantity: 4,
      source,
      destination: dest,
      targetX: 2,
      targetY: 0,
      targetRotated: false,
    });
    expect(split).toEqual({
      ok: true,
      mode: "split",
      placement: { x: 2, y: 0, rotated: false },
      remainingSourceQuantity: 6,
      destinationQuantity: 4,
      transferMassKg: 6,
      destinationMassKg: 15,
    });

    // Auto-place merges into compatible stack in destination
    const autoMerge = validateCargoTransfer({
      itemId: "item-1",
      quantity: 10,
      source,
      destination: dest,
    });
    expect(autoMerge).toEqual({
      ok: true,
      mode: "merge-all",
      mergeTargetItemId: "item-2",
      remainingSourceQuantity: 0,
      destinationQuantity: 16,
      transferMassKg: 15,
      destinationMassKg: 24,
    });
  });

  it("enforces mass limits, carry limits, slot capacity, and nested split safety", () => {
    const source = makeContainer({
      id: "src",
      items: [
        {
          id: "heavy",
          definitionId: "ore-crate",
          x: 0,
          y: 0,
          rotated: false,
          quantity: 5,
          width: 2,
          height: 2,
          unitMassKg: 60,
          maxStack: 10,
        },
        {
          id: "pack",
          definitionId: "field-pack",
          x: 2,
          y: 0,
          rotated: false,
          quantity: 2,
          width: 2,
          height: 2,
          unitMassKg: 2,
          nestedMassKg: 8,
          maxStack: 2,
        },
      ],
    });
    const smallDest = makeContainer({
      id: "dst",
      width: 2,
      height: 1,
      maxMassKg: 100,
    });

    expect(
      validateCargoTransfer({
        itemId: "heavy",
        quantity: 2,
        source,
        destination: smallDest,
      }),
    ).toMatchObject({ ok: false, code: "mass_limit_exceeded" });

    expect(
      validateCargoTransfer({
        itemId: "heavy",
        quantity: 1,
        source,
        destination: smallDest,
      }),
    ).toMatchObject({ ok: false, code: "no_slot_capacity" });

    expect(
      validateCargoTransfer({
        itemId: "pack",
        quantity: 1,
        source,
        destination: makeContainer({ id: "dst-big", width: 4, height: 4 }),
      }),
    ).toMatchObject({ ok: false, code: "cannot_split_nested_container" });

    expect(
      validateCargoTransfer({
        itemId: "heavy",
        quantity: 1,
        source,
        destination: makeContainer({ id: "pockets", width: 4, height: 4 }),
        carryCheck: {
          currentCarriedMassKg: 10,
          carryLimitKg: 50,
          sourceCarried: false,
          destinationCarried: true,
        },
      }),
    ).toMatchObject({ ok: false, code: "carry_limit_exceeded" });
  });
});
