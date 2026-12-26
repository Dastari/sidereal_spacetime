import { expect, it } from "vitest";
import { KEYSTONE_FURNISH } from "./station-furnish";
import { KEYSTONE_PLAN } from "./station-plan";
import { placeGlass, SCREEN_GLASS, stationGlass } from "./station-screen-glass";

it("every screen on a wall hangs at eye height and has a glass", () => {
  const onWall = /^(chart\.|screen\.wall)/;
  // Kiosks and the console of the drones have a glass too, but stand.
  const glass = stationGlass(KEYSTONE_PLAN, KEYSTONE_FURNISH).filter((g) =>
    onWall.test(g.piece),
  );
  const screens = Object.values(KEYSTONE_FURNISH.rooms)
    .flat()
    .filter(([piece]) => onWall.test(piece));
  expect(glass.length).toBe(screens.length);
  expect(glass.length).toBeGreaterThan(80);
  for (const { at, heightM } of glass)
    expect(at[2] - heightM / 2).toBeGreaterThan(1.1);
  // A page of the game can fill the large ones.
  for (const piece of ["chart.orbit", "screen.wall.4"])
    expect(SCREEN_GLASS[piece]).toMatchObject({ widthM: 3.76, heightM: 1.78 });
});

it("puts the glass before the wall, whichever way the screen looks", () => {
  const { at, wallM } = SCREEN_GLASS["screen.wall.4"]!;
  const out = -at[1];
  expect(wallM).toBeGreaterThan(out);
  for (const [turn, facing, dx, dy] of [
    [0, 180, 0, -1],
    [90, 90, 1, 0],
    [180, 0, 0, 1],
    [270, 270, -1, 0],
  ] as const) {
    const placed = placeGlass("screen.wall.4", [50, 20], turn)!;
    expect(placed.facingDeg).toBe(facing);
    expect(placed.at[0]).toBeCloseTo(50 + dx * out, 3);
    expect(placed.at[1]).toBeCloseTo(20 + dy * out, 3);
    expect(placed.at[2]).toBe(at[2]);
  }
  expect(placeGlass("sofa.3", [0, 0], 0)).toBeUndefined();
});
