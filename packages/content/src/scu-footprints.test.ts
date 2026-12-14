import { describe, expect, test } from "vitest";
import shipComponentsJson from "./ship-components.v1.json";
import {
  validateShipComponentCatalog,
  type ShipComponentCatalog,
} from "./ship-components";
import { prefabSpecFromComponent } from "./ship-prefab-components";
import {
  SCU_CELL_M,
  SCU_QUARTER_CELL_M,
  SCU_SUBCELLS_PER_METER,
  decomposeScuFootprintToCenterFixtures,
  doorScuFootprint,
  faceNormalFromQuarterTurns,
  hShapeScuFootprint,
  isOriginOnScuGrid,
  isRotationAllowed,
  lShapeScuFootprint,
  mergeSubCellsToRectsM,
  normalizeScuFootprintMask,
  placeScuFootprint,
  placeScuFootprintFromCenter,
  quarterTurnsFromFaceNormal,
  quarterTurnsFromYawRad,
  readScuFootprintMask,
  rectScuFootprint,
  resolveScuQuarterTurns,
  rotateScuFootprint,
  scuCellArea,
  scuCellEdgeM,
  scuCenterFromOrigin,
  scuEnclosingSizeM,
  scuFootprintFromAscii,
  scuFootprintMasksEqual,
  scuOriginFromCenter,
  scuPlacementsOverlap,
  scuSnappedCenterM,
  snapCoordinateToScu,
  snapPointToScuGrid,
  snapScuPlacementOrigin,
  yawRadFromQuarterTurns,
} from "./scu-footprints";

describe("modular SCU footprints (content schema & geometry)", () => {
  test("SCU grid constants and scale areas match 1 SCU = 1x1m and confirmed ¼ SCU = 0.5x0.5m", () => {
    expect(SCU_CELL_M).toBe(1);
    expect(SCU_QUARTER_CELL_M).toBe(0.5);
    expect(SCU_SUBCELLS_PER_METER).toBe(2);
    expect(scuCellEdgeM("1")).toBe(1);
    expect(scuCellEdgeM("0.25")).toBe(0.5);
    expect(scuCellArea("1")).toBe(1);
    expect(scuCellArea("0.25")).toBe(0.25);
  });

  test("L-shape and H-shape presets produce exact masks, SCU areas and minimal convex rects", () => {
    const lMask = lShapeScuFootprint(3, 2, {
      id: "bench.l.3x2",
      category: "furniture",
      scale: "1",
    });
    const lNorm = normalizeScuFootprintMask(lMask);
    expect(lNorm.boundsCells).toEqual([3, 2]);
    expect(lNorm.boundsM).toEqual([3, 2]);
    expect(lNorm.occupiedScu).toBe(4);
    expect(lNorm.connected).toBe(true);

    const lPlaced = placeScuFootprint(lMask, [2, 1], 0);
    expect(lPlaced.occupiedRectsM).toHaveLength(2);
    expect(lPlaced.aabbM).toEqual([2, 1, 5, 3]);

    const hMask = hShapeScuFootprint(3, 3, {
      id: "reactor.h.3x3",
      category: "component",
      scale: "1",
    });
    const hNorm = normalizeScuFootprintMask(hMask);
    expect(hNorm.boundsCells).toEqual([3, 3]);
    expect(hNorm.occupiedScu).toBe(7);
    expect(hNorm.connected).toBe(true);

    const hPlaced0 = placeScuFootprint(hMask, [0, 0], 0);
    expect(hPlaced0.occupiedRectsM).toHaveLength(3);
    const hPlaced1 = placeScuFootprint(hMask, [0, 0], 1);
    expect(hPlaced1.occupiedRectsM).toHaveLength(3);
  });

  test("ASCII mask builder matches L/H presets and supports clearance markers", () => {
    const asciiL = scuFootprintFromAscii(["#c.", "###"], {
      id: "console.l",
      category: "component",
      scale: "1",
    });
    expect(asciiL.cells).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
      [2, 0],
    ]);
    expect(asciiL.clearanceCells).toEqual([[1, 1]]);
    expect(normalizeScuFootprintMask(asciiL).clearanceScu).toBe(1);

    const asciiH = scuFootprintFromAscii(["#.#", "###", "#.#"], {
      category: "component",
      scale: "0.25",
    });
    expect(asciiH.cells).toEqual(
      hShapeScuFootprint(3, 3, { category: "component", scale: "0.25" }).cells,
    );
    expect(normalizeScuFootprintMask(asciiH).occupiedScu).toBe(1.75);
  });

  test("CCW quarter-turn rotations transform occupied and clearance cells rigidly", () => {
    const mask = scuFootprintFromAscii(["#..", "###", ".c."], {
      id: "desk.l",
      category: "furniture",
      scale: "1",
    });
    // Occupied cells shifted to min [0,0], clearance shifted below occupied row (y = -1).
    expect(mask.cells).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
      [2, 0],
    ]);
    expect(mask.clearanceCells).toEqual([[1, -1]]);

    let cur = mask;
    for (let i = 0; i < 4; i++) {
      cur = rotateScuFootprint(cur, 1);
    }
    expect(cur.cells).toEqual(mask.cells);
    expect(cur.clearanceCells).toEqual(mask.clearanceCells);

    // 90° CCW: (x, y) -> (h - 1 - y, x) with h = 2 -> clearance (1, -1) -> (2, 1)
    const rot1 = rotateScuFootprint(mask, 1);
    expect(rot1.clearanceCells).toEqual([[2, 1]]);

    expect(quarterTurnsFromFaceNormal("fore")).toBe(0);
    expect(quarterTurnsFromFaceNormal("port")).toBe(1);
    expect(quarterTurnsFromFaceNormal("aft")).toBe(2);
    expect(quarterTurnsFromFaceNormal("starboard")).toBe(3);
    expect(faceNormalFromQuarterTurns(2)).toBe("aft");
    expect(quarterTurnsFromYawRad(yawRadFromQuarterTurns(3))).toBe(3);
    expect(quarterTurnsFromYawRad(0.35)).toBeNull();
  });

  test("interlocking L-shapes and 0.25 SCU items in H alcoves do not collide despite overlapping AABBs", () => {
    const lShape = lShapeScuFootprint(3, 2, {
      category: "furniture",
      scale: "1",
    });
    // L1 at [0,0] qt=0 occupies (0,0),(1,0),(2,0),(0,1); concave pocket is (1,1),(2,1).
    const l1 = placeScuFootprint(lShape, [0, 0], 0);
    // L2 rotated 180° at [1,1] occupies (1,2),(2,2),(3,2),(3,1) -> shift to [0,1] occupies (2,1),(0,2),(1,2),(2,2)!
    // Even tighter: 2x2 L-shape at [0,0] qt=0 occupies (0,0),(1,0),(0,1); pocket at (1,1).
    // Second 2x2 L-shape at [0,0] qt=2 occupies (1,0),(0,1),(1,1) -> overlaps.
    // At [1,0] qt=2: occupies (2,0),(1,1),(2,1) -> ZERO overlap with L1 while AABBs overlap on [1..2, 0..2]!
    const smallL = lShapeScuFootprint(2, 2, {
      category: "furniture",
      scale: "1",
    });
    const a = placeScuFootprint(smallL, [0, 0], 0);
    const b = placeScuFootprint(smallL, [1, 0], 2);
    const nested = scuPlacementsOverlap(a, b);
    expect(nested.occupiedOverlap).toBe(false);
    expect(nested.collides).toBe(false);
    expect(l1.occupiedScu).toBe(4);

    // 0.25 SCU stool tucked inside the top alcove of a 1 SCU H-shape (3x3 at [0,0], alcove is [1..2, 2..3])
    const h = placeScuFootprint(
      hShapeScuFootprint(3, 3, { category: "component", scale: "1" }),
      [0, 0],
      0,
    );
    const quarterStool = rectScuFootprint(1, 1, {
      category: "furniture",
      scale: "0.25",
    });
    const stoolInAlcove = placeScuFootprint(quarterStool, [1.5, 2.5], 0);
    expect(scuPlacementsOverlap(h, stoolInAlcove).collides).toBe(false);

    // Shifting 0.5 m left into the H-shape's left column collides on exact sub-cell
    const stoolInColumn = placeScuFootprint(quarterStool, [0.5, 2.5], 0);
    const hit = scuPlacementsOverlap(h, stoolInColumn);
    expect(hit.occupiedOverlap).toBe(true);
    expect(hit.collides).toBe(true);
    expect(hit.overlappingSubCells).toEqual([[1, 5]]);
  });

  test("door footprints carry bilateral clearance cells that detect approach obstruction", () => {
    const door = doorScuFootprint(2, { id: "door.std", scale: "1" });
    const placedDoor = placeScuFootprint(door, [4, 2], 0);
    expect(placedDoor.occupiedScu).toBe(2);
    expect(placedDoor.clearanceScu).toBe(4);

    const crateInApproach = placeScuFootprint(
      rectScuFootprint(1, 1, { category: "cargo", scale: "1" }),
      [4, 1],
      0,
    );
    const blocked = scuPlacementsOverlap(placedDoor, crateInApproach);
    expect(blocked.occupiedOverlap).toBe(false);
    expect(blocked.clearanceConflict).toBe(true);
    expect(blocked.collides).toBe(true);
    expect(
      scuPlacementsOverlap(placedDoor, crateInApproach, {
        includeClearance: false,
      }).collides,
    ).toBe(false);
  });

  test("snapping helpers respect full 1 SCU, provisional 0.25 SCU and centered modes", () => {
    expect(snapCoordinateToScu(-0.0001, 0.5)).toBe(0);
    expect(snapPointToScuGrid([2.4, 3.6], "1")).toEqual([2, 4]);
    expect(snapPointToScuGrid([2.3, 3.7], "0.25")).toEqual([2.5, 3.5]);

    const l = lShapeScuFootprint(3, 2, { category: "furniture", scale: "1" });
    expect(snapScuPlacementOrigin([5.2, 4.1], l, 0, "center-full")).toEqual([
      4, 3,
    ]);
    expect(snapScuPlacementOrigin([5.2, 4.1], l, 0, "center-quarter")).toEqual([
      3.5, 3,
    ]);
    expect(isOriginOnScuGrid([3, 4], "1", "full")).toBe(true);
    expect(isOriginOnScuGrid([3.5, 4], "1", "full")).toBe(false);
    expect(isOriginOnScuGrid([3.5, 4], "0.25", "quarter")).toBe(true);
    expect(isOriginOnScuGrid([3.25, 4], "0.25", "quarter")).toBe(false);
  });

  test("strict parser rejects unknown / auto-decor fields, duplicates, overlaps and disallowed rotations", () => {
    expect(() =>
      readScuFootprintMask({
        category: "furniture",
        scale: "1",
        cells: [[0, 0]],
        autoDecor: true,
      }),
    ).toThrow(/unknown field autoDecor/i);

    expect(() =>
      readScuFootprintMask({
        category: "furniture",
        scale: "1",
        cells: [],
      }),
    ).toThrow(/1\.\.64/);

    expect(() =>
      readScuFootprintMask({
        category: "furniture",
        scale: "1",
        cells: [
          [0, 0],
          [0, 0],
        ],
      }),
    ).toThrow(/duplicate/i);

    expect(() =>
      readScuFootprintMask({
        category: "door",
        scale: "1",
        cells: [[0, 0]],
        clearanceCells: [[0, 0]],
      }),
    ).toThrow(/overlaps occupied/i);

    const locked = rectScuFootprint(2, 1, {
      allowedRotations: [0, 2],
    });
    expect(isRotationAllowed(locked, 0)).toBe(true);
    expect(isRotationAllowed(locked, 1)).toBe(false);
    expect(mergeSubCellsToRectsM([])).toEqual([]);
  });

  test("component catalog validation accepts valid optional scuFootprint and preserves published v1 catalog", () => {
    const published = shipComponentsJson as unknown as ShipComponentCatalog;
    expect(validateShipComponentCatalog(published)).toEqual([]);

    const reactor = published.components.find(
      (c) => c.mount.cells[0] >= 2 && c.mount.cells[1] >= 2,
    )!;
    expect(reactor).toBeDefined();
    const validL = lShapeScuFootprint(2, 2, {
      id: `${reactor.id}.l`,
      category: "component",
      scale: "1",
    });
    const withValidMask: ShipComponentCatalog = {
      ...published,
      components: published.components.map((c) =>
        c.id === reactor.id
          ? { ...c, mount: { ...c.mount, scuFootprint: validL } }
          : c,
      ),
    };
    expect(validateShipComponentCatalog(withValidMask)).toEqual([]);
    const spec = prefabSpecFromComponent(
      withValidMask.components.find((c) => c.id === reactor.id)!,
    );
    expect(spec.scuFootprint).toEqual(validL);

    const oversized = rectScuFootprint(
      reactor.mount.cells[1] + 2,
      reactor.mount.cells[0] + 2,
      { category: "component", scale: "1" },
    );
    const withOversizedMask: ShipComponentCatalog = {
      ...published,
      components: published.components.map((c) =>
        c.id === reactor.id
          ? { ...c, mount: { ...c.mount, scuFootprint: oversized } }
          : c,
      ),
    };
    expect(validateShipComponentCatalog(withOversizedMask)).toContainEqual(
      expect.stringContaining("exceeds mount.cells"),
    );
  });

  test("resolveScuQuarterTurns rejects off-axis yaw and mismatched yaw vs quarterTurns", () => {
    expect(
      resolveScuQuarterTurns({ yawRad: Math.PI / 2, quarterTurns: 1 }),
    ).toEqual({ ok: true, quarterTurns: 1, yawRad: Math.PI / 2 });
    expect(resolveScuQuarterTurns({ yawRad: Math.PI / 4 }).ok).toBe(false);
    expect(resolveScuQuarterTurns({ yawRad: 0.33, quarterTurns: 0 }).ok).toBe(
      false,
    );
    expect(
      resolveScuQuarterTurns({ yawRad: Math.PI / 2, quarterTurns: 0 }).ok,
    ).toBe(false);
    expect(
      resolveScuQuarterTurns({ yawRad: -Math.PI / 2, quarterTurns: 3 }),
    ).toEqual({ ok: true, quarterTurns: 3, yawRad: (3 * Math.PI) / 2 });
  });

  test("center-to-origin helpers and centre-fixture decomposition keep min-corner and item-centre distinct", () => {
    const lMask = lShapeScuFootprint(3, 2, {
      category: "furniture",
      scale: "1",
    });
    const center = scuCenterFromOrigin([2, 1], lMask, 0);
    expect(center).toEqual([3.5, 2]);
    expect(scuOriginFromCenter(center, lMask, 0)).toEqual([2, 1]);

    const placedFromCenter = placeScuFootprintFromCenter(lMask, [3.5, 2], 0);
    expect(placedFromCenter.originM).toEqual([2, 1]);
    expect(placedFromCenter.centerM).toEqual([3.5, 2]);

    const parts = decomposeScuFootprintToCenterFixtures(placedFromCenter);
    expect(parts).toHaveLength(2);
    for (const part of parts) {
      expect(part.yaw).toBe(0);
      expect(part.centerM[0]).toBe((part.rectM[0] + part.rectM[2]) / 2);
      expect(part.centerM[1]).toBe((part.rectM[1] + part.rectM[3]) / 2);
      expect(part.footprintM[0]).toBe(part.rectM[2] - part.rectM[0]);
      expect(part.footprintM[1]).toBe(part.rectM[3] - part.rectM[1]);
    }
    expect(scuFootprintMasksEqual(lMask, lMask)).toBe(true);
    expect(
      scuFootprintMasksEqual(
        lMask,
        rectScuFootprint(3, 2, { category: "furniture", scale: "1" }),
      ),
    ).toBe(false);
  });

  test("confirmed ¼ SCU (0.5 x 0.5 m) enclosing-size and centre-snapping helpers align all four corners to 0.5 m cells", () => {
    expect(scuEnclosingSizeM([0.5, 0.5])).toEqual([0.5, 0.5]);
    expect(scuEnclosingSizeM([0.625, 0.625])).toEqual([1, 1]);
    expect(scuEnclosingSizeM([1.75, 0.75])).toEqual([2, 1]);
    expect(scuEnclosingSizeM([2.5, 1.75])).toEqual([2.5, 2]);
    expect(scuEnclosingSizeM([2.125, 1.125])).toEqual([2.5, 1.5]);

    for (const rawSize of [
      [0.5, 0.5],
      [1.75, 0.75],
      [2.5, 1.75],
      [1.375, 0.625],
    ] as const) {
      const size = scuEnclosingSizeM(rawSize);
      for (const turns of [0, 1, 2, 3] as const) {
        const yaw = (turns * Math.PI) / 2;
        const centre = scuSnappedCenterM([3.12, 4.38], size, yaw);
        expect(scuSnappedCenterM(centre, size, yaw)).toEqual(centre);
        const [w, d] = turns % 2 === 1 ? [size[1], size[0]] : size;
        expect(Number.isInteger(2 * centre[0] - w)).toBe(true);
        expect(Number.isInteger(2 * centre[0] + w)).toBe(true);
        expect(Number.isInteger(2 * centre[1] - d)).toBe(true);
        expect(Number.isInteger(2 * centre[1] + d)).toBe(true);
      }
    }

    // Off-axis yaw and non-finite inputs must fail closed.
    expect(() => scuSnappedCenterM([3, 4], [0.5, 0.5], Math.PI / 4)).toThrow(
      /Off-axis yaw/,
    );
    expect(() => scuSnappedCenterM([NaN, 4], [0.5, 0.5], 0)).toThrow(
      /finite coordinates/,
    );
  });

  test("four ¼ SCU (0.5 x 0.5 m) cells tile 1 x 1 m exactly, and compound L/H ¼ SCU masks rotate and nest across all 4 quarter turns", () => {
    const qtr = rectScuFootprint(1, 1, {
      id: "qtr.cell",
      category: "furniture",
      scale: "0.25",
      snap: "quarter",
    });
    const full = rectScuFootprint(1, 1, {
      id: "full.cell",
      category: "furniture",
      scale: "1",
      snap: "full",
    });

    // 4 quarter-SCU placements tile [2..3, 4..5] = 1 x 1 m = 1.0 SCU with zero overlap.
    const quadOrigins: readonly [number, number][] = [
      [2.0, 4.0],
      [2.5, 4.0],
      [2.0, 4.5],
      [2.5, 4.5],
    ];
    const quads = quadOrigins.map((o) => placeScuFootprint(qtr, o, 0));
    expect(quads.reduce((sum, p) => sum + p.occupiedScu, 0)).toBe(1);
    for (let i = 0; i < quads.length; i++) {
      for (let j = i + 1; j < quads.length; j++) {
        expect(scuPlacementsOverlap(quads[i], quads[j]).collides).toBe(false);
      }
    }
    const fullPlaced = placeScuFootprint(full, [2, 4], 0);
    expect(
      quads
        .flatMap((p) => p.occupiedSubCells)
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]),
    ).toEqual(fullPlaced.occupiedSubCells);

    // Compound ¼ SCU 2x2 L-shape (3 quarter cells = 0.75 SCU) + 1 nested quarter cell = 1.0 SCU across all 4 rotations.
    const lQtr = lShapeScuFootprint(2, 2, {
      id: "l.qtr",
      category: "furniture",
      scale: "0.25",
      snap: "quarter",
    });
    const expectedPockets: Record<0 | 1 | 2 | 3, [number, number]> = {
      0: [2.5, 4.5],
      1: [2.0, 4.5],
      2: [2.0, 4.0],
      3: [2.5, 4.0],
    };
    for (const qt of [0, 1, 2, 3] as const) {
      const placedL = placeScuFootprint(lQtr, [2, 4], qt);
      expect(placedL.occupiedScu).toBe(0.75);
      expect(placedL.aabbM).toEqual([2, 4, 3, 5]);
      expect(placedL.occupiedRectsM).toHaveLength(2);
      const pocket = placeScuFootprint(qtr, expectedPockets[qt], 0);
      expect(scuPlacementsOverlap(placedL, pocket).collides).toBe(false);
      const combined = [
        ...placedL.occupiedSubCells,
        ...pocket.occupiedSubCells,
      ].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      expect(combined).toEqual(fullPlaced.occupiedSubCells);
    }

    // Compound ¼ SCU 3x3 H-shape (7 quarter cells = 1.75 SCU, 1.5 x 1.5 m) merges to 3 rects and nests 2 alcoves across all 4 rotations.
    const hQtr = hShapeScuFootprint(3, 3, {
      id: "h.qtr",
      category: "furniture",
      scale: "0.25",
      snap: "quarter",
    });
    for (const qt of [0, 1, 2, 3] as const) {
      const placedH = placeScuFootprint(hQtr, [1, 1], qt);
      expect(placedH.occupiedScu).toBe(1.75);
      expect(placedH.aabbM).toEqual([1, 1, 2.5, 2.5]);
      expect(placedH.occupiedRectsM).toHaveLength(3);
      const alcoves: readonly [number, number][] =
        qt % 2 === 0
          ? [
              [1.5, 1.0],
              [1.5, 2.0],
            ]
          : [
              [1.0, 1.5],
              [2.0, 1.5],
            ];
      for (const alcove of alcoves) {
        expect(
          scuPlacementsOverlap(placedH, placeScuFootprint(qtr, alcove, 0))
            .collides,
        ).toBe(false);
      }
      const parts = decomposeScuFootprintToCenterFixtures(placedH);
      expect(parts).toHaveLength(3);
      const rectArea = parts.reduce(
        (sum, p) => sum + p.footprintM[0] * p.footprintM[1],
        0,
      );
      expect(rectArea).toBeCloseTo(1.75, 9);
    }

    // Asymmetric ¼ SCU 3x2 L-shape swaps [1.5, 1.0] <-> [1.0, 1.5] under quarter turns and round-trips centre/origin.
    const asymL = lShapeScuFootprint(3, 2, {
      id: "l.qtr.3x2",
      category: "furniture",
      scale: "0.25",
      snap: "quarter",
    });
    for (const qt of [0, 1, 2, 3] as const) {
      const origin: [number, number] = [2.5, 3.5];
      const placed = placeScuFootprint(asymL, origin, qt);
      const expectedW = qt % 2 === 0 ? 1.5 : 1.0;
      const expectedH = qt % 2 === 0 ? 1.0 : 1.5;
      expect(placed.aabbM).toEqual([
        2.5,
        3.5,
        2.5 + expectedW,
        3.5 + expectedH,
      ]);
      const centre = scuCenterFromOrigin(origin, asymL, qt);
      expect(scuOriginFromCenter(centre, asymL, qt)).toEqual(origin);
      expect(
        placeScuFootprintFromCenter(asymL, centre, qt).occupiedSubCells,
      ).toEqual(placed.occupiedSubCells);
    }
  });
});
