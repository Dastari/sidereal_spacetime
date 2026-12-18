import { describe, expect, it } from "vitest";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compilePrefabShipSystems } from "./prefab-ship-systems";
import { SHIP_SYSTEMS_MODES } from "./ship-systems";
import {
  SHIP_SERVICE_ROUTE_LIMITS,
  allocateShipChannelViaRoutes,
  assertValidFeedthroughCoords,
  assertValidServiceNetworkKind,
  deriveDefaultPrefabServiceGraph,
  derivePrefabServiceEndpoints,
  feedthroughIntersectsCircle,
  isPointWithinDeckBounds,
  parseAndValidateRouteWaypoints,
  pointToSegmentDistance2D,
  routeIntersectsCircle,
  serviceFeedthroughKey,
  serviceRouteKey,
  serviceRouteReceiptKey,
  validateShipServiceGraph,
} from "./ship-service-routes";

describe("ship-service-routes pure rules", () => {
  it("validates keys, network kinds, feedthrough coords, and orthogonal waypoints", () => {
    expect(serviceRouteKey("ship-1", "pwr-main")).toBe("ship-1/pwr-main");
    expect(serviceFeedthroughKey("ship-1", "ft-01")).toBe("ship-1/ft-01");
    expect(serviceRouteReceiptKey("char-1", "op-1")).toBe("char-1:op-1");
    expect(assertValidServiceNetworkKind("power")).toBe("power");
    expect(assertValidServiceNetworkKind("life_support")).toBe("life_support");
    expect(() => assertValidServiceNetworkKind("plasma")).toThrow(
      /Unsupported service network kind/,
    );
    expect(assertValidFeedthroughCoords(1.5, -2.25)).toEqual([1.5, -2.25]);
    expect(() => assertValidFeedthroughCoords(Number.NaN, 0)).toThrow(/finite/);
    expect(() => assertValidFeedthroughCoords(500, 0)).toThrow(/exceed/);

    const pts = parseAndValidateRouteWaypoints("[[0,0],[4,0],[4,3]]");
    expect(pts).toEqual([
      [0, 0],
      [4, 0],
      [4, 3],
    ]);

    // Reject diagonal segments, single point, zero-length, oversize, bad JSON.
    expect(() => parseAndValidateRouteWaypoints("[[0,0],[2,2]]")).toThrow(
      /orthogonal/,
    );
    expect(() => parseAndValidateRouteWaypoints("[[0,0]]")).toThrow(
      /between 2/,
    );
    expect(() => parseAndValidateRouteWaypoints("[[1,1],[1,1]]")).toThrow(
      /zero length/,
    );
    expect(() =>
      parseAndValidateRouteWaypoints(
        JSON.stringify(
          Array.from(
            { length: SHIP_SERVICE_ROUTE_LIMITS.maxWaypoints + 1 },
            (_, i) => [i, 0],
          ),
        ),
      ),
    ).toThrow(/between 2/);
    expect(() =>
      parseAndValidateRouteWaypoints("[[0,0],[120,0],[120,120],[0,120]]"),
    ).toThrow(/total length/);
  });

  it("detects voxel-blast circle intersections against route segments and feedthroughs", () => {
    expect(pointToSegmentDistance2D(2, 0.2, 0, 0, 4, 0)).toBeCloseTo(0.2, 6);
    const waypoints: [number, number][] = [
      [0, 0],
      [6, 0],
      [6, 4],
    ];
    expect(routeIntersectsCircle(waypoints, 3, 0.25, 0.3)).toBe(true);
    expect(routeIntersectsCircle(waypoints, 3, 2.0, 0.3)).toBe(false);
    expect(feedthroughIntersectsCircle(6, 4, 6.2, 4.1, 0.3)).toBe(true);
    expect(feedthroughIntersectsCircle(6, 4, 9, 4, 0.3)).toBe(false);
  });

  it("allocates channel supply via allocateConstructionServices and cuts flow when severed", () => {
    const intact = allocateShipChannelViaRoutes({
      channel: "power",
      nodeIds: ["mount:reactor", "mount:core", "mount:engine"],
      routes: [
        {
          routeId: "r-core",
          deckId: "deck-0",
          networkKind: "power",
          fromNodeId: "mount:reactor",
          toNodeId: "mount:core",
          waypoints: [
            [0, 0],
            [2, 0],
          ],
          severed: false,
        },
        {
          routeId: "r-engine",
          deckId: "deck-0",
          networkKind: "power",
          fromNodeId: "mount:reactor",
          toNodeId: "mount:engine",
          waypoints: [
            [0, 0],
            [0, -4],
          ],
          severed: false,
        },
      ],
      supplies: [{ portId: "mount:reactor", availableQuantity: 1000 }],
      demands: [
        { portId: "mount:core", requestedQuantity: 200, priority: 255 },
        { portId: "mount:engine", requestedQuantity: 600, priority: 250 },
      ],
      seconds: 0.05,
    });
    expect(intact.deliveredFraction["mount:core"]).toBe(1);
    expect(intact.deliveredFraction["mount:engine"]).toBe(1);

    // Sever r-core: core loses power while engine keeps power.
    const severed = allocateShipChannelViaRoutes({
      channel: "power",
      nodeIds: ["mount:reactor", "mount:core", "mount:engine"],
      routes: [
        {
          routeId: "r-core",
          deckId: "deck-0",
          networkKind: "power",
          fromNodeId: "mount:reactor",
          toNodeId: "mount:core",
          waypoints: [
            [0, 0],
            [2, 0],
          ],
          severed: true,
        },
        {
          routeId: "r-engine",
          deckId: "deck-0",
          networkKind: "power",
          fromNodeId: "mount:reactor",
          toNodeId: "mount:engine",
          waypoints: [
            [0, 0],
            [0, -4],
          ],
          severed: false,
        },
      ],
      supplies: [{ portId: "mount:reactor", availableQuantity: 1000 }],
      demands: [
        { portId: "mount:core", requestedQuantity: 200, priority: 255 },
        { portId: "mount:engine", requestedQuantity: 600, priority: 250 },
      ],
      seconds: 0.05,
    });
    expect(severed.deliveredFraction["mount:core"]).toBe(0);
    expect(severed.deliveredFraction["mount:engine"]).toBe(1);
  });

  it("propagates multi-deck power through intact feedthroughs and cuts when feedthrough severed", () => {
    const run = (ftSevered: boolean) =>
      allocateShipChannelViaRoutes({
        channel: "power",
        nodeIds: ["mount:reactor", "mount:bridge-core"],
        routes: [
          {
            routeId: "d0-to-riser",
            deckId: "deck-0",
            networkKind: "power",
            fromNodeId: "mount:reactor",
            toNodeId: "feedthrough:ft-1@deck-0",
            waypoints: [
              [0, 0],
              [2, 0],
            ],
            severed: false,
          },
          {
            routeId: "riser-to-d1",
            deckId: "deck-1",
            networkKind: "power",
            fromNodeId: "feedthrough:ft-1@deck-1",
            toNodeId: "mount:bridge-core",
            waypoints: [
              [2, 0],
              [2, 3],
            ],
            severed: false,
          },
        ],
        feedthroughs: [
          {
            feedthroughId: "ft-1",
            fromDeckId: "deck-0",
            toDeckId: "deck-1",
            x: 2,
            y: 0,
            networkKind: "power",
            severed: ftSevered,
          },
        ],
        supplies: [{ portId: "mount:reactor", availableQuantity: 500 }],
        demands: [
          {
            portId: "mount:bridge-core",
            requestedQuantity: 100,
            priority: 255,
          },
        ],
        seconds: 1,
      });

    expect(run(false).deliveredFraction["mount:bridge-core"]).toBe(1);
    expect(run(true).deliveredFraction["mount:bridge-core"]).toBe(0);
  });

  it("derives tight ship-local deck bounds and typed service endpoints for fed.s.wren", () => {
    const wren = prefabById("fed.s.wren")!;
    const catalogRevision = defaultPrefabComponentCatalog().revision;
    const derived = derivePrefabServiceEndpoints(wren, catalogRevision);

    expect(derived.deckIds).toEqual(["deck-0"]);
    const bounds = derived.deckBoundsByDeck["deck-0"];
    expect(bounds.minX).toBe(-6.5);
    expect(bounds.maxX).toBe(6.5);
    expect(bounds.minY).toBe(-7);
    expect(bounds.maxY).toBe(7);
    expect(bounds.regions?.length).toBe(3);

    // Every exterior and interior mount anchor lies strictly inside Wren's deck bounds.
    for (const ep of derived.endpoints) {
      expect(isPointWithinDeckBounds(ep.x, ep.y, bounds)).toBe(true);
    }
    // Coordinates floating in vacuum far outside hull/wings are rejected.
    expect(isPointWithinDeckBounds(20, 0, bounds)).toBe(false);
    expect(isPointWithinDeckBounds(6, 5, bounds)).toBe(false);

    const byId = new Map(derived.endpoints.map((ep) => [ep.nodeId, ep]));
    expect(byId.get("mount:reactor")?.isProducerByKind.power).toBe(true);
    expect(byId.get("mount:core")?.isProducerByKind.data).toBe(true);
    expect(byId.get("mount:fuel")?.networkKinds).toEqual(["fluid"]);
    expect(byId.get("mount:fuel")?.isProducerByKind.fluid).toBe(true);
    expect(byId.get("mount:life")?.isProducerByKind.life_support).toBe(true);
    expect(byId.get("mount:rcs-stern-s")?.networkKinds).toEqual([
      "power",
      "data",
      "fluid",
    ]);
    expect(byId.get("mount:turret")?.networkKinds).toEqual(["power", "data"]);
    expect(byId.get("mount:sensor")?.networkKinds).toEqual(["power", "data"]);

    // Unsocketing a mount slot removes it from derived endpoints.
    const unsocketed = derivePrefabServiceEndpoints(wren, catalogRevision, [
      {
        mountId: "sensor",
        deckId: "deck-0",
        socketedItemId: "",
        componentDefinitionId: "",
      },
    ]);
    expect(unsocketed.endpoints.some((e) => e.nodeId === "mount:sensor")).toBe(
      false,
    );
  });

  it("derives valid, in-bounds baseline service graphs for fed.s.wren and ALL PREFAB_SHIPS preserving 100% power", () => {
    const catalogRevision = defaultPrefabComponentCatalog().revision;
    expect(PREFAB_SHIPS.length).toBeGreaterThan(0);

    for (const doc of PREFAB_SHIPS) {
      const derived = derivePrefabServiceEndpoints(doc, catalogRevision);
      const graph = deriveDefaultPrefabServiceGraph(doc, catalogRevision);
      expect(graph.routes.length).toBeGreaterThan(0);

      // Every generated route passes strict waypoint parsing and full graph validation.
      for (const r of graph.routes) {
        expect(
          parseAndValidateRouteWaypoints(JSON.stringify(r.waypoints)),
        ).toEqual(r.waypoints);
      }
      const validated = validateShipServiceGraph({
        routes: graph.routes,
        feedthroughs: graph.feedthroughs,
        deckIds: derived.deckIds,
        deckBoundsByDeck: derived.deckBoundsByDeck,
        endpoints: derived.endpoints,
      });
      expect(validated.routes.length).toBe(graph.routes.length);

      // Compiled ship systems under the derived baseline graph matches bus mode power delivery.
      const bus = compilePrefabShipSystems(doc, catalogRevision, []);
      const routed = compilePrefabShipSystems(doc, catalogRevision, [], {
        serviceRoutes: graph.routes,
        serviceFeedthroughs: graph.feedthroughs,
      });
      expect(routed.report.connectionMode).toBe("explicit");
      for (const mode of SHIP_SYSTEMS_MODES) {
        const busSupply = bus.report.power.modes[mode].supply;
        const routedSupply = routed.report.power.modes[mode].supply;
        for (const [nodeId, expected] of Object.entries(busSupply)) {
          expect(routedSupply[nodeId]).toBe(expected);
        }
      }
    }

    // Specific Wren power verification across core, helm, life support, and engines.
    const wren = prefabById("fed.s.wren")!;
    const wrenGraph = deriveDefaultPrefabServiceGraph(wren, catalogRevision);
    const wrenCompiled = compilePrefabShipSystems(wren, catalogRevision, [], {
      serviceRoutes: wrenGraph.routes,
      serviceFeedthroughs: wrenGraph.feedthroughs,
    });
    const cruiseSupply = wrenCompiled.report.power.modes.cruise.supply;
    expect(cruiseSupply["mount:core"]).toBe(1);
    expect(cruiseSupply["mount:helm"]).toBe(1);
    expect(cruiseSupply["mount:life"]).toBe(1);
    expect(cruiseSupply["mount:main-s"]).toBe(1);
    expect(cruiseSupply["mount:main-c"]).toBe(1);
    expect(cruiseSupply["mount:main-p"]).toBe(1);
    expect(cruiseSupply["mount:rcs-bow-s"]).toBe(1);
    expect(cruiseSupply["mount:rcs-stern-s"]).toBe(1);
  });

  it("validates atomic service graphs: canonicalizes mounts, allows junctions/feedthroughs, rejects bad endpoints & out-of-bounds", () => {
    const wren = prefabById("fed.s.wren")!;
    const catalogRevision = defaultPrefabComponentCatalog().revision;
    const derived = derivePrefabServiceEndpoints(wren, catalogRevision);
    const deckBoundsByDeck = {
      ...derived.deckBoundsByDeck,
      "deck-a-0": derived.deckBoundsByDeck["deck-0"],
      "deck-a-1": derived.deckBoundsByDeck["deck-0"],
    };
    const deckAliases = {
      "deck-a-0": "deck-0",
      "deck-0": "deck-0",
      "deck-a-1": "deck-1",
      "deck-1": "deck-1",
    };

    // Bare mount IDs canonicalize to mount:<id>; junctions & feedthroughs validate cleanly.
    const valid = validateShipServiceGraph({
      routes: [
        {
          routeId: "r-trunk",
          deckId: "deck-a-0",
          networkKind: "power",
          fromNodeId: "reactor",
          toNodeId: "junction:bus-1",
          waypoints: [
            [-2, -4.5],
            [0, -4.5],
            [0, 0],
          ],
        },
        {
          routeId: "r-riser",
          deckId: "deck-a-0",
          networkKind: "power",
          fromNodeId: "junction:bus-1",
          toNodeId: "feedthrough:ft-1@deck-a-0",
          waypoints: [
            [0, 0],
            [2, 0],
          ],
        },
      ],
      feedthroughs: [
        {
          feedthroughId: "ft-1",
          fromDeckId: "deck-a-0",
          toDeckId: "deck-a-1",
          x: 2,
          y: 0,
          networkKind: "power",
        },
      ],
      deckIds: ["deck-0", "deck-a-0", "deck-a-1"],
      deckBoundsByDeck,
      deckAliases,
      endpoints: derived.endpoints,
    });
    expect(valid.routes.find((r) => r.routeId === "r-trunk")?.fromNodeId).toBe(
      "mount:reactor",
    );

    // Reject unknown mount ID.
    expect(() =>
      validateShipServiceGraph({
        routes: [
          {
            routeId: "r-ghost",
            deckId: "deck-0",
            networkKind: "power",
            fromNodeId: "mount:reactor",
            toNodeId: "mount:ghost",
            waypoints: [
              [-2, -4.5],
              [0, -4.5],
            ],
          },
        ],
        feedthroughs: [],
        deckIds: derived.deckIds,
        deckBoundsByDeck: derived.deckBoundsByDeck,
        endpoints: derived.endpoints,
      }),
    ).toThrow(/Unknown service endpoint/);

    // Reject channel-incompatible mount (fuel tank has no power port).
    expect(() =>
      validateShipServiceGraph({
        routes: [
          {
            routeId: "r-bad-chan",
            deckId: "deck-0",
            networkKind: "power",
            fromNodeId: "mount:reactor",
            toNodeId: "mount:fuel",
            waypoints: [
              [-2, -4.5],
              [2.5, -4.5],
            ],
          },
        ],
        feedthroughs: [],
        deckIds: derived.deckIds,
        deckBoundsByDeck: derived.deckBoundsByDeck,
        endpoints: derived.endpoints,
      }),
    ).toThrow(/does not support 'power'/);

    // Reject out-of-bounds waypoint outside hull/wings.
    expect(() =>
      validateShipServiceGraph({
        routes: [
          {
            routeId: "r-oob",
            deckId: "deck-0",
            networkKind: "power",
            fromNodeId: "mount:reactor",
            toNodeId: "mount:core",
            waypoints: [
              [-2, -4.5],
              [20, -4.5],
            ],
          },
        ],
        feedthroughs: [],
        deckIds: derived.deckIds,
        deckBoundsByDeck: derived.deckBoundsByDeck,
        endpoints: derived.endpoints,
      }),
    ).toThrow(/outside ship bounds/);

    // Reject waypoint floating in vacuum forward of swept wing.
    expect(() =>
      validateShipServiceGraph({
        routes: [
          {
            routeId: "r-vacuum",
            deckId: "deck-0",
            networkKind: "power",
            fromNodeId: "mount:reactor",
            toNodeId: "mount:core",
            waypoints: [
              [6, 5],
              [2.5, 5],
            ],
          },
        ],
        feedthroughs: [],
        deckIds: derived.deckIds,
        deckBoundsByDeck: derived.deckBoundsByDeck,
        endpoints: derived.endpoints,
      }),
    ).toThrow(/outside ship bounds/);

    // Reject self-loop even when one side omits mount: prefix.
    expect(() =>
      validateShipServiceGraph({
        routes: [
          {
            routeId: "r-self",
            deckId: "deck-0",
            networkKind: "power",
            fromNodeId: "reactor",
            toNodeId: "mount:reactor",
            waypoints: [
              [0, 0],
              [1, 0],
            ],
          },
        ],
        feedthroughs: [],
        deckIds: derived.deckIds,
        deckBoundsByDeck: derived.deckBoundsByDeck,
        endpoints: derived.endpoints,
      }),
    ).toThrow(/distinct/);

    // Reject feedthrough linking deck alias to itself.
    expect(() =>
      validateShipServiceGraph({
        routes: [],
        feedthroughs: [
          {
            feedthroughId: "ft-self",
            fromDeckId: "deck-0",
            toDeckId: "deck-a-0",
            x: 0,
            y: 0,
            networkKind: "power",
          },
        ],
        deckIds: ["deck-0", "deck-a-0"],
        deckBoundsByDeck,
        deckAliases,
        endpoints: derived.endpoints,
      }),
    ).toThrow(/two distinct decks/);
  });
});
