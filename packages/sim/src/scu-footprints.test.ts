import { describe, expect, test } from "vitest";
import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { ROOM_PROPS } from "@sidereal/content/ship-furniture";
import {
  blankShipPrefab,
  canonicalShipPrefabJson,
  componentCatalogFrom,
  placeMount,
  validateShipPrefab,
  validateShipPrefabDraft,
  type PrefabComponentCatalog,
  type PrefabComponentSpec,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  canOccupyDeck,
  compileDeckCollision,
  resolveDeckCollision,
  sweepDeckCircle,
} from "./construction-collision";
import {
  prefabConstructionDocument,
  prefabLayout,
  prefabWalkFrame,
} from "./prefab-construction";
import {
  prefabConstructionObstacles,
  prefabDeckBlockers,
  prefabDeckObstacles,
} from "./prefab-deck-objects";
import { prefabFlightModel } from "./prefab-flight";
import {
  DEFAULT_SCU_DESIGN_CATALOG,
  FIXTURE_WALL_GAP_M,
  decomposeScuFootprintToCenterFixtures,
  deriveAuthoritativeScuFootprint,
  hShapeScuFootprint,
  lShapeScuFootprint,
  placeScuFootprint,
  rectScuFootprint,
  scuEnclosingSizeM,
  scuFootprintFromCargoContainer,
  scuFootprintFromComponent,
  scuFootprintFromPrefabDoor,
  scuPlacementToDeckObstacles,
  scuSnappedCenterM,
  snapPrefabScuDoor,
  snapPrefabScuPlacement,
  validatePrefabScuPlacement,
  validateScuComponentEnvelopeCompatibility,
  verifyScuFootprintForDesign,
  type ScuDesignEnvelope,
} from "./scu-footprints";
import {
  applyShipDraftOperation,
  shipDraftFurnishingFootprint,
  shipDraftFurnishingKnownFootprint,
} from "./ship-draft-ops";

function makeLabShip(): ShipPrefabDocumentV1 {
  const base = blankShipPrefab("test.s.scu-lab", "SCU Lab", "S", "federation");
  const tiles = [];
  for (let x = 0; x < 14; x++) {
    for (let y = 0; y < 10; y++) {
      tiles.push({
        x,
        y,
        shape: "square" as const,
        rot: 0 as const,
        reflected: false,
      });
    }
  }
  base.volumes[0].tiles = tiles;
  base.rooms = [
    {
      id: "bridge",
      label: "BRIDGE",
      type: "bridge",
      deck: 0,
      rect: [9, 0, 14, 10],
    },
    {
      id: "bay",
      label: "CARGO BAY",
      type: "cargo",
      deck: 0,
      rect: [0, 0, 9, 10],
    },
  ];
  base.edges = [
    {
      id: "door-bay-bridge",
      deck: 0,
      a: [9, 4],
      b: [9, 6],
      type: "door.standard",
    },
  ];
  return base;
}

function makeScuComponentCatalog(): PrefabComponentCatalog {
  const base = defaultPrefabComponentCatalog();
  const lReactorMask = lShapeScuFootprint(3, 2, {
    id: "reactor.l.sm",
    category: "component",
    scale: "1",
    snap: "quarter",
    heightM: 1.5,
  });
  const lConsoleSpec: PrefabComponentSpec = {
    id: "custom.reactor.l.sm",
    label: "L-Frame Reactor SM",
    category: "power",
    sizeClass: "SM",
    attach: ["interior", "top"],
    cells: [2, 3],
    scuFootprint: lReactorMask,
    heightTexels: 24,
    massKg: 620,
    powerGenerationW: 60_000,
    heatW: 12_000,
  };
  return componentCatalogFrom(`${base.revision}+scu-test`, [
    ...base.list(),
    lConsoleSpec,
  ]);
}

const SAMPLE_ROOM_PROPS: readonly ScuDesignEnvelope[] = [
  { id: "decor.desk", size: [1.5, 0.875] },
  {
    id: "shipyard.equipment.lounge-sofa",
    size: [2.5, 1.75],
    scuFootprint: lShapeScuFootprint(5, 4, {
      id: "shipyard.equipment.lounge-sofa",
      category: "furniture",
      scale: "0.25",
      thicknessX: 2,
      thicknessY: 2,
      snap: "quarter",
    }),
  },
];

describe("modular SCU placement simulation & prefab authority", () => {
  test("L-shaped interior components nest cleanly, reject arm overlap, and leave concave pocket walkable", () => {
    const doc = makeLabShip();
    const catalog = makeScuComponentCatalog();

    const nestedDoc: ShipPrefabDocumentV1 = {
      ...doc,
      mounts: [
        {
          id: "l-reactor-a",
          component: "custom.reactor.l.sm",
          attach: "interior",
          at: [1, 1],
          normal: "fore",
        },
        {
          id: "l-reactor-b",
          component: "custom.reactor.l.sm",
          attach: "interior",
          at: [2, 2],
          normal: "aft",
        },
      ],
    };

    const issues = validateShipPrefabDraft(nestedDoc, catalog).filter(
      (i) => i.severity === "error",
    );
    expect(issues).toEqual([]);

    const collidingDoc: ShipPrefabDocumentV1 = {
      ...doc,
      mounts: [
        nestedDoc.mounts[0],
        {
          ...nestedDoc.mounts[1],
          at: [0, 1],
        },
      ],
    };
    const collideIssues = validateShipPrefabDraft(collidingDoc, catalog).filter(
      (i) => i.severity === "error",
    );
    expect(collideIssues.some((i) => i.code === "mount.overlap")).toBe(true);

    const singleLDoc: ShipPrefabDocumentV1 = {
      ...doc,
      mounts: [nestedDoc.mounts[0]],
    };
    const blockers = prefabDeckBlockers(singleLDoc, catalog).filter((b) =>
      b.objectId.startsWith("mount:l-reactor-a"),
    );
    expect(blockers).toHaveLength(2);

    const frame = prefabWalkFrame(singleLDoc, catalog);
    // Plan pocket center is (3.0, 2.5); prefab origin of 14x10 ship is (7, 5)
    const inPocket = canOccupyDeck(
      frame,
      { shipId: frame.shipId, deckId: frame.deckId, position: [2.5, -4.0] },
      0.3,
    );
    expect(inPocket).toBe(true);

    const inArm = canOccupyDeck(
      frame,
      { shipId: frame.shipId, deckId: frame.deckId, position: [3.5, -4.5] },
      0.3,
    );
    expect(inArm).toBe(false);

    // Spoofed undersized footprint on a ROOM_PROPS decor.* item is rejected!
    expect(() =>
      applyShipDraftOperation(
        singleLDoc,
        {
          kind: "place_furnishing",
          deckIndex: 0,
          placementId: "spoof-plant",
          objectId: "decor.floor-plant",
          x: 3.25,
          y: 2.5,
          yaw: 0,
          footprintM: [0.5, 0.5],
        },
        catalog,
      ),
    ).toThrow(/smaller than design decor\.floor-plant envelope/);

    // Genuine ¼ SCU (0.5 x 0.5 m) ROOM_PROPS item (`decor.tool-case`) nests cleanly inside the concave pocket!
    const pocketFurnishing = applyShipDraftOperation(
      singleLDoc,
      {
        kind: "place_furnishing",
        deckIndex: 0,
        placementId: "stool-pocket",
        objectId: "decor.tool-case",
        x: 3.25,
        y: 2.5,
        yaw: 0,
        footprintM: [0.5, 0.5],
      },
      catalog,
    );
    expect(pocketFurnishing.furnishings).toHaveLength(1);

    const mp = placeMount(
      nestedDoc.mounts[0],
      catalog.get("custom.reactor.l.sm"),
      [],
      nestedDoc,
    );
    expect(mp.rect).toEqual([1, 1, 4, 3]);
    expect(mp.occupiedRects).toHaveLength(2);
  });

  test("snapPrefabScuPlacement & validatePrefabScuPlacement enforce yaw/quarterTurns consistency and design envelopes (ROOM_PROPS)", () => {
    const doc = makeLabShip();
    const catalog = makeScuComponentCatalog();
    const hBench = hShapeScuFootprint(3, 3, {
      id: "bench.h.3x3",
      category: "furniture",
      scale: "1",
      snap: "full",
    });

    // Decompose H-bench into compatible centre-based fixture records on the 0.5 m grid
    const placedH = placeScuFootprint(hBench, [2, 2], 0);
    const hParts = decomposeScuFootprintToCenterFixtures(placedH);
    let state = applyShipDraftOperation(
      doc,
      {
        kind: "place_furnishing",
        deckIndex: 0,
        placementId: "h-bench-part-0",
        objectId: "bench.h.3x3",
        x: hParts[0].centerM[0],
        y: hParts[0].centerM[1],
        yaw: hParts[0].yaw,
        footprintM: [hParts[0].footprintM[0], hParts[0].footprintM[1]],
      },
      catalog,
    );
    for (let i = 1; i < hParts.length; i++) {
      state = applyShipDraftOperation(
        state,
        {
          kind: "place_furnishing",
          deckIndex: 0,
          placementId: `h-bench-part-${i}`,
          objectId: "bench.h.3x3",
          x: hParts[i].centerM[0],
          y: hParts[i].centerM[1],
          yaw: hParts[i].yaw,
          footprintM: [hParts[i].footprintM[0], hParts[i].footprintM[1]],
        },
        catalog,
      );
    }
    expect(state.furnishings).toHaveLength(3);

    // 0.25 SCU stool tucked into H-bench upper alcove ([3..4, 4..5] in plan metres!)
    const stool = rectScuFootprint(1, 1, {
      id: "stool.qtr",
      category: "furniture",
      scale: "0.25",
      snap: "quarter",
    });
    const snapped = snapPrefabScuPlacement(doc, catalog, [3.12, 4.41], stool, {
      furnishings: state.furnishings,
    });
    expect(snapped.originM).toEqual([3, 4.5]);
    expect(snapped.check.ok).toBe(true);
    if (snapped.check.ok) {
      expect(snapped.check.roomId).toBe("bay");
    }

    // Off-axis yaw MUST be rejected
    const offAxis = validatePrefabScuPlacement(
      doc,
      catalog,
      { mask: stool, originM: [3, 4.5], yaw: 0.4 },
      { furnishings: state.furnishings },
    );
    expect(offAxis.ok).toBe(false);
    if (!offAxis.ok) {
      expect(offAxis.code).toBe("inconsistent_rotation");
    }

    // Inconsistent yaw vs quarterTurns MUST be rejected
    const mismatched = validatePrefabScuPlacement(
      doc,
      catalog,
      {
        mask: stool,
        originM: [3, 4.5],
        quarterTurns: 0,
        yaw: Math.PI / 2,
      },
      { furnishings: state.furnishings },
    );
    expect(mismatched.ok).toBe(false);
    if (!mismatched.ok) {
      expect(mismatched.code).toBe("inconsistent_rotation");
    }

    // Smaller client mask supplied for a known ROOM_PROPS item MUST be rejected
    const shrunkDesk = validatePrefabScuPlacement(
      doc,
      catalog,
      {
        designId: "decor.desk",
        mask: stool, // 0.5x0.5 m << decor.desk 1.5x0.875 m!
        originM: [6, 1],
        quarterTurns: 0,
      },
      { designCatalog: SAMPLE_ROOM_PROPS },
    );
    expect(shrunkDesk.ok).toBe(false);
    if (!shrunkDesk.ok) {
      expect(shrunkDesk.code).toBe("design_footprint_mismatch");
    }

    // Derived authoritative mask for decor.desk (1.5x0.875 -> 3x2 quarter-SCU = 1.5x1.0 m) passes!
    const authDesk = deriveAuthoritativeScuFootprint("decor.desk", {
      designCatalog: SAMPLE_ROOM_PROPS,
    })!;
    expect(authDesk.cells).toHaveLength(6);
    expect(
      verifyScuFootprintForDesign("decor.desk", authDesk, {
        designCatalog: SAMPLE_ROOM_PROPS,
      }).ok,
    ).toBe(true);
    const validDesk = validatePrefabScuPlacement(
      doc,
      catalog,
      {
        designId: "decor.desk",
        mask: authDesk,
        originM: [6, 1],
        quarterTurns: 0,
        yaw: 0,
      },
      { furnishings: state.furnishings, designCatalog: SAMPLE_ROOM_PROPS },
    );
    expect(validDesk.ok).toBe(true);

    // Explicit L-shape ROOM_PROPS design rejects any smaller/altered mask and accepts the authoritative mask
    const authSofa = deriveAuthoritativeScuFootprint(
      "shipyard.equipment.lounge-sofa",
      { designCatalog: SAMPLE_ROOM_PROPS },
    )!;
    expect(
      verifyScuFootprintForDesign("shipyard.equipment.lounge-sofa", stool, {
        designCatalog: SAMPLE_ROOM_PROPS,
      }).ok,
    ).toBe(false);
    expect(
      verifyScuFootprintForDesign("shipyard.equipment.lounge-sofa", authSofa, {
        designCatalog: SAMPLE_ROOM_PROPS,
      }).ok,
    ).toBe(true);

    // Built-in PREFAB_FIXTURE_DESIGNS also reject shrunken masks even without extra designCatalog
    expect(
      verifyScuFootprintForDesign("shipyard.equipment.medical-bed", stool).ok,
    ).toBe(false);

    // Attempting to snap onto H-bench's left column ([2.0, 4.5]) fails cleanly with overlap
    const blocked = validatePrefabScuPlacement(
      doc,
      catalog,
      { mask: stool, originM: [2, 4.5], quarterTurns: 0 },
      { furnishings: state.furnishings },
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.code).toBe("overlap");
    }

    // Attempting to place in front of interior door approach at [8, 4] fails with blocks_approach
    const doorBlocked = validatePrefabScuPlacement(
      doc,
      catalog,
      { mask: stool, originM: [8.5, 4.5], quarterTurns: 0 },
      { furnishings: state.furnishings },
    );
    expect(doorBlocked.ok).toBe(false);
    if (!doorBlocked.ok) {
      expect(doorBlocked.code).toBe("blocks_approach");
    }

    // Wall clearance option rejects flush-to-wall placement when FIXTURE_WALL_GAP_M is requested
    const wallTooClose = validatePrefabScuPlacement(
      doc,
      catalog,
      {
        mask: stool,
        originM: [0, 0],
        quarterTurns: 0,
        wallGapM: FIXTURE_WALL_GAP_M,
      },
      { furnishings: state.furnishings },
    );
    expect(wallTooClose.ok).toBe(false);
    if (!wallTooClose.ok) {
      expect(wallTooClose.code).toBe("wall_clearance");
    }
  });

  test("snapPrefabScuDoor validates room-boundary doors and rejects exterior or obstructed approaches", () => {
    const doc = makeLabShip();
    const catalog = makeScuComponentCatalog();

    const goodDoor = snapPrefabScuDoor(doc, catalog, [9.02, 2.15], {
      id: "door-south",
    });
    expect(goodDoor.a).toEqual([9, 1]);
    expect(goodDoor.b).toEqual([9, 3]);
    expect(goodDoor.horizontal).toBe(false);
    expect(goodDoor.check.ok).toBe(true);

    const extDoor = snapPrefabScuDoor(doc, catalog, [0.05, 4.1]);
    expect(extDoor.check.ok).toBe(false);
    if (!extDoor.check.ok) {
      expect(extDoor.check.code).toBe("door_invalid_edge");
    }

    // Centre-based 1x1 crate at centre (8.5, 1.5) sits right inside the south door's approach clearance
    const withCrate = applyShipDraftOperation(
      doc,
      {
        kind: "place_furnishing",
        deckIndex: 0,
        placementId: "blocking-crate",
        objectId: "cargo.standard.small",
        x: 8.5,
        y: 1.5,
        yaw: 0,
        footprintM: [1, 1],
      },
      catalog,
    );
    const blockedDoor = snapPrefabScuDoor(doc, catalog, [9.02, 2.15], {
      furnishings: withCrate.furnishings,
    });
    expect(blockedDoor.check.ok).toBe(false);
    if (!blockedDoor.check.ok) {
      expect(["overlap", "clearance_conflict"]).toContain(
        blockedDoor.check.code,
      );
      expect(blockedDoor.check.collidingIds).toContain("blocking-crate");
    }
  });

  test("adapters and DeckObstacle conversion preserve cargo, doors, components and envelopes", () => {
    const catalog = defaultPrefabComponentCatalog();
    const spec = catalog.list().find((s) => s.attach.includes("interior"))!;
    const compMask = scuFootprintFromComponent(spec);
    expect(compMask.category).toBe("component");
    expect(
      validateScuComponentEnvelopeCompatibility(compMask, spec.cells).ok,
    ).toBe(true);

    const cargoS = scuFootprintFromCargoContainer(
      CARGO_CONTAINER_SPECS["cargo-crate-small"],
    );
    const cargoL = scuFootprintFromCargoContainer(
      CARGO_CONTAINER_SPECS["cargo-crate-large"],
    );
    expect(cargoS.cells).toHaveLength(
      CARGO_CONTAINER_SPECS["cargo-crate-small"].footprintCellsX *
        CARGO_CONTAINER_SPECS["cargo-crate-small"].footprintCellsY,
    );
    expect(cargoL.cells).toHaveLength(
      CARGO_CONTAINER_SPECS["cargo-crate-large"].footprintCellsX *
        CARGO_CONTAINER_SPECS["cargo-crate-large"].footprintCellsY,
    );

    const doorPlaced = scuFootprintFromPrefabDoor({
      id: "d1",
      a: [9, 4],
      b: [9, 6],
      type: "door.standard",
    });
    expect(doorPlaced.clearanceRectsM.length).toBeGreaterThan(0);

    const doc = makeLabShip();
    const hPlaced = placeScuFootprint(
      hShapeScuFootprint(3, 3, { category: "furniture", scale: "1" }),
      [2, 2],
      0,
    );
    const obstacles = scuPlacementToDeckObstacles(
      "h-obj",
      "bench.h.3x3",
      hPlaced,
      doc,
    );
    expect(obstacles).toHaveLength(3);
    const frame = resolveDeckCollision(
      compileDeckCollision(prefabLayout(doc, catalog), "deck-0", {
        shipId: "prefab.test.s.scu-lab",
        perimeterHalfWidthM: 0,
        partitionHalfWidthM: 0,
        obstacles: [...prefabDeckObstacles(doc, catalog), ...obstacles],
      }),
      [],
    );
    expect(
      canOccupyDeck(
        frame,
        { shipId: frame.shipId, deckId: frame.deckId, position: [0.5, -3.5] },
        0.3,
      ),
    ).toBe(true);
  });

  test("integrates #199 ROOM_PROPS (¼ SCU = 0.5 x 0.5 m), rotated collision, partitions & walkaround", () => {
    expect(DEFAULT_SCU_DESIGN_CATALOG).toHaveLength(ROOM_PROPS.length);
    expect(shipDraftFurnishingKnownFootprint("decor.tool-case")).toEqual([
      0.5, 0.5,
    ]);
    expect(shipDraftFurnishingKnownFootprint("decor.workbench")).toEqual([
      1.75, 0.75,
    ]);
    expect(
      shipDraftFurnishingFootprint({ objectId: "decor.workbench" }),
    ).toEqual([1.75, 0.75]);

    // Without passing designCatalog, DEFAULT_SCU_DESIGN_CATALOG enforces every ROOM_PROPS envelope.
    const tiny = rectScuFootprint(1, 1, {
      id: "tiny",
      category: "furniture",
      scale: "0.25",
      snap: "quarter",
    });
    expect(verifyScuFootprintForDesign("decor.tool-case", tiny).ok).toBe(true);
    expect(verifyScuFootprintForDesign("decor.workbench", tiny).ok).toBe(false);
    expect(
      verifyScuFootprintForDesign("shipyard.equipment.lounge-sofa", tiny).ok,
    ).toBe(false);

    const doc = makeLabShip();
    const catalog = defaultPrefabComponentCatalog();
    // Place an SCU-snapped decor.workbench ([1.75, 0.75] -> [2, 1]) and a ¼ SCU decor.tool-case ([0.5, 0.5])
    // in the open deck-0 engineering room [1..6, 1..9].
    const benchSize = scuEnclosingSizeM([1.75, 0.75]);
    const benchCentre = scuSnappedCenterM([3.0, 4.0], benchSize, 0);
    let state = applyShipDraftOperation(
      doc,
      {
        kind: "place_furnishing",
        deckIndex: 0,
        placementId: "bench-scu",
        objectId: "decor.workbench",
        x: benchCentre[0],
        y: benchCentre[1],
        yaw: 0,
        footprintM: benchSize,
      },
      catalog,
    );
    // Omitted footprintM on decor.tool-case still resolves [0.5, 0.5] and sits beside the bench.
    const caseCentre = scuSnappedCenterM([2.25, 2.25], [0.5, 0.5], 0);
    state = applyShipDraftOperation(
      state,
      {
        kind: "place_furnishing",
        deckIndex: 0,
        placementId: "case-qtr",
        objectId: "decor.tool-case",
        x: caseCentre[0],
        y: caseCentre[1],
        yaw: 0,
      },
      catalog,
    );

    // SCU validator detects overlap with persisted furnishings and rejects straddling interior partitions.
    const overlapBench = validatePrefabScuPlacement(
      state.document,
      catalog,
      {
        designId: "decor.tool-case",
        mask: tiny,
        originM: [benchCentre[0] - 0.5, benchCentre[1] - 0.5],
        quarterTurns: 0,
      },
      { deckIndex: 0, furnishings: state.furnishings },
    );
    expect(overlapBench.ok).toBe(false);
    if (!overlapBench.ok) {
      expect(overlapBench.code).toBe("overlap");
      expect(overlapBench.collidingIds).toContain("bench-scu");
    }

    // Attempting to place a non-door mask across the x=9 partition (even with requireSingleRoom: false) is rejected.
    const acrossWall = validatePrefabScuPlacement(
      state.document,
      catalog,
      {
        mask: rectScuFootprint(2, 1, {
          category: "furniture",
          scale: "1",
          snap: "full",
        }),
        originM: [8, 2],
        quarterTurns: 0,
        requireSingleRoom: false,
      },
      { deckIndex: 0, furnishings: state.furnishings },
    );
    expect(acrossWall.ok).toBe(false);
    if (!acrossWall.ok) {
      expect(acrossWall.code).toBe("wall_clearance");
    }

    // Compiled walking collision blocks the workbench footprint and lets a 0.3 m actor walk cleanly past it.
    const compiled = prefabConstructionDocument(
      state.document,
      catalog,
      undefined,
      { furnishings: state.furnishings },
    );
    const obstacles = prefabConstructionObstacles(compiled, {}, "deck-0")!;
    expect(obstacles.some((o) => o.id === "prefab-furnishing:bench-scu")).toBe(
      true,
    );
    expect(obstacles.some((o) => o.id === "prefab-furnishing:case-qtr")).toBe(
      true,
    );
    const frame = resolveDeckCollision(
      compileDeckCollision(compiled.layout, "deck-0", {
        shipId: compiled.layout.id,
        perimeterHalfWidthM: 0,
        partitionHalfWidthM: 0,
        obstacles,
      }),
      [],
    );
    // Origin of 14x10 lab ship is (7, 5); plan (px, py) -> ship (-(py-5), px-7).
    const toShip = (px: number, py: number): [number, number] => [
      -(py - 5),
      px - 7,
    ];
    expect(
      canOccupyDeck(
        frame,
        {
          shipId: frame.shipId,
          deckId: frame.deckId,
          position: toShip(benchCentre[0], benchCentre[1]),
        },
        0.3,
      ),
    ).toBe(false);
    expect(
      canOccupyDeck(
        frame,
        {
          shipId: frame.shipId,
          deckId: frame.deckId,
          position: toShip(benchCentre[0], benchCentre[1] + 2.0),
        },
        0.3,
      ),
    ).toBe(true);
    const startShip = toShip(benchCentre[0], benchCentre[1] + 2.0);
    const targetShip = toShip(benchCentre[0], benchCentre[1]);
    const sweep = sweepDeckCircle(
      frame,
      {
        shipId: frame.shipId,
        deckId: frame.deckId,
        position: startShip,
      },
      [targetShip[0] - startShip[0], targetShip[1] - startShip[1]],
      0.3,
    );
    expect(
      sweep.contacts.some((c) => c.includes("prefab-furnishing:bench-scu")),
    ).toBe(true);

    // Unchanged legacy Crest blueprint keeps zero furnishings and valid compilation.
    const crest = prefabById("fed.m.crest")!;
    const crestDoc = prefabConstructionDocument(crest, catalog);
    expect(crestDoc.prefab.furnishings).toBeUndefined();
  });

  test("validateMount enforces SCU allowedRotations, validatePrefabFixtures respects mount clearance, and doors fit 1 m corridors", () => {
    const baseCatalog = defaultPrefabComponentCatalog();
    const restrictedMask = lShapeScuFootprint(2, 2, {
      id: "restricted.l",
      category: "component",
      scale: "1",
      snap: "full",
      allowedRotations: [0, 2],
      clearanceCells: [[2, 0]],
    });
    const restrictedSpec: PrefabComponentSpec = {
      id: "custom.restricted.l",
      label: "Restricted L",
      category: "power",
      sizeClass: "SM",
      attach: ["interior"],
      cells: [2, 2],
      scuFootprint: restrictedMask,
      heightTexels: 24,
      massKg: 400,
    };
    const catalog = componentCatalogFrom(baseCatalog.revision, [
      ...baseCatalog.list(),
      restrictedSpec,
    ]);

    const doc = makeLabShip();
    // Disallowed rotation (port = qt 1 not in [0, 2]) MUST be rejected by validateShipPrefab.
    const badRotDoc: ShipPrefabDocumentV1 = {
      ...doc,
      mounts: [
        {
          id: "m-rot",
          component: "custom.restricted.l",
          attach: "interior",
          at: [2, 2],
          normal: "port",
        },
      ],
    };
    const rotIssues = validateShipPrefab(badRotDoc, catalog);
    expect(rotIssues.some((i) => i.code === "mount.rotation")).toBe(true);

    // Allowed rotation (fore = qt 0) passes, and a fixture placed inside its clearance cell [4..5, 2..3] is rejected!
    const clearanceHitDoc: ShipPrefabDocumentV1 = {
      ...doc,
      mounts: [
        {
          id: "m-rot",
          component: "custom.restricted.l",
          attach: "interior",
          at: [2, 2],
          normal: "fore",
        },
      ],
      fixtures: [
        {
          id: "fx-clear-hit",
          design: "shipyard.equipment.wall-locker",
          at: [4.2, 2.2],
          facing: "fore",
        },
      ],
    };
    const fxIssues = validateShipPrefab(clearanceHitDoc, catalog);
    expect(fxIssues.some((i) => i.code === "fixture.module")).toBe(true);

    // Door SCU footprint encloses DOOR_APPROACH_DEPTH_M (0.7 m -> 1.0 m per side) and fits a 1 m corridor.
    const narrowDoc = blankShipPrefab(
      "test.s.narrow-door",
      "Narrow Door",
      "S",
      "federation",
    );
    const tiles = [];
    for (let x = 0; x < 6; x++) {
      for (let y = 0; y < 4; y++) {
        tiles.push({
          x,
          y,
          shape: "square" as const,
          rot: 0 as const,
          reflected: false,
        });
      }
    }
    narrowDoc.volumes[0].tiles = tiles;
    narrowDoc.rooms = [
      {
        id: "south-hall",
        label: "HALL",
        type: "corridor",
        deck: 0,
        rect: [0, 0, 6, 1],
      },
      {
        id: "north-room",
        label: "BAY",
        type: "cargo",
        deck: 0,
        rect: [0, 1, 6, 4],
      },
    ];
    const corridorDoor = snapPrefabScuDoor(
      narrowDoc,
      baseCatalog,
      [3.15, 1.02],
    );
    expect(corridorDoor.a).toEqual([2, 1]);
    expect(corridorDoor.b).toEqual([4, 1]);
    expect(corridorDoor.check.ok).toBe(true);
    expect(corridorDoor.placed.totalAabbM).toEqual([2, 0, 4, 2]);
  });

  test("preserves all existing published prefab revisions, layouts, actuators and flight envelopes", () => {
    const catalog = defaultPrefabComponentCatalog();
    for (const doc of PREFAB_SHIPS) {
      const errors = validateShipPrefab(doc, catalog).filter(
        (i) => i.severity === "error",
      );
      expect(errors, `published prefab ${doc.id}`).toEqual([]);
      const constructed = prefabConstructionDocument(doc, catalog);
      expect(constructed.prefab.document.id).toBe(doc.id);
      expect(canonicalShipPrefabJson(constructed.prefab.document)).toBe(
        canonicalShipPrefabJson(doc),
      );
      const flight = prefabFlightModel(doc, catalog);
      expect(flight.parts.length).toBeGreaterThan(0);
      expect(flight.fittings.some((f) => f.role === "actuator")).toBe(true);
    }
  }, 30_000);
});
