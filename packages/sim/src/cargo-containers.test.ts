import { describe, expect, it } from "vitest";
import {
  CARGO_CONTAINER_SIZE_CLASSES,
  CARGO_GRID_STEP_M,
  CARGO_STANDING_OFFSET_M,
  DEFAULT_DECK_CLEAR_HEIGHT_M,
  cargoContainerSpec,
  cargoFootprintForRotation,
  findStackedCargoAbove,
  hasClearDeckSightline,
  isCargoGridSnap,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
  validateCargoGridPlacement,
  validateCargoTransfer,
  type CargoTransferContainerState,
  type DeckCargoGridBounds,
  type PlacedCargoFootprint,
} from "./cargo-containers";
import type { DeckCollisionFrame } from "./construction-collision";

const DECK_BOUNDS: DeckCargoGridBounds = {
  minX: 0,
  minY: 0,
  maxX: 6,
  maxY: 4,
};

describe("cargoContainerSpec", () => {
  it("resolves all canonical size classes with exact XYZ dimensions and grid invariants", () => {
    expect(CARGO_GRID_STEP_M).toBe(0.5);
    expect(CARGO_CONTAINER_SIZE_CLASSES).toEqual([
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
    ]);
    for (const sizeClass of CARGO_CONTAINER_SIZE_CLASSES) {
      const spec = cargoContainerSpec(sizeClass);
      expect(spec).toBeDefined();
      expect(spec!.gridWidth * spec!.gridHeight).toBe(spec!.slotCount);
      expect(spec!.maxMassKg).toBeGreaterThan(0);
      expect(isCargoGridSnap(spec!.footprintCellsX)).toBe(true);
      expect(isCargoGridSnap(spec!.footprintCellsY)).toBe(true);
      expect(spec!.heightM).toBeGreaterThan(0);
    }
    const expectedDims: Record<string, [number, number, number, boolean]> = {
      "cargo-crate-quarter": [0.5, 0.5, 0.5, true],
      "cargo-crate-half": [1, 0.5, 0.5, true],
      "cargo-crate-flat": [1, 1, 0.5, true],
      "cargo-crate-long": [2, 0.5, 0.5, true],
      "cargo-crate-small": [1, 1, 1, true],
      "cargo-crate-tall": [1, 1, 1.5, true],
      "cargo-crate-medium": [2, 1, 1, true],
      "cargo-crate-large": [2, 2, 1.5, true],
      "cargo-tank-half": [1, 0.5, 1, true],
      "cargo-tank-small": [1, 1, 1, true],
      "cargo-tank-medium": [2, 1, 1, true],
      "cargo-tank-large": [2, 2, 1.5, true],
      "cargo-locker-wall": [1, 1, 1.75, false],
    };
    for (const [id, [x, y, z, stackable]] of Object.entries(expectedDims)) {
      const spec = cargoContainerSpec(id)!;
      expect([
        spec.footprintCellsX,
        spec.footprintCellsY,
        spec.heightM,
        spec.stackable,
      ]).toEqual([x, y, z, stackable]);
    }
    expect(cargoContainerSpec("cargo-crate-small")).toMatchObject({
      footprintCellsX: 1,
      footprintCellsY: 1,
      heightM: 1,
      slotCount: 8,
      maxMassKg: 250,
      volumeM3: 0.5,
      mountKind: "floor",
      freightKind: "dry",
    });
    expect(cargoContainerSpec("cargo-crate-medium")).toMatchObject({
      footprintCellsX: 2,
      footprintCellsY: 1,
      heightM: 1,
      slotCount: 18,
      maxMassKg: 600,
      volumeM3: 1.2,
    });
    expect(cargoContainerSpec("cargo-crate-large")).toMatchObject({
      footprintCellsX: 2,
      footprintCellsY: 2,
      heightM: 1.5,
      slotCount: 36,
      maxMassKg: 1400,
      volumeM3: 2.8,
    });
    expect(cargoContainerSpec("cargo-tank-medium")).toMatchObject({
      footprintCellsX: 2,
      footprintCellsY: 1,
      heightM: 1,
      freightKind: "sealed-fluid",
      stackable: true,
    });
    expect(cargoContainerSpec("cargo-locker-wall")).toMatchObject({
      footprintCellsX: 1,
      footprintCellsY: 1,
      slotCount: 12,
      maxMassKg: 300,
      mountKind: "wall",
      freightKind: "locker",
      stackable: false,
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
      baseZM: 0,
      supportingIds: [],
      footprint: { x: 0, y: 0, width: 2, height: 1, baseZM: 0, heightM: 1 },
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
          baseZM: 0,
        },
      ],
    });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.baseZM).toBe(0);
      expect(second.footprint).toEqual({
        x: 2,
        y: 0,
        width: 1,
        height: 2,
        baseZM: 0,
        heightM: 1,
      });
    }
  });

  it("rejects out-of-bounds, off-snap coordinates, invalid size/rotation, and unsupported partial overlap", () => {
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

    const offSnap = validateCargoGridPlacement({
      deckId: "deck-0",
      sizeClass: "cargo-crate-quarter",
      x: 0.25,
      y: 0,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: [],
    });
    expect(offSnap).toMatchObject({ ok: false, code: "invalid_coordinates" });

    const partialOverlap = validateCargoGridPlacement({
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
          baseZM: 0,
        },
      ],
    });
    expect(partialOverlap).toMatchObject({
      ok: false,
      code: "unsupported_stack",
    });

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
          baseZM: 0,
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
          baseZM: 0,
        },
      ],
    });
    expect(selfRotate.ok).toBe(true);
  });

  it("supports exact 0.5 m snap, mixed-crate full level stacking, ceiling checks, wall-locker exclusion, and support lock (#225)", () => {
    // Place one half crate (1x0.5x0.5) at (0.5, 0.5) and two quarter crates (0.5x0.5x0.5) at (0.5, 1.0) & (1.0, 1.0)
    // Together they form a complete level 1x1 platform at z = 0.5 m over [0.5..1.5) x [0.5..1.5).
    const baseMixed: PlacedCargoFootprint[] = [
      {
        id: "h-1",
        deckId: "deck-0",
        sizeClass: "cargo-crate-half",
        x: 0.5,
        y: 0.5,
        quarterTurns: 0,
        baseZM: 0,
      },
      {
        id: "q-1",
        deckId: "deck-0",
        sizeClass: "cargo-crate-quarter",
        x: 0.5,
        y: 1.0,
        quarterTurns: 0,
        baseZM: 0,
      },
      {
        id: "q-2",
        deckId: "deck-0",
        sizeClass: "cargo-crate-quarter",
        x: 1.0,
        y: 1.0,
        quarterTurns: 0,
        baseZM: 0,
      },
    ];

    // Small framed sealed-fluid tank (1x1x1) automatically lands atop the mixed level surface at baseZM = 0.5.
    const stackedTank = validateCargoGridPlacement({
      deckId: "deck-0",
      sizeClass: "cargo-tank-small",
      x: 0.5,
      y: 0.5,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: baseMixed,
    });
    expect(stackedTank.ok).toBe(true);
    if (stackedTank.ok) {
      expect(stackedTank.baseZM).toBe(0.5);
      expect(stackedTank.supportingIds).toEqual(["h-1", "q-1", "q-2"]);
      expect(stackedTank.footprint).toEqual({
        x: 0.5,
        y: 0.5,
        width: 1,
        height: 1,
        baseZM: 0.5,
        heightM: 1,
      });
    }

    const withTank: PlacedCargoFootprint[] = [
      ...baseMixed,
      {
        id: "t-1",
        deckId: "deck-0",
        sizeClass: "cargo-tank-small",
        x: 0.5,
        y: 0.5,
        quarterTurns: 0,
        baseZM: 0.5,
      },
    ];

    // Moving any supporting crate while t-1 rests above it is refused.
    expect(findStackedCargoAbove("q-1", withTank)).toEqual(["t-1"]);
    const moveSupport = validateCargoGridPlacement({
      containerId: "q-1",
      deckId: "deck-0",
      sizeClass: "cargo-crate-quarter",
      x: 3,
      y: 0,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: withTank,
    });
    expect(moveSupport).toMatchObject({ ok: false, code: "supporting_cargo" });

    // Third tier: flat crate (0.5 m) atop t-1 (top 1.5 m) -> baseZM = 1.5, top 2.0 <= 2.8125 m succeeds!
    const tier3 = validateCargoGridPlacement({
      deckId: "deck-0",
      sizeClass: "cargo-crate-flat",
      x: 0.5,
      y: 0.5,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: withTank,
    });
    expect(tier3.ok).toBe(true);
    if (tier3.ok) expect(tier3.baseZM).toBe(1.5);

    // Tall crate (1.5 m) atop t-1 (top 1.5 m) -> top 3.0 m > DEFAULT_DECK_CLEAR_HEIGHT_M (2.8125 m) -> ceiling_exceeded!
    const overCeiling = validateCargoGridPlacement({
      deckId: "deck-0",
      sizeClass: "cargo-crate-tall",
      x: 0.5,
      y: 0.5,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: withTank,
    });
    expect(overCeiling).toMatchObject({ ok: false, code: "ceiling_exceeded" });
    expect(DEFAULT_DECK_CLEAR_HEIGHT_M).toBeCloseTo(2.8125, 6);

    // Uneven support heights (flat 0.5 m beside small 1.0 m) cannot support a 2x1 medium crate.
    const uneven = validateCargoGridPlacement({
      deckId: "deck-0",
      sizeClass: "cargo-crate-medium",
      x: 0,
      y: 0,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: [
        {
          id: "flat-1",
          deckId: "deck-0",
          sizeClass: "cargo-crate-flat",
          x: 0,
          y: 0,
          quarterTurns: 0,
          baseZM: 0,
        },
        {
          id: "small-1",
          deckId: "deck-0",
          sizeClass: "cargo-crate-small",
          x: 1,
          y: 0,
          quarterTurns: 0,
          baseZM: 0,
        },
      ],
    });
    expect(uneven).toMatchObject({ ok: false, code: "unsupported_stack" });

    // Wall locker excluded: cannot stack a wall locker atop crates, nor stack crates atop a wall locker.
    const lockerOnCrate = validateCargoGridPlacement({
      deckId: "deck-0",
      sizeClass: "cargo-locker-wall",
      x: 0.5,
      y: 0.5,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: baseMixed,
    });
    expect(lockerOnCrate).toMatchObject({ ok: false, code: "overlap" });

    const crateOnLocker = validateCargoGridPlacement({
      deckId: "deck-0",
      sizeClass: "cargo-crate-flat",
      x: 0,
      y: 0,
      quarterTurns: 0,
      bounds: DECK_BOUNDS,
      existing: [
        {
          id: "locker-1",
          deckId: "deck-0",
          sizeClass: "cargo-locker-wall",
          x: 0,
          y: 0,
          quarterTurns: 0,
          baseZM: 0,
        },
      ],
    });
    expect(crateOnLocker).toMatchObject({ ok: false, code: "overlap" });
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
