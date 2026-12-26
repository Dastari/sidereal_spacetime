import { expect, it } from "vitest";
import { nearestBodies } from "./area-wisps";

it("strands over rocks are gone before their sheet ends, and as another rock takes their place", () => {
  const rock = (x: number, radius = 20) => ({ x, z: 0, radius });
  const share = (x: number, radius?: number) =>
    nearestBodies([rock(x, radius)], 8)[0]!.share;
  expect(share(100)).toBe(1);
  // The straight edge of the sheet was seen 260 m from the ship.
  expect(share(260, 40)).toBe(1);
  expect(share(560)).toBe(0);
  expect(share(500 - 5)).toBeLessThan(0.3);
  const two = [rock(100), rock(130), rock(131)];
  const [near, last] = nearestBodies(two, 2);
  expect(near!.share).toBeGreaterThan(0.7);
  expect(last!.share).toBeLessThan(0.05);
});
