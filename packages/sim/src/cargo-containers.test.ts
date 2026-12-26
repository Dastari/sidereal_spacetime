import { allocateStock } from "@sidereal/content/material-stock";
import { describe, expect, it } from "vitest";
import {
  CARGO_CONTAINER_SIZE_CLASSES,
  CARGO_GRID_STEP_M,
  CARGO_STANDING_OFFSET_M,
  DEFAULT_DECK_CLEAR_HEIGHT_M,
  PREFAB_DECK_CLEAR_HEIGHT_M,
  cargoContainerSpec,
  cargoFootprintForRotation,
  crateNames,
  effectiveDeckClearHeightM,
  findStackedCargoAbove,
  findStackedCargoBelow,
  hasClearCargoApproachToFootprint,
  hasClearDeckSightline,
  isCargoGridSnap,
  pointToPolygonDistance,
  projectCargoFootprintToShipLocal,
  validateCargoDeckPlacement,
  validateCargoGridPlacement,
  validateCargoTransfer,
  verticallyDisjointCargoObstacleIds,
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
      slotCount: 32,
      maxMassKg: 600,
      volumeM3: 1,
      mountKind: "floor",
      freightKind: "dry",
    });
    expect(cargoContainerSpec("cargo-crate-medium")).toMatchObject({
      footprintCellsX: 2,
      footprintCellsY: 1,
      heightM: 1,
      slotCount: 64,
      maxMassKg: 1200,
      volumeM3: 2,
    });
    expect(cargoContainerSpec("cargo-crate-large")).toMatchObject({
      footprintCellsX: 2,
      footprintCellsY: 2,
      heightM: 1.5,
      slotCount: 192,
      maxMassKg: 3600,
      volumeM3: 6,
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
    expect(findStackedCargoBelow("q-1", withTank)).toEqual([]);
    expect(findStackedCargoBelow("t-1", withTank)).toContain("q-1");
    // Down to the deck, not only the next one.
    const tower = [0, 1, 2].map((baseZM) => ({
      id: `s-${baseZM}`,
      deckId: "deck-0",
      sizeClass: "cargo-crate-small",
      x: 5,
      y: 5,
      quarterTurns: 0,
      baseZM,
    }));
    expect(findStackedCargoBelow("s-2", tower)).toEqual(["s-0", "s-1"]);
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
    expect(overCeiling).toMatchObject({
      ok: false,
      code: "ceiling_exceeded",
      previewBaseZM: 1.5,
    });
    expect(DEFAULT_DECK_CLEAR_HEIGHT_M).toBeCloseTo(2.8125, 6);
    expect(PREFAB_DECK_CLEAR_HEIGHT_M).toBeCloseTo(2.3125, 6);
    expect(effectiveDeckClearHeightM(3.0, true)).toBeCloseTo(2.3125, 6);
    expect(effectiveDeckClearHeightM(3.0, false)).toBeCloseTo(2.8125, 6);

    // #736: On a prefab ship (2.3125 m clear height), stacking 1.0 m atop 1.5 m (2.5 m) exceeds the walls.
    const prefabBase = [
      {
        id: "tall-1",
        deckId: "deck-0",
        sizeClass: "cargo-crate-tall" as const,
        x: 0.5,
        y: 0.5,
        baseZM: 0,
        quarterTurns: 0,
      },
    ];
    expect(
      validateCargoGridPlacement({
        deckId: "deck-0",
        sizeClass: "cargo-crate-small",
        x: 0.5,
        y: 0.5,
        quarterTurns: 0,
        bounds: DECK_BOUNDS,
        existing: prefabBase,
        deckClearHeightM: effectiveDeckClearHeightM(3.0, true),
      }),
    ).toMatchObject({ ok: false, code: "ceiling_exceeded" });
    // Stacking a 0.5 m flat crate atop the 1.5 m tall crate (2.0 m <= 2.3125 m) still fits.
    expect(
      validateCargoGridPlacement({
        deckId: "deck-0",
        sizeClass: "cargo-crate-flat",
        x: 0.5,
        y: 0.5,
        quarterTurns: 0,
        bounds: DECK_BOUNDS,
        existing: prefabBase,
        deckClearHeightM: effectiveDeckClearHeightM(3.0, true),
      }),
    ).toMatchObject({ ok: true, baseZM: 1.5 });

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
    expect(uneven).toMatchObject({
      ok: false,
      code: "unsupported_stack",
      previewBaseZM: 1,
    });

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

    // Old stock has no grade. G2 must get its own cell and an explicit merge must fail.
    const incoming = {
      ...source,
      items: source.items.map((item) => ({
        ...item,
        definitionId: "iron-ingot",
        grade: 2,
      })),
    };
    const old = {
      ...dest,
      items: dest.items.map((item) => ({
        ...item,
        definitionId: "iron-ingot",
      })),
    };
    const move = {
      source: incoming,
      destination: old,
      itemId: "item-1",
      quantity: 4,
    };
    expect(validateCargoTransfer(move)).toMatchObject({
      ok: true,
      mode: "split",
    });
    expect(
      validateCargoTransfer({
        ...move,
        targetX: 0,
        targetY: 0,
        targetRotated: false,
      }),
    ).toMatchObject({ ok: false });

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

  it("enforces footprint distance, bulkhead separation, and elevation-aware stacked approach obstruction (#225)", () => {
    // Two rooms separated by a solid bulkhead wall at x = 0: West [-4..0], East [0..4].
    const partitionedFrame: DeckCollisionFrame = {
      shipId: "ship-1",
      deckId: "deck-0",
      fingerprint: "fp-partitioned",
      elevationM: 0,
      floors: [
        [
          [-4, -4],
          [4, -4],
          [4, 4],
          [-4, 4],
        ],
      ],
      obstacles: [],
      segments: [
        { id: "wall-n", a: [-4, 4], b: [4, 4], halfWidthM: 0.0625 },
        { id: "wall-s", a: [-4, -4], b: [4, -4], halfWidthM: 0.0625 },
        { id: "wall-e", a: [4, -4], b: [4, 4], halfWidthM: 0.0625 },
        { id: "wall-w", a: [-4, -4], b: [-4, 4], halfWidthM: 0.0625 },
        { id: "bulkhead-mid", a: [0, -4], b: [0, 4], halfWidthM: 0.0625 },
      ],
    };

    // Place a 1x1 crate in West room flush against bulkhead x = 0: [-1..0] x [-0.5..0.5], facing +X (into bulkhead).
    const againstWall = projectCargoFootprintToShipLocal({
      x: -1,
      y: -0.5,
      width: 1,
      height: 1,
      quarterTurns: 0,
    });
    expect(pointToPolygonDistance([-0.5, 0], againstWall.polygonM)).toBe(0);
    expect(pointToPolygonDistance([1.5, 0], againstWall.polygonM)).toBeCloseTo(
      1.58,
      6,
    );
    expect(pointToPolygonDistance([2.0, 0], againstWall.polygonM)).toBeCloseTo(
      2.08,
      6,
    );

    // An approach point in East room (+0.37, 0) is separated from the crate by bulkhead-mid -> rejected!
    expect(
      hasClearCargoApproachToFootprint(
        partitionedFrame,
        [0.37, 0],
        againstWall.centreM,
        ["ship-cargo:wall-crate"],
      ),
    ).toBe(false);
    // validateCargoDeckPlacement must NEVER choose an approach across bulkhead-mid; it picks West room side (x < 0).
    const wallResult = validateCargoDeckPlacement({
      containerId: "wall-crate",
      cellPolygonM: againstWall.cellPolygonM,
      polygonM: againstWall.polygonM,
      approachesM: againstWall.approachesM,
      frame: partitionedFrame,
      supportHeightM: CARGO_STANDING_OFFSET_M,
    });
    expect(wallResult.ok).toBe(true);
    if (wallResult.ok) {
      expect(wallResult.accessPointM[0]).toBeLessThan(0);
    }

    // Stacked quarter crate (0.5x0.5x0.5) centered on top of a 2x2x1.5 large base crate at [0.5..2.5] x [0.5..2.5].
    const largeProj = projectCargoFootprintToShipLocal({
      x: 0.5,
      y: 0.5,
      width: 2,
      height: 2,
      quarterTurns: 0,
    });
    const basePoly = largeProj.polygonM.map(
      ([px, py]) => [px, py] as [number, number],
    );
    const stackedFrame: DeckCollisionFrame = {
      ...partitionedFrame,
      obstacles: [
        {
          id: "ship-cargo:large-base",
          definitionId: "cargo-container:cargo-crate-large",
          vertices: basePoly,
        },
      ],
      segments: [
        ...partitionedFrame.segments,
        ...basePoly.map((a, i) => ({
          id: `ship-cargo:large-base:${i}`,
          a,
          b: basePoly[(i + 1) % basePoly.length]!,
          halfWidthM: 0,
        })),
      ],
    };
    const topQuarter = projectCargoFootprintToShipLocal({
      x: 1.0,
      y: 1.0,
      width: 0.5,
      height: 0.5,
      quarterTurns: 0,
    });
    const disjoint = verticallyDisjointCargoObstacleIds({
      containerId: "top-q",
      deckId: "deck-0",
      baseZM: 1.5,
      heightM: 0.5,
      existing: [
        {
          id: "large-base",
          deckId: "deck-0",
          sizeClass: "cargo-crate-large",
          baseZM: 0,
        },
      ],
    });
    expect(disjoint).toEqual(["ship-cargo:top-q", "ship-cargo:large-base"]);

    // Approach outside the 2x2 base crate reaches over the vertically-disjoint base crate cleanly.
    const stackedPlacement = validateCargoDeckPlacement({
      containerId: "top-q",
      ignoreObstacleIds: disjoint,
      cellPolygonM: topQuarter.cellPolygonM,
      polygonM: topQuarter.polygonM,
      approachesM: topQuarter.approachesM,
      frame: stackedFrame,
      supportHeightM: CARGO_STANDING_OFFSET_M,
    });
    expect(stackedPlacement.ok).toBe(true);
    if (stackedPlacement.ok) {
      // Approach must lie on clear East room floor outside the 2x2 base crate and within reachM of the quarter crate.
      expect(stackedPlacement.accessPointM[0]).toBeGreaterThan(0);
      expect(
        pointToPolygonDistance(
          [stackedPlacement.accessPointM[0], stackedPlacement.accessPointM[1]],
          topQuarter.polygonM,
        ),
      ).toBeLessThanOrEqual(1.8);
    }
  });
});

describe("crate names (#692)", () => {
  const crate = (id: string, label: string, shipId = "ship") => ({
    id,
    shipId,
    label,
  });
  const named = (rows: ReturnType<typeof crate>[]) =>
    Object.fromEntries(crateNames(rows));
  it("numbers crates of one ship that share a label, in any order of rows", () => {
    const rows = [
      crate("c", "Parts"),
      crate("a", "Parts"),
      crate("b", "Fuel"),
      crate("d", "Parts", "other"),
    ];
    const names = { a: "Parts", b: "Fuel", c: "Parts 2", d: "Parts" };
    expect(named(rows)).toEqual(names);
    expect(named(rows.reverse())).toEqual(names);
  });
  it("skips a number that is already a label", () => {
    expect(
      named([crate("a", "Parts"), crate("b", "Parts"), crate("c", "Parts 2")]),
    ).toEqual({ a: "Parts", b: "Parts 3", c: "Parts 2" });
  });
});

it("protects higher grades until accepted and reserves the strictest bill first", () => {
  const held = { "iron-ingot": 2, "iron-ingot#G2": 5, "iron-ingot#G3": 4 };
  const bill = { "iron-ingot": 5, "iron-ingot#G2": 3 };
  expect(allocateStock(held, bill, false)).toEqual({
    used: { "iron-ingot": 2, "iron-ingot#G2": 3 },
    missing: { "iron-ingot": 3 },
  });
  expect(allocateStock(held, bill, true)).toEqual({
    used: { "iron-ingot": 2, "iron-ingot#G2": 5, "iron-ingot#G3": 1 },
    missing: {},
  });
});
