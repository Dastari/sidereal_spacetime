import { lineDesign, lineObstacles } from "./factory-line-designs";
import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import { FEDERATION_FLEET, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  KEYSTONE_FURNISH,
  STATION_FURNISH_NOT_OVER,
} from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { describe, expect, it } from "vitest";
import { BODY_HEIGHT_M, MUZZLE_HEIGHT_M } from "./body";
import {
  canOccupyDeck,
  type DeckCollisionFrame,
  type DeckObstacle,
} from "./construction-collision";
import { COVER_HEIGHT_M, findVault, VAULTABLE, vaultableDepthM } from "./cover";
import { prefabToShipMetres, prefabWalkFrame } from "./prefab-construction";
import { prefabDeckBlockers, prefabDeckObstacles } from "./prefab-deck-objects";
import { compileStation } from "./station-structure";
import { stationDeckFrame } from "./station-walk";
import { vaultSwings } from "./vault";

const box = (
  id: string,
  [x0, y0, x1, y1]: [number, number, number, number],
  topM?: number,
): DeckObstacle => ({
  id,
  definitionId: "box",
  vertices: [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ],
  topM,
});
function deck(
  obstacles: DeckObstacle[],
  walls: DeckCollisionFrame["segments"] = [],
): DeckCollisionFrame {
  return {
    shipId: "s",
    deckId: "d",
    fingerprint: "",
    elevationM: 0,
    floors: [
      [
        [-10, -10],
        [10, -10],
        [10, 10],
        [-10, 10],
      ],
    ],
    obstacles,
    segments: [
      ...walls,
      ...obstacles.flatMap((o) =>
        o.vertices.map((a, i) => ({
          id: `${o.id}:${i}`,
          a,
          b: o.vertices[(i + 1) % o.vertices.length]!,
          halfWidthM: 0,
        })),
      ),
    ],
  };
}
const cover = (depth = 1, topM: number | undefined = COVER_HEIGHT_M) =>
  box("cover", [-3, 0, 3, depth], topM);
const wall = (y: number) => ({
  id: "wall",
  a: [-5, y] as [number, number],
  b: [5, y] as [number, number],
  halfWidthM: 0.1,
});
const at = { x: 0, y: -0.4 };

describe("what can be gone over", () => {
  it("climbs over cover from standing and lands behind it", () => {
    const over = findVault(deck([cover()]), at, 0, false)!;
    expect(over).toMatchObject({ quick: false, heightM: COVER_HEIGHT_M });
    expect(over.toX).toBeCloseTo(0);
    expect(over.toY).toBeCloseTo(1.4);
    expect(over.nearM).toBeCloseTo(0.4);
    expect(over.farM).toBeCloseTo(1.4);
  });
  it("leaps out of a sprint, and climbs when it is too near for that", () => {
    const frame = deck([cover()]);
    expect(findVault(frame, { x: 0, y: -1 }, 0, true)?.quick).toBe(true);
    expect(findVault(frame, at, 0, true)?.quick).toBe(false);
    expect(findVault(frame, { x: 0, y: -1 }, 0, false)).toBeUndefined();
  });
  it("goes square over the side it faces, and only when it faces it", () => {
    const frame = deck([cover()]);
    const over = findVault(frame, at, 0.6, false)!;
    expect(over.toX).toBeCloseTo(0);
    expect(findVault(frame, at, 1.2, false)).toBeUndefined();
    expect(findVault(frame, at, Math.PI, false)).toBeUndefined();
  });
  it("goes by height and depth alone", () => {
    const over = (depth: number, topM?: number) =>
      !!findVault(deck([box("o", [-3, 0, 3, depth], topM)]), at, 0, false);
    expect(over(1, VAULTABLE.highestM)).toBe(true);
    expect(over(1, 1.3)).toBe(false);
    expect(over(1, 0.3)).toBe(true);
    expect(over(1, 0.25)).toBe(false);
    expect(over(VAULTABLE.deepestM, 1)).toBe(true);
    expect(over(1.5, 1)).toBe(false);
    // A hole in the floor, or a thing of unknown height.
    expect(over(1, undefined)).toBe(false);
  });
  it("takes things that stand together as one", () => {
    const pair = (second: DeckObstacle) =>
      findVault(deck([cover(0.5), second]), at, 0, false);
    expect(pair(box("b", [-3, 0.5, 3, 1], 0.8))?.farM).toBeCloseTo(1.4);
    expect(pair(box("b", [-3, 0.6, 3, 1.8], 0.8))).toBeUndefined();
    expect(pair(box("b", [-3, 0.5, 3, 1], 2))).toBeUndefined();
  });
  it("needs free floor behind it", () => {
    expect(
      findVault(deck([cover(), box("b", [-3, 1.5, 3, 3], 2)]), at, 0, false),
    ).toBeUndefined();
    expect(
      findVault(deck([cover()]), at, 0, false, [
        { x: 0.3, y: 1.5 },
        { x: -0.5, y: 1.5 },
      ]),
    ).toBeUndefined();
    expect(
      findVault(deck([cover()]), at, 0, false, [{ x: 2, y: 1.5 }]),
    ).toBeDefined();
  });
  it("bends a little to land beside a chair or a person", () => {
    const chair = box("chair", [-0.35, 1.1, 0.35, 1.8], 0.82),
      over = findVault(deck([cover(1, 0.9), chair]), at, 0, false)!;
    expect(Math.abs(over.toX)).toBeGreaterThan(0.6);
    expect(Math.abs(over.toX)).toBeLessThan(0.75);
    expect(over.toY).toBeGreaterThan(1.35);
    expect(
      findVault(deck([cover()]), at, 0, false, [{ x: 0.3, y: 1.5 }])!.toX,
    ).toBeLessThan(-0.15);
  });
  it("lands where the client saw it land, from the way it asked for", () => {
    const frame = deck([
      cover(1, 0.9),
      box("chair", [-0.35, 1.1, 0.35, 1.8], 0.82),
    ]);
    for (const look of [-0.4, 0.4]) {
      const own = findVault(frame, at, look, false)!;
      expect(Math.sign(own.toX)).toBe(Math.sign(look));
      const way = Math.atan2(own.toX - own.fromX, own.toY - own.fromY),
        server = findVault(frame, { x: 0.02, y: -0.45 }, way, false, [], 0.25)!;
      expect(
        Math.hypot(server.toX - own.toX, server.toY - own.toY),
      ).toBeLessThan(0.1);
    }
  });
  it("goes over low things that are deeper, as couches back to back", () => {
    const over = (depth: number, topM: number, quick = false) =>
      findVault(deck([cover(depth, topM)]), { x: 0, y: -1 }, 0, quick);
    expect(over(1.98, 0.82, true)?.quick).toBe(true);
    expect(over(1.98, 0.95, true)).toBeUndefined();
    expect(over(2.1, 0.82, true)).toBeUndefined();
  });
  it("never passes a wall, a railing or a shut door", () => {
    for (const y of [-0.05, 0.5, 1.05])
      expect(
        findVault(deck([cover()], [wall(y)]), at, 0, false),
      ).toBeUndefined();
    // Past the landing place it is no matter.
    expect(findVault(deck([cover()], [wall(2.5)]), at, 0, false)).toBeDefined();
  });
  it("falls back to the climb where a leap has no room to land", () => {
    const frame = deck([cover()], [wall(1.9)]);
    expect(findVault(frame, { x: 0, y: -0.75 }, 0, true)?.quick).toBe(false);
  });
  it("walks stairs instead", () => {
    const frame = { ...deck([cover()]), pace: () => 0.6 };
    expect(findVault(frame, at, 0, false)).toBeUndefined();
  });
});

describe("things made as cover", () => {
  const nearly = (heightM: number) =>
    heightM > VAULTABLE.highestM && heightM <= MUZZLE_HEIGHT_M + 0.1;
  it("have the standard height, and a depth one can go over", () => {
    const low = KEYSTONE_PLAN.fixtures.filter(
      (f) => f.kind === "cover" && f.size![2] < BODY_HEIGHT_M.standing,
    );
    expect(low.length).toBeGreaterThan(0);
    const missed = low
      .filter(
        ({ size }) =>
          size![2] !== COVER_HEIGHT_M ||
          Math.min(size![0], size![1]) > VAULTABLE.deepestM,
      )
      .map((f) => f.id);
    expect(missed).toEqual([]);
  });
  it("hides a crouched body from a level shot and lets a standing one shoot", () => {
    expect(COVER_HEIGHT_M).toBeGreaterThan(BODY_HEIGHT_M.crouched);
    expect(COVER_HEIGHT_M).toBeLessThan(MUZZLE_HEIGHT_M);
    expect(COVER_HEIGHT_M).toBeLessThanOrEqual(VAULTABLE.highestM);
  });
  /** Every size a piece of furniture has on Keystone: along, deep and high. */
  const furniture = new Map<string, [number, number, number][]>();
  for (const [room, rows] of Object.entries(KEYSTONE_FURNISH.rooms))
    for (const [piece, x, y, z] of rows)
      for (const [bx, by, w, d, h] of KEYSTONE_FURNISH.blockers[room] ?? [])
        if (z < 0.05 && Math.hypot(bx - x, by - y) < 0.05) {
          const sizes = furniture.get(piece) ?? [];
          if (!sizes.some((s) => `${s}` === `${[w, d, h]}`))
            furniture.set(piece, [...sizes, [w, d, h]]);
        }
  /** Low in front and high behind: two boxes, one behind the other, that one goes over at once. */
  for (const [room, rows] of Object.entries(KEYSTONE_FURNISH.rooms))
    for (const [piece, x, y] of rows) {
      if (
        furniture.has(piece) ||
        !/^(seat\.row|booth\.seat|bed\.medical)/.test(piece)
      )
        continue;
      const [a, b] = (KEYSTONE_FURNISH.blockers[room] ?? []).filter(
        ([bx, by]) =>
          Math.min(Math.abs(bx - x), Math.abs(by - y)) < 0.01 &&
          Math.hypot(bx - x, by - y) < 0.8,
      );
      if (a && b)
        furniture.set(piece, [
          a[0] === b[0]
            ? [a[2], a[3] + b[3], Math.max(a[4], b[4])]
            : [a[2] + b[2], a[3], Math.max(a[4], b[4])],
        ]);
    }
  /** By how much a thing is not to be gone over, metres; empty when it is. */
  const misses = (deepM: number, heightM: number) =>
    [
      heightM < VAULTABLE.lowestM && `${heightM} is too low`,
      heightM > VAULTABLE.highestM &&
        `${(heightM - VAULTABLE.highestM).toFixed(2)} too high`,
      deepM > vaultableDepthM(heightM) &&
        `${(deepM - vaultableDepthM(heightM)).toFixed(2)} too deep`,
    ]
      .filter(Boolean)
      .join(", ");
  it("lets everything common be climbed over by its measured size", () => {
    const answer = (piece: string) =>
      furniture.get(piece)!.map(([w, d, h]) => misses(Math.min(w, d), h));
    for (const piece of [
      "hero.mid.2", // Service counters.
      "till.mid.2",
      "bar.mid.2",
      "seat.row.3", // Couches.
      "booth.seat",
      "bench.2",
      "table.cafe",
      "table.long",
      "table.low",
      "desk.office",
      "console.desk.2",
      "planter.box.2",
      "crate.l",
      "crate.medical",
      "barrel",
      "pipe.straight",
      "range.table.2",
      "bed.medical",
    ])
      expect(answer(piece), piece).toContain("");
  });
  // Low enough to look like something to climb over, but too high or too deep. New pieces
  // belong inside the limits; take one away from here when it is changed.
  it("lists the furniture that misses it, and by how much", () => {
    const missed = [...furniture].flatMap(([piece, sizes]) => {
      const [w, d, h] = sizes[0]!,
        by = misses(Math.min(w, d), h);
      return by && h <= MUZZLE_HEIGHT_M + 0.1 && !piece.startsWith("rug.")
        ? [`${piece}: ${by}`]
        : [];
    });
    expect(missed.sort()).toEqual([
      "camera.stand: 0.15 too high",
      "cooler.1: 0.20 too high",
      "island: 0.05 too high, 0.10 too deep",
      "stand.show.1: 0.25 is too low",
      "stand.show.2: 0.25 is too low",
      "stand.show.4: 0.25 is too low",
      "stand.show.big: 0.25 is too low, 1.50 too deep",
      "stand.show.long: 0.25 is too low, 0.50 too deep",
      "stand.show.pair: 0.25 is too low, 0.50 too deep",
      "table.council: 0.40 too deep",
    ]);
    expect(
      Object.values(CARGO_CONTAINER_SPECS)
        .filter((c) => nearly(c.heightM))
        .map((c) => c.sizeClass),
    ).toEqual(["suit-propellant-tank"]);
  });
  it("answers for the furniture of the ships the same way", () => {
    const catalog = defaultPrefabComponentCatalog(),
      sizes = new Map<string, string>();
    // The Bastion has the shared crew bunk; the fleet ships have the small one.
    for (const doc of [...FEDERATION_FLEET, prefabById("fed.l.bastion")!])
      for (const o of prefabDeckObstacles(doc, catalog)) {
        const [a, b, c] = o.vertices as [number, number][],
          side = (p: number[], q: number[]) =>
            Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!);
        if (o.topM !== undefined)
          sizes.set(
            o.definitionId,
            misses(Math.min(side(a!, b!), side(b!, c!)), o.topM),
          );
      }
    const answers = (part: string) =>
      [...sizes].filter(([id]) => id.includes(part)).map(([, by]) => by);
    for (const part of ["lounge-sofa", "medical-bed", "command-console"])
      expect(new Set(answers(part)), part).toEqual(new Set([""]));
    expect(answers("equipment.crew-bunk")).toEqual(["0.05 too high"]);
  });
  it("splits the L-shaped ship sofa into two boxes so the long part can be climbed over and the corner walked (#746)", () => {
    const catalog = defaultPrefabComponentCatalog();
    const kestrel = prefabById("fed.l.kestrel-fleet")!;
    const sofaBoxes = prefabDeckBlockers(kestrel, catalog).filter(
      (b) => b.definitionId === "shipyard.equipment.lounge-sofa",
    );
    expect(sofaBoxes).toHaveLength(2);
    // Long back is 1.0 m deep (<= VAULTABLE.deepestM = 1.3 m), chaise nose is 1.0 x 0.625 m.
    const depths = sofaBoxes
      .map((b) => Math.min(b.rect[2] - b.rect[0], b.rect[3] - b.rect[1]))
      .sort((a, b) => a - b);
    expect(depths[0]).toBeCloseTo(0.625, 4);
    expect(depths[1]).toBeCloseTo(1.0, 4);
    expect(depths[1]!).toBeLessThanOrEqual(VAULTABLE.deepestM);
    // The empty corner in front of the long part is free to stand in, and one can climb over the long back.
    const frame = prefabWalkFrame(kestrel, catalog);
    const toShip = prefabToShipMetres(kestrel);
    // Kestrel ready-sofa at plan [20.5, 11] facing starboard: empty corner is plan [21.5..23.0] x [11.0..11.625].
    const corner = toShip([22.25, 11.3]);
    expect(
      canOccupyDeck(
        frame,
        { shipId: frame.shipId, deckId: frame.deckId, position: corner },
        0.3,
      ),
    ).toBe(true);
    // Standing in front of the long part (plan [22.25, 11.15]) facing port (toward long back y=11.625..12.625),
    // vault over the 1.0 m-deep long back onto free floor behind it (if behind has room, use synthetic room check too).
    const sofaObstacles = prefabDeckObstacles(kestrel, catalog).filter(
      (o) => o.definitionId === "shipyard.equipment.lounge-sofa",
    );
    const open = deck(sofaObstacles);
    // In ship metres: plan +Y (port) is ship -X (bearing = -Math.PI / 2), plan -Y (starboard) is ship +X (bearing = Math.PI / 2).
    const behindLong = toShip([22.25, 12.95]);
    const over = findVault(
      open,
      { x: behindLong[0], y: behindLong[1] },
      Math.PI / 2,
      false,
    );
    expect(over).toBeDefined();
    expect(over!.farM - over!.nearM).toBeCloseTo(1.0, 2);
  });
  it("lets one swing over a real belt from both sides, but not over its crates", () => {
    const station = compileStation(KEYSTONE_PLAN, KEYSTONE_FURNISH),
      line = lineDesign("keystone-street-west")!,
      obstacles = lineObstacles("l", line.layout, line.origin),
      frame = stationDeckFrame(station, "s", 1, {
        doors: new Set(),
        extra: () => ({ obstacles }),
      })!,
      // Belt Street: the belt lies along y 79.5, its first crate stands at x 89.
      over = (x: number, side: 1 | -1) =>
        findVault(
          frame,
          { x, y: 79.5 - side * 0.9 },
          side > 0 ? 0 : Math.PI,
          false,
        );
    for (const side of [1, -1] as const) {
      const way = over(96, side)!;
      expect((way.toY - 79.5) * side).toBeGreaterThan(0.8);
      // A hand on the near rail: nobody steps on a running belt.
      expect(vaultSwings(way)).toBe(true);
      expect(over(89, side)).toBeUndefined();
    }
  });
  it("keeps bodies off the few pieces that have a reason", () => {
    const station = compileStation(KEYSTONE_PLAN, KEYSTONE_FURNISH);
    for (const [piece, reason] of Object.entries(STATION_FURNISH_NOT_OVER)) {
      expect(reason).toMatch(/\w+ \w+/);
      // Only what its size would allow needs to be on the list.
      const sizes = furniture.get(piece)!;
      expect(
        sizes.some(([w, d, h]) => !misses(Math.min(w, d), h)),
        piece,
      ).toBe(true);
    }
    const closed = [...station.decks.values()]
        .flatMap((d) => d.blockers)
        .filter((b) => b.notOver),
      rows = Object.values(KEYSTONE_FURNISH.rooms)
        .flat()
        .filter(([piece]) => piece in STATION_FURNISH_NOT_OVER);
    expect(closed.length).toBeGreaterThanOrEqual(rows.length);
    const walked = stationDeckFrame(station, "s", closed[0]!.deck, {
      doors: new Set(),
    })!.obstacles.find((o) => o.id === closed[0]!.id);
    expect(walked!.topM).toBeUndefined();
  });
});
