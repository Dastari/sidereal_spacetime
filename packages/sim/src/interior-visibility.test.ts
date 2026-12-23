import { describe, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import {
  LAYOUT_COMPILER,
  LAYOUT_SCHEMA,
  SHAPE_REVISION,
  type LayoutDocument,
} from "@sidereal/content/ship-layout";
import {
  PREFAB_DECK_ID,
  prefabLayout,
  prefabToShipMetres,
} from "./prefab-construction";
import {
  DOOR_VISIBILITY_OPEN_FRACTION,
  MAX_VISIBILITY_DEPTH,
  compileDeckVisibilityGraph,
  computeInteriorVisibility,
  type VisibilityPortalSegment,
} from "./interior-visibility";

const U = 32;

function wrenGraph() {
  const wren = prefabById("fed.s.wren")!;
  const layout = prefabLayout(wren);
  const toShip = prefabToShipMetres(wren);
  const transparentPortals: VisibilityPortalSegment[] = wren.edges
    .filter((e) => e.type === "wall.glazed" || e.type === "canopy")
    .map((e) => ({
      id: e.id,
      a: toShip(e.a),
      b: toShip(e.b),
      kind: "glazed",
    }));
  const doorIdMap: Record<string, string> = {};
  for (const e of wren.edges) {
    if (e.type.startsWith("door.")) {
      doorIdMap[`opening-${e.id}`] = e.id;
    }
  }
  const graph = compileDeckVisibilityGraph(layout, PREFAB_DECK_ID, {
    transparentPortals,
    doorIdMap,
  });
  const roomCentre = (roomId: string): [number, number] => {
    const r = wren.rooms.find((room) => room.id === roomId)!;
    return toShip([(r.rect[0] + r.rect[2]) / 2, (r.rect[1] + r.rect[3]) / 2]);
  };
  return { wren, layout, toShip, graph, roomCentre };
}

function makeRectTile(
  id: string,
  deckId: string,
  x0M: number,
  y0M: number,
  x1M: number,
  y1M: number,
) {
  return {
    id,
    deckId,
    shape: "rectangle" as const,
    revision: SHAPE_REVISION,
    vertices: [
      [x0M * U, y0M * U],
      [x1M * U, y0M * U],
      [x1M * U, y1M * U],
      [x0M * U, y1M * U],
    ] as [number, number][],
    material: "deck.standard",
  };
}

/**
 * Multi-room station deck layout with:
 * - Open-plan concourse (`concourse-west` [0..4, 0..4] <-> `concourse-east` [4..8, 0..4]) with NO wall between them (open_passage)
 * - L-corner north wing: `north-corridor` [4..8, 4..8] open to `concourse-east`, turning west into
 *   `north-west-wing` [0..4, 4..8] separated from `concourse-west` by solid bulkhead [0,4]->[4,4]
 *   (so from `concourse-west`, `north-west-wing` is strictly around an opaque L-corner!).
 * - Closed side rooms (`shop-a` [0..4, -4..0] with door `door-shop-a` from `concourse-west`,
 *   `vault` [4..8, -4..0] with door `door-vault` from `concourse-east`)
 */
function makeStationLayout(): LayoutDocument {
  const deckId = "deck-0";
  const tiles = [
    makeRectTile("t-cw", deckId, 0, 0, 4, 4),
    makeRectTile("t-ce", deckId, 4, 0, 8, 4),
    makeRectTile("t-nc", deckId, 4, 4, 8, 8),
    makeRectTile("t-nw", deckId, 0, 4, 4, 8),
    makeRectTile("t-sa", deckId, 0, -4, 4, 0),
    makeRectTile("t-va", deckId, 4, -4, 8, 0),
  ];
  const partitions = [
    // South wall separating concourse from shop-a and vault
    {
      id: "p-south",
      deckId,
      a: [0 * U, 0 * U] as [number, number],
      b: [8 * U, 0 * U] as [number, number],
      seal: "design-sealed" as const,
    },
    // Wall separating shop-a from vault
    {
      id: "p-shop-vault",
      deckId,
      a: [4 * U, -4 * U] as [number, number],
      b: [4 * U, 0 * U] as [number, number],
      seal: "design-sealed" as const,
    },
    // Solid opaque L-corner bulkhead separating concourse-west from north-west-wing
    {
      id: "p-north-bulkhead",
      deckId,
      a: [0 * U, 4 * U] as [number, number],
      b: [4 * U, 4 * U] as [number, number],
      seal: "design-sealed" as const,
    },
  ];
  const openings = [
    {
      id: "door-shop-a",
      deckId,
      partitionId: "p-south",
      a: [1 * U, 0 * U] as [number, number],
      b: [3 * U, 0 * U] as [number, number],
      kind: "door" as const,
      clearance: 16,
      sill: 0,
    },
    {
      id: "door-vault",
      deckId,
      partitionId: "p-south",
      a: [5 * U, 0 * U] as [number, number],
      b: [7 * U, 0 * U] as [number, number],
      kind: "door" as const,
      clearance: 16,
      sill: 0,
    },
  ];
  const rooms = [
    {
      id: "concourse-west",
      deckId,
      name: "Concourse West",
      type: "corridor",
      seed: [2 * U, 2 * U] as [number, number],
      boundaryIds: [],
      tileIds: ["t-cw"],
      access: "visitors" as const,
      floorTheme: "corridor",
      wallTheme: "federation",
    },
    {
      id: "concourse-east",
      deckId,
      name: "Concourse East",
      type: "corridor",
      seed: [6 * U, 2 * U] as [number, number],
      boundaryIds: [],
      tileIds: ["t-ce"],
      access: "visitors" as const,
      floorTheme: "corridor",
      wallTheme: "federation",
    },
    {
      id: "north-corridor",
      deckId,
      name: "North Corridor",
      type: "corridor",
      seed: [6 * U, 6 * U] as [number, number],
      boundaryIds: [],
      tileIds: ["t-nc"],
      access: "visitors" as const,
      floorTheme: "corridor",
      wallTheme: "federation",
    },
    {
      id: "north-west-wing",
      deckId,
      name: "North West Wing",
      type: "cargo",
      seed: [2 * U, 6 * U] as [number, number],
      boundaryIds: [],
      tileIds: ["t-nw"],
      access: "crew" as const,
      floorTheme: "cargo",
      wallTheme: "federation",
    },
    {
      id: "shop-a",
      deckId,
      name: "Shop A",
      type: "cargo",
      seed: [2 * U, -2 * U] as [number, number],
      boundaryIds: [],
      tileIds: ["t-sa"],
      access: "visitors" as const,
      floorTheme: "cargo",
      wallTheme: "federation",
    },
    {
      id: "vault",
      deckId,
      name: "Vault",
      type: "cargo",
      seed: [6 * U, -2 * U] as [number, number],
      boundaryIds: [],
      tileIds: ["t-va"],
      access: "crew" as const,
      floorTheme: "cargo",
      wallTheme: "federation",
    },
  ];
  return {
    schema: LAYOUT_SCHEMA,
    compiler: LAYOUT_COMPILER,
    id: "test.station.visibility",
    name: "Test Station",
    kind: "station-module",
    dependencies: [{ id: "floor-shapes", revision: SHAPE_REVISION }],
    source: null,
    playableDeckId: deckId,
    decks: [
      {
        id: deckId,
        name: "Main Concourse",
        order: 0,
        elevation: 0,
        ceiling: 96,
        roof: true,
        holes: [],
      },
    ],
    tiles,
    partitions,
    openings,
    rooms,
    fittings: [],
    routes: [],
    nodes: [],
    appearance: {
      primary: "#9e9c99",
      accent: "#6b0c12",
      kit: "ship-kit/federation",
    },
    legacy: null,
  };
}

describe("interior visibility engine (@sidereal/sim/interior-visibility)", () => {
  it("exports expected thresholds and compiles Wren's 5 rooms, doors, and glazed walls", () => {
    expect(DOOR_VISIBILITY_OPEN_FRACTION).toBe(0.05);
    expect(MAX_VISIBILITY_DEPTH).toBe(4);
    const { graph } = wrenGraph();
    expect(graph.rooms.map((r) => r.roomId)).toEqual([
      "room-bridge",
      "room-bunks",
      "room-engine",
      "room-hall",
      "room-hold",
    ]);
    const doors = graph.portals.filter((p) => p.kind === "door");
    expect(doors.map((d) => d.sourceId).sort()).toEqual([
      "d-bridge",
      "d-bunks",
      "d-engine",
      "d-hold",
    ]);
    const glazed = graph.portals.filter((p) => p.kind === "glazed");
    expect(glazed.map((g) => g.id).sort()).toEqual([
      "canopy-bow",
      "g-bridge-p",
      "g-bridge-s",
    ]);
    expect(glazed.find((g) => g.id === "g-bridge-p")?.roomIds).toEqual([
      "room-bridge",
      "room-bunks",
    ]);
    expect(glazed.find((g) => g.id === "g-bridge-s")?.roomIds).toEqual([
      "room-bridge",
      "room-hold",
    ]);
  });

  it("preserves 100% whole-ship owner_full visibility on Wren regardless of closed doors", () => {
    const { graph, roomCentre } = wrenGraph();
    const [ex, ey] = roomCentre("engine");
    const vis = computeInteriorVisibility(graph, {
      observerX: ex,
      observerY: ey,
      openDoorIds: new Set(),
      mode: "owner_full",
    });
    expect(vis.mode).toBe("owner_full");
    expect([...vis.observerRoomIds]).toEqual(["room-engine"]);
    expect([...vis.visibleRoomIds].sort()).toEqual([
      "room-bridge",
      "room-bunks",
      "room-engine",
      "room-hall",
      "room-hold",
    ]);
    for (const r of ["engine", "hall", "bunks", "hold", "bridge"]) {
      const [x, y] = roomCentre(r);
      expect(vis.isRoomVisible(`room-${r}`)).toBe(true);
      expect(vis.isPointVisible(x, y)).toBe(true);
    }
    for (const doorId of ["d-engine", "d-bunks", "d-hold", "d-bridge"]) {
      expect(vis.isPortalVisible(doorId)).toBe(true);
    }
  });

  it("strictly isolates a visitor in Wren's engine room when d-engine is closed, and reveals hall when opened", () => {
    const { graph, roomCentre } = wrenGraph();
    const [ex, ey] = roomCentre("engine");
    const closed = computeInteriorVisibility(graph, {
      observerX: ex,
      observerY: ey,
      openDoorIds: new Set(),
      mode: "visitor_scoped",
    });
    expect([...closed.visibleRoomIds]).toEqual(["room-engine"]);
    expect(closed.isPointVisible(...roomCentre("engine"))).toBe(true);
    expect(closed.isPointVisible(...roomCentre("hall"))).toBe(false);
    expect(closed.isPointVisible(...roomCentre("bunks"))).toBe(false);
    expect(closed.isPointVisible(...roomCentre("hold"))).toBe(false);
    expect(closed.isPointVisible(...roomCentre("bridge"))).toBe(false);
    // Only d-engine touches room-engine; other doors never leak!
    expect(closed.isPortalVisible("d-engine")).toBe(true);
    expect(closed.isPortalVisible("opening-d-engine")).toBe(true);
    expect(closed.isPortalVisible("d-bunks")).toBe(false);
    expect(closed.isPortalVisible("d-hold")).toBe(false);
    expect(closed.isPortalVisible("d-bridge")).toBe(false);

    // Opening d-engine immediately reveals hall while keeping bunks/hold/bridge hidden
    const opened = computeInteriorVisibility(graph, {
      observerX: ex,
      observerY: ey,
      openDoorIds: new Set(["d-engine"]),
      mode: "visitor_scoped",
    });
    expect([...opened.visibleRoomIds].sort()).toEqual([
      "room-engine",
      "room-hall",
    ]);
    expect(opened.isPointVisible(...roomCentre("hall"))).toBe(true);
    expect(opened.isPointVisible(...roomCentre("bunks"))).toBe(false);
    expect(opened.isPointVisible(...roomCentre("hold"))).toBe(false);
    expect(opened.isPointVisible(...roomCentre("bridge"))).toBe(false);
  });

  it("handles Wren's glazed bridge walls (g-bridge-p / g-bridge-s) and door-opened propagation", () => {
    const { graph, roomCentre } = wrenGraph();
    // Visitor in bunks with all doors closed sees bunks + bridge (through g-bridge-p glazed wall!),
    // and does NOT see engine, hall, or hold.
    const [bx, by] = roomCentre("bunks");
    const inBunksClosed = computeInteriorVisibility(graph, {
      observerX: bx,
      observerY: by,
      openDoorIds: new Set(),
      mode: "visitor_scoped",
    });
    expect([...inBunksClosed.visibleRoomIds].sort()).toEqual([
      "room-bridge",
      "room-bunks",
    ]);
    expect(inBunksClosed.isPointVisible(...roomCentre("bunks"))).toBe(true);
    expect(inBunksClosed.isPointVisible(...roomCentre("bridge"))).toBe(true);
    expect(inBunksClosed.isPointVisible(...roomCentre("hall"))).toBe(false);
    expect(inBunksClosed.isPointVisible(...roomCentre("engine"))).toBe(false);
    expect(inBunksClosed.isPointVisible(...roomCentre("hold"))).toBe(false);
    expect(inBunksClosed.isPortalVisible("d-bunks")).toBe(true);
    expect(inBunksClosed.isPortalVisible("d-engine")).toBe(false);
    expect(inBunksClosed.isPortalVisible("d-hold")).toBe(false);

    // Visitor in hall with all doors closed sees ONLY hall; opening d-bunks exposes bunks while
    // keeping engine and hold strictly hidden!
    const [hx, hy] = roomCentre("hall");
    const inHallClosed = computeInteriorVisibility(graph, {
      observerX: hx,
      observerY: hy,
      openDoorIds: new Set(),
      mode: "visitor_scoped",
    });
    expect([...inHallClosed.visibleRoomIds]).toEqual(["room-hall"]);
    expect(inHallClosed.isPointVisible(...roomCentre("engine"))).toBe(false);
    expect(inHallClosed.isPointVisible(...roomCentre("bunks"))).toBe(false);
    expect(inHallClosed.isPointVisible(...roomCentre("hold"))).toBe(false);
    expect(inHallClosed.isPointVisible(...roomCentre("bridge"))).toBe(false);

    const inHallBunksOpen = computeInteriorVisibility(graph, {
      observerX: hx,
      observerY: hy,
      openDoorIds: new Set(["d-bunks"]),
      mode: "visitor_scoped",
    });
    expect(inHallBunksOpen.isRoomVisible("room-hall")).toBe(true);
    expect(inHallBunksOpen.isRoomVisible("room-bunks")).toBe(true);
    expect(inHallBunksOpen.isRoomVisible("room-engine")).toBe(false);
    expect(inHallBunksOpen.isRoomVisible("room-hold")).toBe(false);

    // Straight corridor LOS down Wren: from engine centre through BOTH open d-engine and d-bridge -> sees bridge!
    const straightCorridor = computeInteriorVisibility(graph, {
      observerX: roomCentre("engine")[0],
      observerY: roomCentre("engine")[1],
      openDoorIds: new Set(["d-engine", "d-bridge"]),
      mode: "visitor_scoped",
    });
    expect(straightCorridor.isRoomVisible("room-engine")).toBe(true);
    expect(straightCorridor.isRoomVisible("room-hall")).toBe(true);
    expect(straightCorridor.isRoomVisible("room-bridge")).toBe(true);
    expect(straightCorridor.isRoomVisible("room-bunks")).toBe(false);
    expect(straightCorridor.isRoomVisible("room-hold")).toBe(false);
  });

  it("connects open station concourses via open_passage, blocks closed side rooms, and occludes L-shaped corners", () => {
    const layout = makeStationLayout();
    const graph = compileDeckVisibilityGraph(layout, "deck-0");

    // Verify open_passage portals were detected across concourse-west <-> concourse-east <-> north-corridor <-> north-west-wing
    const openPassages = graph.portals.filter((p) => p.kind === "open_passage");
    expect(openPassages.length).toBeGreaterThanOrEqual(3);

    // Visitor in concourse-west (1, 1) with all doors closed:
    // - sees concourse-west (depth 0), concourse-east (depth 1), north-corridor (depth 2, unobstructed sightline across open concourse)
    // - CANNOT see north-west-wing around the opaque L-corner bulkhead [0,4]->[4,4]!
    // - CANNOT see shop-a or vault behind closed doors!
    const fromWest = computeInteriorVisibility(graph, {
      observerX: 1,
      observerY: 1,
      openDoorIds: new Set(),
      mode: "visitor_scoped",
    });
    expect(fromWest.isRoomVisible("concourse-west")).toBe(true);
    expect(fromWest.isRoomVisible("concourse-east")).toBe(true);
    expect(fromWest.isRoomVisible("north-corridor")).toBe(true);
    expect(fromWest.isRoomVisible("north-west-wing")).toBe(false);
    expect(fromWest.isPointVisible(2, 6)).toBe(false); // north-west-wing around L-corner
    expect(fromWest.isPointVisible(2, -2)).toBe(false); // shop-a behind closed door
    expect(fromWest.isPointVisible(6, -2)).toBe(false); // vault behind closed door

    // Moving into concourse-east (6, 2) gives unobstructed sightline past the corner into north-west-wing!
    const fromEast = computeInteriorVisibility(graph, {
      observerX: 6,
      observerY: 2,
      openDoorIds: new Set(),
      mode: "visitor_scoped",
    });
    expect(fromEast.isRoomVisible("concourse-east")).toBe(true);
    expect(fromEast.isRoomVisible("north-corridor")).toBe(true);
    expect(fromEast.isRoomVisible("north-west-wing")).toBe(true);
    expect(fromEast.isRoomVisible("shop-a")).toBe(false);
    expect(fromEast.isRoomVisible("vault")).toBe(false);

    // Opening door-shop-a reveals shop-a while keeping vault strictly hidden
    const shopOpen = computeInteriorVisibility(graph, {
      observerX: 2,
      observerY: 2,
      openDoorIds: new Set(["door-shop-a"]),
      mode: "visitor_scoped",
    });
    expect(shopOpen.isRoomVisible("shop-a")).toBe(true);
    expect(shopOpen.isRoomVisible("vault")).toBe(false);
    expect(shopOpen.isPortalVisible("door-shop-a")).toBe(true);
  });

  it("handles doorway thresholds conservatively and falls back cleanly on roomless layouts", () => {
    const layout = makeStationLayout();
    const graph = compileDeckVisibilityGraph(layout, "deck-0");

    // Standing right on the doorway threshold of door-shop-a (y = 0) includes both concourse-west and shop-a
    const inThreshold = computeInteriorVisibility(graph, {
      observerX: 2,
      observerY: 0,
      openDoorIds: new Set(["door-shop-a"]),
      mode: "visitor_scoped",
    });
    expect(inThreshold.observerRoomIds.has("concourse-west")).toBe(true);
    expect(inThreshold.observerRoomIds.has("shop-a")).toBe(true);

    // Roomless minimal layout falls back gracefully without throwing
    const roomless: LayoutDocument = {
      ...layout,
      rooms: [],
      partitions: [],
      openings: [],
    };
    const emptyGraph = compileDeckVisibilityGraph(roomless, "deck-0");
    const vis = computeInteriorVisibility(emptyGraph, {
      observerX: 2,
      observerY: 2,
      mode: "visitor_scoped",
    });
    expect(vis.isPointVisible(6, 2)).toBe(true);
  });

  it("shows one room through glass and never the room behind that one", () => {
    const layout = makeStationLayout();
    const glass = {
      id: "window-north",
      a: [1, 4] as [number, number],
      b: [3, 4] as [number, number],
      kind: "glazed" as const,
    };
    const graph = compileDeckVisibilityGraph(layout, "deck-0", {
      transparentPortals: [glass],
      glassDoorIds: new Set(["door-shop-a"]),
    });
    const from = (x: number, y: number, open: string[] = []) =>
      computeInteriorVisibility(graph, {
        observerX: x,
        observerY: y,
        openDoorIds: new Set(open),
        mode: "visitor_scoped",
      });

    // A shut glass door still shows the shop, a shut steel door still hides the vault.
    const concourse = from(1, 1);
    expect(concourse.isRoomVisible("shop-a")).toBe(true);
    expect(concourse.isRoomVisible("vault")).toBe(false);
    // The window shows the wing that the L-corner used to hide.
    expect(concourse.isRoomVisible("north-west-wing")).toBe(true);

    // From inside the shop the glass door shows the concourse and stops there: neither the open
    // passage nor the window beyond it carries the view further.
    const shop = from(2, -2);
    expect([...shop.visibleRoomIds].sort()).toEqual([
      "concourse-west",
      "shop-a",
    ]);
    // Opening the same door is a normal open way again.
    const opened = from(2, -2, ["door-shop-a"]);
    expect(opened.isRoomVisible("concourse-west")).toBe(true);
    expect(opened.isRoomVisible("north-west-wing")).toBe(true);
  });

  it("walks on through a room that has both a window and an open door", () => {
    const layout = makeStationLayout();
    // Glass beside the open passage between the two concourse rooms.
    const graph = compileDeckVisibilityGraph(layout, "deck-0", {
      transparentPortals: [
        { id: "pane", a: [4, 0.5], b: [4, 1.5], kind: "glazed" },
      ],
    });
    const vis = computeInteriorVisibility(graph, {
      observerX: 1,
      observerY: 1,
      openDoorIds: new Set(),
      mode: "visitor_scoped",
    });
    expect(vis.isRoomVisible("concourse-east")).toBe(true);
    expect(vis.isRoomVisible("north-corridor")).toBe(true);
  });
});
