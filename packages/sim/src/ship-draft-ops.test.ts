import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  ROOM_DRESSING_SEED_MAX,
  blankShipPrefab,
  canonicalShipPrefabJson,
  deriveInterior,
  prefabOrigin,
  readShipPrefab,
  resolveRoomDressingSeed,
  roomDressingChoice,
  validateShipPrefab,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  SHIP_DRAFT_FURNISHING_KNOWN_DESIGN_IDS,
  SERVICE_PIPE_CHANNELS,
  applyShipDraftOperation,
  parseShipDraftOperationJson,
  shipDraftFurnishingFootprint,
  shipDraftFurnishingKnownFootprint,
  shipDraftFurnishingPolygonShip,
  validateShipDraftFurnishings,
  validateShipServicePipes,
  type ShipDraftFurnishing,
  type ShipDraftState,
} from "./ship-draft-ops";
import {
  prefabConstructionDocument,
  prefabLayout,
  prefabToShipMetres,
  prefabWalkFrame,
  prefabWalkRoute,
} from "./prefab-construction";
import {
  prefabConstructionObstacles,
  prefabDeckObstacles,
} from "./prefab-deck-objects";
import { canOccupyDeck, sweepDeckCircle } from "./construction-collision";
import { planConstructionInstance } from "./construction-instance";
import {
  compileConstruction,
  readConstructionDraft,
} from "./construction-transactions";

const catalog = defaultPrefabComponentCatalog();

function makeBaseDraft(): ShipPrefabDocumentV1 {
  const doc = blankShipPrefab("test.s.draft", "Test Draft", "S", "federation");
  // Expand hull to 12x8 so rooms, doors, mounts, pipes and furnishings have clean space.
  const tiles = [];
  for (let x = 0; x < 12; x++)
    for (let y = 0; y < 8; y++)
      tiles.push({
        x,
        y,
        shape: "square" as const,
        rot: 0 as const,
        reflected: false,
      });
  doc.volumes[0].tiles = tiles;
  doc.rooms = [
    {
      id: "bridge",
      label: "BRIDGE",
      type: "bridge",
      deck: 0,
      rect: [6, 0, 12, 8],
    },
  ];
  return doc;
}

function makeTwoDeckDraft(): ShipPrefabDocumentV1 {
  const base = makeBaseDraft();
  const upperTiles = [];
  for (let x = 2; x < 10; x++)
    for (let y = 1; y < 7; y++)
      upperTiles.push({
        x,
        y,
        shape: "square" as const,
        rot: 0 as const,
        reflected: false,
      });
  return {
    ...base,
    id: "test.s.multideck-ops",
    decks: [
      { index: 0, name: "Main deck" },
      { index: 1, name: "Upper deck" },
    ],
    volumes: [
      ...base.volumes,
      {
        id: "hull-d1",
        kind: "hull",
        height: "deck",
        deck: 1,
        tiles: upperTiles,
        spine: false,
        logo: false,
      },
    ],
    rooms: [
      ...base.rooms,
      {
        id: "quarters-d1",
        label: "UPPER QUARTERS",
        type: "quarters",
        deck: 1,
        rect: [2, 1, 10, 7],
      },
    ],
  };
}

describe("ship-draft-ops pure operations (#188)", () => {
  it("stamps rooms within deck envelope and rejects overlap, out-of-envelope and auto-decor fields", () => {
    const base = makeBaseDraft();
    const s1 = applyShipDraftOperation(
      base,
      {
        kind: "stamp_room",
        id: "cargo-aft",
        label: "CARGO BAY",
        type: "cargo",
        deckIndex: 0,
        bounds: [0, 0, 6, 8],
      },
      catalog,
    );
    expect(s1.document.rooms).toHaveLength(2);
    expect(s1.document.rooms.find((r) => r.id === "cargo-aft")?.rect).toEqual([
      0, 0, 6, 8,
    ]);
    // Input document must never be mutated.
    expect(base.rooms).toHaveLength(1);

    // Updating an existing room by id succeeds cleanly.
    const s2 = applyShipDraftOperation(
      s1,
      {
        kind: "stamp_room",
        id: "cargo-aft",
        label: "AFT HOLD",
        type: "cargo",
        deckIndex: 0,
        bounds: [0, 0, 6, 6],
      },
      catalog,
    );
    expect(s2.document.rooms.find((r) => r.id === "cargo-aft")?.label).toBe(
      "AFT HOLD",
    );

    // Overlap with bridge is rejected.
    expect(() =>
      applyShipDraftOperation(
        s1,
        {
          kind: "stamp_room",
          id: "overlap",
          label: "OVERLAP",
          type: "quarters",
          deckIndex: 0,
          bounds: [5, 0, 8, 4],
        },
        catalog,
      ),
    ).toThrow(/room\.overlap/);

    // Exceeding deck envelope is rejected.
    expect(() =>
      applyShipDraftOperation(
        base,
        {
          kind: "stamp_room",
          id: "outside",
          label: "OUTSIDE",
          type: "cargo",
          deckIndex: 0,
          bounds: [-2, 0, 4, 4],
        },
        catalog,
      ),
    ).toThrow(/envelope/);

    // Rejects auto-decor fields on operation JSON.
    expect(() =>
      parseShipDraftOperationJson(
        JSON.stringify({
          kind: "stamp_room",
          id: "r1",
          label: "R1",
          type: "cargo",
          deckIndex: 0,
          bounds: [0, 0, 4, 4],
          autoDecor: true,
        }),
      ),
    ).toThrow(/unknown field autoDecor/);
  });

  it("adds, updates and removes wall openings with clearance validation", () => {
    const base = makeBaseDraft();
    const withRoom = applyShipDraftOperation(
      base,
      {
        kind: "stamp_room",
        id: "cargo-aft",
        label: "CARGO",
        type: "cargo",
        deckIndex: 0,
        bounds: [0, 0, 6, 8],
      },
      catalog,
    );

    // Add a valid 2 m door along the x=6 partition between cargo and bridge.
    const withDoor = applyShipDraftOperation(
      withRoom,
      {
        kind: "set_wall_opening",
        id: "door-main",
        deckIndex: 0,
        a: [6, 3],
        b: [6, 5],
        edgeType: "door.standard",
      },
      catalog,
    );
    expect(withDoor.document.edges).toHaveLength(1);
    expect(withDoor.document.edges[0].type).toBe("door.standard");

    // Update the same door id to a blast door.
    const withBlast = applyShipDraftOperation(
      withDoor,
      {
        kind: "set_wall_opening",
        id: "door-main",
        deckIndex: 0,
        a: [6, 3],
        b: [6, 5],
        edgeType: "door.blast",
      },
      catalog,
    );
    expect(withBlast.document.edges).toHaveLength(1);
    expect(withBlast.document.edges[0].type).toBe("door.blast");

    // Reject a door on the exterior hull boundary (no walkable floor on outside).
    expect(() =>
      applyShipDraftOperation(
        withRoom,
        {
          kind: "set_wall_opening",
          id: "bad-ext-door",
          deckIndex: 0,
          a: [0, 3],
          b: [0, 5],
          edgeType: "door.standard",
        },
        catalog,
      ),
    ).toThrow(/clearance/);

    // A single door is allowed, a three metre one is not.
    expect(
      applyShipDraftOperation(
        withRoom,
        {
          kind: "set_wall_opening",
          id: "single-door",
          deckIndex: 0,
          a: [6, 3],
          b: [6, 4],
          edgeType: "door.standard",
        },
        catalog,
      ).document.edges,
    ).toHaveLength(1);
    expect(() =>
      applyShipDraftOperation(
        withRoom,
        {
          kind: "set_wall_opening",
          id: "wide-door",
          deckIndex: 0,
          a: [6, 2],
          b: [6, 5],
          edgeType: "door.standard",
        },
        catalog,
      ),
    ).toThrow(/door-module/);

    // Remove the door.
    const removed = applyShipDraftOperation(
      withBlast,
      {
        kind: "set_wall_opening",
        id: "door-main",
        deckIndex: 0,
        remove: true,
      },
      catalog,
    );
    expect(removed.document.edges).toHaveLength(0);

    // Removing a non-existent opening fails.
    expect(() =>
      applyShipDraftOperation(
        removed,
        {
          kind: "set_wall_opening",
          id: "missing-door",
          deckIndex: 0,
          remove: true,
        },
        catalog,
      ),
    ).toThrow(/not found/);
  });

  it("places and removes mounts enforcing class budget, non-overlap and roof-mount clearance", () => {
    const wren = prefabById("fed.s.wren")!;
    const engineComp = wren.mounts.find(
      (m) => m.attach === "face" && m.normal === "aft",
    )!.component;
    const roofWeapon = wren.mounts.find((m) => m.attach === "top" && m.tile)!;
    const roofTile = wren.mountTiles!.find((t) => t.id === roofWeapon.tile)!;

    const base = makeBaseDraft();
    // Place aft engine on the x=0 aft face.
    const withEngine = applyShipDraftOperation(
      base,
      {
        kind: "place_mount",
        id: "engine-aft-1",
        component: engineComp,
        attach: "face",
        at: [0, 4],
        normal: "aft",
      },
      catalog,
    );
    expect(withEngine.document.mounts).toHaveLength(1);

    // Overlapping engine on same spot is rejected.
    expect(() =>
      applyShipDraftOperation(
        withEngine,
        {
          kind: "place_mount",
          id: "engine-aft-overlap",
          component: engineComp,
          attach: "face",
          at: [0, 4],
          normal: "aft",
        },
        catalog,
      ),
    ).toThrow(/mount\.overlap/);

    // Place a roof mount with its mountTile on open deck-0 roof.
    const withRoof = applyShipDraftOperation(
      withEngine,
      {
        kind: "place_mount",
        id: "roof-gun-1",
        component: roofWeapon.component,
        attach: "top",
        at: [1, 1],
        mountTile: {
          id: "tile-1",
          kind: roofTile.kind,
          size: roofTile.size,
          at: [1, 1],
          facing: "fore",
        },
      },
      catalog,
    );
    expect(withRoof.document.mounts).toHaveLength(2);
    expect(withRoof.document.mountTiles).toHaveLength(1);

    // Roof mount clearance: placing a roof mount under deck 1 fails with roof-blocked!
    const multi = makeTwoDeckDraft();
    expect(() =>
      applyShipDraftOperation(
        multi,
        {
          kind: "place_mount",
          id: "blocked-gun",
          component: roofWeapon.component,
          attach: "top",
          at: [4, 3],
          mountTile: {
            id: "blocked-tile",
            kind: roofTile.kind,
            size: roofTile.size,
            at: [4, 3],
            facing: "fore",
          },
        },
        catalog,
      ),
    ).toThrow(/roof-blocked/);

    // Origin stays anchored to deck 0.
    expect(prefabOrigin(multi)).toEqual(prefabOrigin(base));

    // Removing mount with removeTile cleans up both mount and empty tile.
    const removed = applyShipDraftOperation(
      withRoof,
      { kind: "remove_mount", id: "roof-gun-1", removeTile: true },
      catalog,
    );
    expect(removed.document.mounts).toHaveLength(1);
    expect(removed.document.mountTiles).toHaveLength(0);
  });

  it("routes and validates under-floor service pipes across all 5 channels", () => {
    let state: ShipDraftState = {
      document: makeTwoDeckDraft(),
      servicePipes: [],
      furnishings: [],
    };
    for (let i = 0; i < SERVICE_PIPE_CHANNELS.length; i++) {
      const channel = SERVICE_PIPE_CHANNELS[i];
      state = applyShipDraftOperation(
        state,
        {
          kind: "route_service_pipe",
          id: `pipe-${channel}`,
          deckIndex: i < 3 ? 0 : 1,
          channel,
          waypoints:
            i < 3
              ? [
                  [1, 1 + i],
                  [8, 1 + i],
                  [8, 2 + i],
                ]
              : [
                  [3, 2 + (i - 3)],
                  [8, 2 + (i - 3)],
                ],
        },
        catalog,
      );
    }
    expect(state.servicePipes).toHaveLength(5);

    // Reject diagonal pipe segment.
    expect(() =>
      applyShipDraftOperation(
        state,
        {
          kind: "route_service_pipe",
          id: "diag-pipe",
          deckIndex: 0,
          channel: "power",
          waypoints: [
            [1, 1],
            [3, 3],
          ],
        },
        catalog,
      ),
    ).toThrow(/orthogonal/);

    // Reject pipe outside deck bounds.
    expect(() =>
      applyShipDraftOperation(
        state,
        {
          kind: "route_service_pipe",
          id: "oob-pipe",
          deckIndex: 1,
          channel: "coolant",
          waypoints: [
            [0, 0],
            [4, 0],
          ],
        },
        catalog,
      ),
    ).toThrow(/outside deck 1/);

    // Reject self-overlapping backtracking pipe.
    expect(() =>
      applyShipDraftOperation(
        state,
        {
          kind: "route_service_pipe",
          id: "backtrack",
          deckIndex: 0,
          channel: "data",
          waypoints: [
            [2, 2],
            [6, 2],
            [4, 2],
          ],
        },
        catalog,
      ),
    ).toThrow(/overlaps itself/);

    // Reject pipe exceeding waypoint limit.
    const tooManyWaypoints: [number, number][] = Array.from(
      { length: 65 },
      (_, k) => [1 + (k % 2), 1 + Math.floor(k / 2)],
    );
    expect(() =>
      validateShipServicePipes(state.document, [
        {
          id: "too-long",
          deckIndex: 0,
          channel: "power",
          waypoints: tooManyWaypoints,
        },
      ]),
    ).toThrow(/waypoints/);

    // Remove a service pipe.
    const afterRemove = applyShipDraftOperation(
      state,
      {
        kind: "route_service_pipe",
        id: "pipe-power",
        deckIndex: 0,
        channel: "power",
        remove: true,
      },
      catalog,
    );
    expect(afterRemove.servicePipes).toHaveLength(4);
  });

  it("places, moves and removes room furnishings with bounds, overlap, approach and zero auto-decor checks", () => {
    const base = makeTwoDeckDraft();
    const s1 = applyShipDraftOperation(
      base,
      {
        kind: "place_furnishing",
        deckIndex: 1,
        placementId: "table-upper-1",
        objectId: "pale-studless.table.standard",
        x: 5,
        y: 3.5,
        yaw: 0,
        footprintM: [1.2, 0.8],
      },
      catalog,
    );
    expect(s1.furnishings).toHaveLength(1);

    // Reject duplicate placementId.
    expect(() =>
      applyShipDraftOperation(
        s1,
        {
          kind: "place_furnishing",
          deckIndex: 1,
          placementId: "table-upper-1",
          objectId: "pale-studless.table.standard",
          x: 7,
          y: 3.5,
          yaw: 0,
        },
        catalog,
      ),
    ).toThrow(/already exists/);

    // Reject overlapping furnishing on same deck.
    expect(() =>
      applyShipDraftOperation(
        s1,
        {
          kind: "place_furnishing",
          deckIndex: 1,
          placementId: "sofa-overlap",
          objectId: "shipyard.equipment.lounge-sofa",
          x: 5.4,
          y: 3.5,
          yaw: 0,
          footprintM: [1.0, 1.0],
        },
        catalog,
      ),
    ).toThrow(/overlaps table-upper-1/);

    // Reject furnishing outside room / deck bounds.
    expect(() =>
      applyShipDraftOperation(
        s1,
        {
          kind: "place_furnishing",
          deckIndex: 1,
          placementId: "oob-chair",
          objectId: "chair.crew",
          x: 0.5,
          y: 0.5,
          yaw: 0,
        },
        catalog,
      ),
    ).toThrow(/outside deck 1/);

    // Move furnishing to a valid new pose on deck 1.
    const s2 = applyShipDraftOperation(
      s1,
      {
        kind: "move_furnishing",
        deckIndex: 1,
        placementId: "table-upper-1",
        x: 7.5,
        y: 4.5,
        yaw: Math.PI / 2,
      },
      catalog,
    );
    expect(s2.furnishings[0].x).toBe(7.5);
    expect(s2.furnishings[0].y).toBe(4.5);

    // Remove furnishing.
    const s3 = applyShipDraftOperation(
      s2,
      {
        kind: "remove_furnishing",
        placementId: "table-upper-1",
        deckIndex: 1,
      },
      catalog,
    );
    expect(s3.furnishings).toHaveLength(0);

    // Reject any auto-decor field on persisted furnishings or operation JSON.
    expect(() =>
      parseShipDraftOperationJson(
        JSON.stringify({
          kind: "place_furnishing",
          deckIndex: 1,
          placementId: "bad-decor",
          objectId: "chair.crew",
          x: 5,
          y: 4,
          yaw: 0,
          autoDecor: true,
        }),
      ),
    ).toThrow(/unknown field autoDecor/);
    expect(() =>
      validateShipDraftFurnishings(
        base,
        [
          {
            placementId: "f1",
            deckIndex: 1,
            objectId: "chair.crew",
            x: 5,
            y: 4,
            yaw: 0,
            decorSeed: 42,
          } as never,
        ],
        catalog,
      ),
    ).toThrow(/unknown field decorSeed/);
  });

  it("compiles drafts with servicePipes and furnishings through prefabConstructionDocument and readConstructionDraft without altering single-deck legacy hashes", () => {
    // Legacy single-deck pin hash remains byte-for-byte unchanged when extensions are absent.
    const wren = prefabById("fed.s.wren")!;
    const wrenDoc = prefabConstructionDocument(wren, catalog);
    expect("servicePipes" in wrenDoc.prefab).toBe(false);
    expect("furnishings" in wrenDoc.prefab).toBe(false);

    // Multi-deck draft with servicePipes + furnishings compiles and verifies strictly.
    let state: ShipDraftState = {
      document: makeTwoDeckDraft(),
      servicePipes: [],
      furnishings: [],
    };
    state = applyShipDraftOperation(
      state,
      {
        kind: "route_service_pipe",
        id: "bus-power",
        deckIndex: 0,
        channel: "power",
        waypoints: [
          [1, 4],
          [10, 4],
        ],
      },
      catalog,
    );
    state = applyShipDraftOperation(
      state,
      {
        kind: "place_furnishing",
        deckIndex: 1,
        placementId: "upper-table",
        objectId: "pale-studless.table.standard",
        x: 6,
        y: 4,
        yaw: 0,
        footprintM: [1.0, 0.8],
      },
      catalog,
    );
    const compiled = prefabConstructionDocument(
      state.document,
      catalog,
      { allowMultiDeck: true },
      { servicePipes: state.servicePipes, furnishings: state.furnishings },
    );
    expect(compiled.prefab.servicePipes).toHaveLength(1);
    expect(compiled.prefab.furnishings).toHaveLength(1);
    const draft = readConstructionDraft(JSON.stringify(compiled));
    expect(draft.sha256).toHaveLength(64);
    const snapshot = compileConstruction(draft.canonical);
    expect(snapshot.readiness.geometry).toBe(true);
    expect(snapshot.readiness.nativeFloors).toBe(true);

    // Tampered auto-decor field inside prefab binding is rejected by readConstructionDraft.
    const tampered = JSON.parse(draft.canonical);
    tampered.prefab.furnishings[0].autoDecor = true;
    expect(() => readConstructionDraft(JSON.stringify(tampered))).toThrow(
      /unknown field autoDecor/,
    );
  });

  it("persists validated cosmetic per-room dressingSeed choices without affecting layout, collision, furnishings, or legacy blueprint hashes", () => {
    const wren = prefabById("fed.s.wren")!;
    const wrenBefore = canonicalShipPrefabJson(wren);
    const wrenDraftBefore = readConstructionDraft(
      JSON.stringify(prefabConstructionDocument(wren, catalog)),
    );
    expect(wren.rooms.every((r) => !("dressingSeed" in r))).toBe(true);
    expect(canonicalShipPrefabJson(readShipPrefab(wren))).toBe(wrenBefore);

    const baseState: ShipDraftState = {
      document: makeTwoDeckDraft(),
      servicePipes: [],
      furnishings: [],
    };
    const baseLayout = JSON.stringify(
      prefabLayout(baseState.document, catalog),
    );
    const baseWalk = JSON.stringify(
      prefabWalkFrame(baseState.document, catalog),
    );

    const secondRoomId = baseState.document.rooms[1]!.id;
    const seeded = applyShipDraftOperation(
      baseState,
      {
        kind: "set_room_dressing",
        roomId: "bridge",
        mode: "seed",
        seed: 42,
      },
      catalog,
    );
    expect(roomDressingChoice(seeded.document, "bridge")).toBe(42);
    expect(roomDressingChoice(seeded.document, secondRoomId)).toBeUndefined();
    expect(seeded.furnishings).toEqual([]);
    expect(JSON.stringify(prefabLayout(seeded.document, catalog))).toBe(
      baseLayout,
    );
    expect(JSON.stringify(prefabWalkFrame(seeded.document, catalog))).toBe(
      baseWalk,
    );

    const disabled = applyShipDraftOperation(
      seeded,
      {
        kind: "set_room_dressing",
        roomId: secondRoomId,
        mode: "disabled",
      },
      catalog,
    );
    expect(roomDressingChoice(disabled.document, "bridge")).toBe(42);
    expect(roomDressingChoice(disabled.document, secondRoomId)).toBeNull();
    const lookup = resolveRoomDressingSeed(disabled.document, 7);
    expect(lookup("bridge")).toBe(42);
    expect(lookup(secondRoomId)).toBeNull();
    expect(lookup("unknown-room")).toBe(7);

    // Re-stamping an existing room preserves its dressingSeed.
    const restamped = applyShipDraftOperation(
      disabled,
      {
        kind: "stamp_room",
        id: "bridge",
        label: "COMMAND",
        type: "bridge",
        deckIndex: 0,
        bounds: [6, 0, 12, 8],
      },
      catalog,
    );
    expect(roomDressingChoice(restamped.document, "bridge")).toBe(42);

    // Resetting to "default" removes dressingSeed completely, restoring the exact legacy SHA.
    const reset = applyShipDraftOperation(
      applyShipDraftOperation(
        disabled,
        { kind: "set_room_dressing", roomId: "bridge", mode: "default" },
        catalog,
      ),
      { kind: "set_room_dressing", roomId: secondRoomId, mode: "default" },
      catalog,
    );
    expect("dressingSeed" in reset.document.rooms[0]!).toBe(false);
    expect("dressingSeed" in reset.document.rooms[1]!).toBe(false);
    const resetSha = readConstructionDraft(
      JSON.stringify(
        prefabConstructionDocument(reset.document, catalog, {
          allowMultiDeck: true,
        }),
      ),
    ).sha256;
    const baseSha = readConstructionDraft(
      JSON.stringify(
        prefabConstructionDocument(baseState.document, catalog, {
          allowMultiDeck: true,
        }),
      ),
    ).sha256;
    expect(resetSha).toBe(baseSha);

    // Reject invalid seeds, modes, rooms, and authoredGameplay profiles.
    expect(() =>
      applyShipDraftOperation(
        baseState,
        {
          kind: "set_room_dressing",
          roomId: "missing",
          mode: "disabled",
        },
        catalog,
      ),
    ).toThrow(/Room missing not found/);
    expect(() =>
      applyShipDraftOperation(
        baseState,
        {
          kind: "set_room_dressing",
          roomId: "bridge",
          mode: "seed",
        },
        catalog,
      ),
    ).toThrow(/seed is required/);
    expect(() =>
      applyShipDraftOperation(
        baseState,
        {
          kind: "set_room_dressing",
          roomId: "bridge",
          mode: "disabled",
          seed: 5,
        },
        catalog,
      ),
    ).toThrow(/seed is not allowed/);
    expect(() =>
      applyShipDraftOperation(
        baseState,
        {
          kind: "set_room_dressing",
          roomId: "bridge",
          mode: "seed",
          seed: -1,
        },
        catalog,
      ),
    ).toThrow(/integer/);
    expect(() =>
      applyShipDraftOperation(
        baseState,
        {
          kind: "set_room_dressing",
          roomId: "bridge",
          mode: "seed",
          seed: ROOM_DRESSING_SEED_MAX + 1,
        },
        catalog,
      ),
    ).toThrow(/integer/);
    expect(() =>
      applyShipDraftOperation(
        baseState,
        {
          kind: "set_room_dressing",
          roomId: "bridge",
          mode: "seed",
          seed: 1.5,
        },
        catalog,
      ),
    ).toThrow(/integer/);

    const badDoc = structuredClone(wren) as any;
    badDoc.rooms[0].dressingSeed = "abc";
    expect(() => readShipPrefab(badDoc)).toThrow(/dressingSeed/);
    badDoc.rooms[0].dressingSeed = -5;
    expect(() => readShipPrefab(badDoc)).toThrow(/dressingSeed/);

    const wayfarer = PREFAB_SHIPS.find((p) => p.authoredGameplay)!;
    const tamperedWayfarer = structuredClone(wayfarer);
    tamperedWayfarer.rooms[0]!.dressingSeed = 7;
    expect(
      validateShipPrefab(tamperedWayfarer, catalog).some(
        (i) => i.severity === "error" && i.code === "room.dressing.authored",
      ),
    ).toBe(true);
    expect(() =>
      applyShipDraftOperation(
        tamperedWayfarer,
        {
          kind: "set_room_dressing",
          roomId: wayfarer.rooms[0]!.id,
          mode: "disabled",
        },
        catalog,
      ),
    ).toThrow(/authored/i);

    expect(
      readConstructionDraft(
        JSON.stringify(prefabConstructionDocument(wren, catalog)),
      ).sha256,
    ).toBe(wrenDraftBefore.sha256);
  });

  it("enforces objectId footprint policy, exact rotated deck-0 collision, walkaround, and spawn/approach safety for persisted ShipDraftFurnishings", () => {
    // ObjectId policy: all 14 room-grammar/fixture designs resolve to known server footprints,
    // explicit footprintM overrides (e.g. Orbital props), and unknown ids fall back to 1x1 m.
    expect(SHIP_DRAFT_FURNISHING_KNOWN_DESIGN_IDS).toContain(
      "shipyard.equipment.crew-bunk",
    );
    expect(SHIP_DRAFT_FURNISHING_KNOWN_DESIGN_IDS).toContain(
      "shipyard.equipment.hydroponics",
    );
    expect(SHIP_DRAFT_FURNISHING_KNOWN_DESIGN_IDS).toContain(
      "cargo.fluid.medium",
    );
    expect(
      shipDraftFurnishingKnownFootprint("shipyard.equipment.crew-bunk"),
    ).toEqual([2, 1]);
    expect(
      shipDraftFurnishingFootprint({
        objectId: "prop.props_workrooms.workbench",
        footprintM: [2.2, 0.8],
      }),
    ).toEqual([2.2, 0.8]);
    expect(
      shipDraftFurnishingFootprint({
        objectId: "prop.props_workrooms.workbench",
      }),
    ).toEqual([1, 1]);

    // Build a clean single-deck ship with a wide open deck-0 room (`corridor` has no auto sockets)
    // alongside `bridge` (which supplies the pilot station & preferred spawn).
    const baseDoc = makeBaseDraft();
    let state: ShipDraftState = {
      document: baseDoc,
      servicePipes: [],
      furnishings: [],
    };
    state = applyShipDraftOperation(
      state,
      {
        kind: "stamp_room",
        id: "hall",
        label: "MAIN HALL",
        type: "corridor",
        deckIndex: 0,
        bounds: [0, 0, 6, 8],
      },
      catalog,
    );

    // Place a rotated Orbital furnishing with explicit footprintM in open space on playable deck 0.
    const yaw = Math.PI / 4;
    const placed = applyShipDraftOperation(
      state,
      {
        kind: "place_furnishing",
        deckIndex: 0,
        placementId: "bench-diag",
        objectId: "prop.props_workrooms.workbench",
        x: 3,
        y: 4,
        yaw,
        footprintM: [2.0, 0.8],
      },
      catalog,
    );
    expect(placed.furnishings).toHaveLength(1);

    const compiled = prefabConstructionDocument(
      placed.document,
      catalog,
      undefined,
      { furnishings: placed.furnishings },
    );
    const obstacles = prefabConstructionObstacles(compiled, {}, "deck-0")!;
    const benchObs = obstacles.find(
      (o) => o.id === "prefab-furnishing:bench-diag",
    );
    expect(benchObs).toBeDefined();
    expect(benchObs!.definitionId).toBe("prop.props_workrooms.workbench");
    expect(benchObs!.vertices).toEqual(
      shipDraftFurnishingPolygonShip(placed.document, placed.furnishings[0]!),
    );

    const frame = prefabWalkFrame(
      placed.document,
      catalog,
      {},
      placed.furnishings,
      0,
    );
    const toShip = prefabToShipMetres(placed.document);
    const centerShip = toShip([3, 4]);
    expect(
      canOccupyDeck(
        frame,
        { shipId: frame.shipId, deckId: frame.deckId, position: centerShip },
        0.3,
      ),
    ).toBe(false);

    // Exact rotated footprint check: the AABB of a 2.0x0.8 m box at 45° spans ±0.99 m,
    // so offset (-0.75, +0.75) in plan lies INSIDE the AABB yet outside the rotated strip.
    const aabbCornerOutsideObb = toShip([3 - 0.75, 4 + 0.75]);
    expect(
      canOccupyDeck(
        frame,
        {
          shipId: frame.shipId,
          deckId: frame.deckId,
          position: aabbCornerOutsideObb,
        },
        0.3,
      ),
    ).toBe(true);

    // Direct walk into the furnishing stops before penetrating; A* walkaround routes around it.
    const startShip = toShip([1, 4]);
    const endShip = toShip([5, 4]);
    const direct = sweepDeckCircle(
      frame,
      { shipId: frame.shipId, deckId: frame.deckId, position: startShip },
      [endShip[0] - startShip[0], endShip[1] - startShip[1]],
      0.3,
    );
    expect(direct.contacts.length).toBeGreaterThan(0);
    expect(
      direct.contacts.some((id) => id.includes("prefab-furnishing:bench-diag")),
    ).toBe(true);
    expect(
      Math.hypot(
        direct.position[0] - endShip[0],
        direct.position[1] - endShip[1],
      ),
    ).toBeGreaterThan(0.5);

    const route = prefabWalkRoute(
      placed.document,
      catalog,
      startShip,
      endShip,
      0.3,
      {},
      placed.furnishings,
      0,
    );
    expect(route.length).toBeGreaterThan(1);
    expect(route[route.length - 1]).toEqual(endShip);

    // planConstructionInstance spawns safely clear of persisted furnishings.
    const snap = compileConstruction(JSON.stringify(compiled));
    let seq = 0;
    const plan = planConstructionInstance(
      snap,
      {
        blueprintRevisionId: "bp-furn-sim",
        expectedBlueprintSha256: snap.sha256,
        sourceDeckId: "deck-0",
        bodyRadiusM: 0.3,
        bodyHeightM: 1.8,
        perimeterHalfWidthM: 0,
        partitionHalfWidthM: 0,
        objectCollisionBindings: [],
      },
      () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
    );
    expect(
      canOccupyDeck(
        frame,
        {
          shipId: frame.shipId,
          deckId: frame.deckId,
          position: plan.spawn.positionM,
        },
        0.3,
      ),
    ).toBe(true);

    // Reject straddling an interior partition while allowing flush wall contact.
    const withPartition = applyShipDraftOperation(
      state,
      {
        kind: "set_wall_opening",
        id: "mid-wall",
        deckIndex: 0,
        a: [3, 0],
        b: [3, 8],
        edgeType: "wall.full",
      },
      catalog,
    );
    expect(() =>
      applyShipDraftOperation(
        withPartition,
        {
          kind: "place_furnishing",
          deckIndex: 0,
          placementId: "wall-straddle",
          objectId: "pale-studless.table.standard",
          x: 3,
          y: 4,
          yaw: 0,
        },
        catalog,
      ),
    ).toThrow(/partition/);

    const flushAgainstWall = applyShipDraftOperation(
      withPartition,
      {
        kind: "place_furnishing",
        deckIndex: 0,
        placementId: "wall-flush",
        objectId: "shipyard.equipment.wall-locker",
        x: 2.5,
        y: 4,
        yaw: 0,
      },
      catalog,
    );
    expect(flushAgainstWall.furnishings).toHaveLength(1);
    expect(() =>
      applyShipDraftOperation(
        withPartition,
        {
          kind: "place_furnishing",
          deckIndex: 0,
          placementId: "crate-as-furniture",
          objectId: "cargo.standard.medium",
          x: 2.5,
          y: 4,
          yaw: 0,
        },
        catalog,
      ),
    ).toThrow(/cargo, not furniture/);

    // Reject overlapping a derived room socket on Wren, and keep legacy Wren obstacles unchanged.
    const wren = prefabById("fed.s.wren")!;
    const wrenDoc = prefabConstructionDocument(wren, catalog);
    expect(prefabDeckObstacles(wren, catalog)).toEqual(
      prefabConstructionObstacles(wrenDoc, {}, "deck-0"),
    );
    const wrenInterior = deriveInterior(wren, 0, catalog);
    const derivedSocket = wrenInterior.sockets.find((s) => !s.fixture)!;
    expect(() =>
      validateShipDraftFurnishings(
        wren,
        [
          {
            placementId: "socket-clash",
            deckIndex: 0,
            objectId: "cargo.standard.medium",
            x: derivedSocket.at[0] + derivedSocket.size[0] / 2,
            y: derivedSocket.at[1] + derivedSocket.size[1] / 2,
            yaw: 0,
            footprintM: [0.25, 0.25],
          },
        ],
        catalog,
      ),
    ).toThrow(/overlaps|approach|room/);

    // Reject blocking a door approach clearance on Wren and pilot-approach on our bridge draft.
    const wrenStation = wrenInterior.station!;
    expect(() =>
      validateShipDraftFurnishings(
        wren,
        [
          {
            placementId: "door-blocker",
            deckIndex: 0,
            objectId: "cargo.standard.medium",
            x: wrenStation.at[0] - 0.875,
            y: wrenStation.at[1],
            yaw: 0,
            footprintM: [0.4, 0.4],
          },
        ],
        catalog,
      ),
    ).toThrow(/approach clearance/);

    const baseStation = deriveInterior(baseDoc, 0, catalog).station!;
    expect(() =>
      validateShipDraftFurnishings(
        baseDoc,
        [
          {
            placementId: "pilot-blocker",
            deckIndex: 0,
            objectId: "cargo.standard.medium",
            x: baseStation.at[0] - 0.875,
            y: baseStation.at[1],
            yaw: 0,
            footprintM: [0.4, 0.4],
          },
        ],
        catalog,
      ),
    ).toThrow(/pilot-approach/);

    // Reject draft furnishings on fixed authoredGameplay (Wayfarer) profiles.
    const wayfarer = PREFAB_SHIPS.find((p) => p.authoredGameplay)!;
    const badWayfarerFurnishing: ShipDraftFurnishing = {
      placementId: "wf-extra",
      deckIndex: 0,
      objectId: "cargo.standard.medium",
      x: 1,
      y: 0,
      yaw: 0,
    };
    expect(() =>
      validateShipDraftFurnishings(wayfarer, [badWayfarerFurnishing], catalog),
    ).toThrow(/authored/i);
  });
});
