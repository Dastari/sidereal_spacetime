import { describe, expect, it } from "vitest";
import {
  CARGO_CONTAINER_SIZE_CLASSES,
  CARGO_STANDING_OFFSET_M,
  cargoContainerSpec,
  cargoFootprintForRotation,
  hasClearDeckSightline,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
  validateCargoGridPlacement,
  validateCargoTransfer,
  type CargoTransferContainerState,
  type DeckCargoGridBounds,
} from "./cargo-containers";
import type { DeckCollisionFrame } from "./construction-collision";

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

  it("projects room-grid footprints into ship-local coordinates with prefabOrigin and orientation", () => {
    const projected = projectCargoFootprintToShipLocal({
      x: 12,
      y: 5,
      width: 2,
      height: 1,
      quarterTurns: 0,
      prefabOriginM: [10, 4],
    });
    expect(projected.centreM).toEqual([-1.5, 3]);
    expect(projected.cellPolygonM).toEqual([
      [-1, 2],
      [-1, 4],
      [-2, 4],
      [-2, 2],
    ]);
    expect(projected.polygonM).toEqual([
      [-1.08, 2.08],
      [-1.08, 3.92],
      [-1.92, 3.92],
      [-1.92, 2.08],
    ]);
    expect(projected.approachesM[0]).toEqual([-1.5, 4.37]);

    const rotated = projectCargoFootprintToShipLocal({
      x: 12,
      y: 5,
      width: 2,
      height: 1,
      quarterTurns: 1,
      prefabOriginM: [10, 4],
    });
    expect(rotated.approachesM[0]).toEqual([-2.37, 3]);
  });

  it("validates deck floor coverage, furnishings/walls/openings, crew clearance, and standing approach", () => {
    const frame: DeckCollisionFrame = {
      shipId: "ship-1",
      deckId: "deck-0",
      fingerprint: "fp",
      elevationM: 0,
      floors: [
        [
          [-4, -4],
          [4, -4],
          [4, 4],
          [-4, 4],
        ],
      ],
      obstacles: [
        {
          id: "prefab-socket:bench-1",
          definitionId: "bench",
          vertices: [
            [1, 1],
            [2, 1],
            [2, 2],
            [1, 2],
          ],
        },
      ],
      segments: [
        { id: "wall-n", a: [-4, 4], b: [4, 4], halfWidthM: 0.0625 },
        { id: "wall-s", a: [-4, -4], b: [4, -4], halfWidthM: 0.0625 },
        { id: "wall-e", a: [4, -4], b: [4, 4], halfWidthM: 0.0625 },
        { id: "wall-w", a: [-4, -4], b: [-4, 4], halfWidthM: 0.0625 },
      ],
    };

    const clearProj = projectCargoFootprintToShipLocal({
      x: -2,
      y: -2,
      width: 1,
      height: 1,
      quarterTurns: 0,
    });
    const ok = validateCargoDeckPlacement({
      cellPolygonM: clearProj.cellPolygonM,
      polygonM: clearProj.polygonM,
      approachesM: clearProj.approachesM,
      frame,
      supportHeightM: CARGO_STANDING_OFFSET_M,
      crewPositionsM: [[-3, -3]],
    });
    expect(ok).toEqual({
      ok: true,
      accessPointM: [-0.63, -1.5, CARGO_STANDING_OFFSET_M],
    });

    const voidProj = projectCargoFootprintToShipLocal({
      x: 3,
      y: 0,
      width: 2,
      height: 1,
      quarterTurns: 0,
    });
    expect(
      validateCargoDeckPlacement({
        cellPolygonM: voidProj.cellPolygonM,
        polygonM: voidProj.polygonM,
        approachesM: voidProj.approachesM,
        frame,
        supportHeightM: CARGO_STANDING_OFFSET_M,
      }),
    ).toMatchObject({ ok: false, code: "unsupported_floor" });

    const furnProj = projectCargoFootprintToShipLocal({
      x: 1,
      y: 1,
      width: 1,
      height: 1,
      quarterTurns: 0,
    });
    expect(
      validateCargoDeckPlacement({
        polygonM: furnProj.polygonM,
        approachesM: furnProj.approachesM,
        frame,
        supportHeightM: CARGO_STANDING_OFFSET_M,
      }),
    ).toMatchObject({ ok: false, code: "obstacle_collision" });

    expect(
      validateCargoDeckPlacement({
        polygonM: clearProj.polygonM,
        approachesM: clearProj.approachesM,
        frame,
        supportHeightM: CARGO_STANDING_OFFSET_M,
        protectedSegments: [
          {
            id: "opening:airlock",
            a: [-2, -1.5],
            b: [-1, -1.5],
            halfWidthM: 0.25,
          },
        ],
      }),
    ).toMatchObject({ ok: false, code: "wall_collision" });

    expect(
      validateCargoDeckPlacement({
        polygonM: clearProj.polygonM,
        approachesM: clearProj.approachesM,
        frame,
        supportHeightM: CARGO_STANDING_OFFSET_M,
        crewPositionsM: [[-1.5, -1.5]],
      }),
    ).toMatchObject({ ok: false, code: "crew_blocked" });

    expect(hasClearDeckSightline(frame, [0, 1.5], [3, 1.5])).toBe(false);
    expect(hasClearDeckSightline(frame, [-3, -3], [0, -3])).toBe(true);
  });
});
