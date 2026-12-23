import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { describe, expect, it } from "vitest";
import { BODY_HEIGHT_M, MUZZLE_HEIGHT_M } from "./body";
import type {
  DeckCollisionFrame,
  DeckObstacle,
} from "./construction-collision";
import { COVER_HEIGHT_M, findVault, VAULTABLE } from "./cover";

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
      findVault(deck([cover()]), at, 0, false, [{ x: 0.3, y: 1.5 }]),
    ).toBeUndefined();
    expect(
      findVault(deck([cover()]), at, 0, false, [{ x: 2, y: 1.5 }]),
    ).toBeDefined();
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
  // A little too high to go over, although they look like cover. New pieces belong at the
  // standard height; take one away from here when it is changed.
  it("lists the furniture that just misses it", () => {
    const missed = new Set(
      Object.values(KEYSTONE_FURNISH.blockers)
        .flat()
        .map((b) => b[4])
        .filter(nearly),
    );
    expect([...missed].sort()).toEqual([
      1.25, // Weapon and armour display cases.
      1.28, // A crate on a belt.
      1.3, // Kitchen counters.
    ]);
    expect(
      Object.values(CARGO_CONTAINER_SPECS)
        .filter((c) => nearly(c.heightM))
        .map((c) => c.sizeClass),
    ).toEqual(["suit-propellant-tank"]);
  });
});
