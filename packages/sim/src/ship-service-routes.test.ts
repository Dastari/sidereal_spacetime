import { describe, expect, it } from "vitest";
import {
  SHIP_SERVICE_ROUTE_LIMITS,
  allocateShipChannelViaRoutes,
  assertValidFeedthroughCoords,
  assertValidServiceNetworkKind,
  feedthroughIntersectsCircle,
  parseAndValidateRouteWaypoints,
  pointToSegmentDistance2D,
  routeIntersectsCircle,
  serviceFeedthroughKey,
  serviceRouteKey,
  serviceRouteReceiptKey,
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
});
