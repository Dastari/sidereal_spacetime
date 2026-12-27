import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { prepareAmbience, prepareFogDensity } from "@sidereal/sim/ambience";
import type { SpaceRegion } from "@sidereal/sim/space-background";
import { expect, it, vi } from "vitest";
import { createAreaLies, LIES_CELLS, LIES_STEP_M } from "./area-lies";

const region = {
  center: { x: 0, y: 0, height: 0 },
  ...{ radius: 1e6, backgroundId: "veil-nebula" },
  fields: [
    {
      ...{ id: "bank", shape: "ellipsoid", x: 0, y: 0, height: 0 },
      ...{ width: 1600, length: 1600, depth: 1600, feather: 400 },
      ambience: { look: "grey-fog" },
    },
  ],
} as unknown as SpaceRegion;

it("knows from outside where a bank lies, keeps it there while the ship flies and says the same as its place", () => {
  const scene = new Scene(new NullEngine()),
    lies = createAreaLies(scene),
    at = vi.fn(prepareFogDensity(region)),
    fly = (x: number, y = 0) => {
      for (let i = 0; i < 40; i++) lies.update(x, y, at);
    };
  for (const x of [0, 300, 700, 1200])
    expect(at({ x, y: 40, height: 0 })).toBeCloseTo(
      prepareAmbience(region)({ x, y: 40, height: 0 }).fog.density,
    );
  fly(3000);
  expect(lies.thickest).toBeUndefined();
  fly(1500);
  expect(lies.thickest!.density).toBeGreaterThan(0.9);
  // Close to the ship, not at the far end of the bank.
  expect(lies.thickest!.x).toBeGreaterThan(0);
  // Outside to the east of it: it gets thicker to the west.
  const [east, north] = lies.slope(700, 0, at);
  expect(east).toBeLessThan(-0.002);
  expect(north).toBeCloseTo(0);
  expect(lies.slope(0, 0, at)[0]).toBeCloseTo(0);
  const { x } = lies.where;
  at.mockClear();
  fly(1500 + LIES_STEP_M);
  // Only one new row is asked, and the ship is one point further on in the map.
  expect(at).toHaveBeenCalledTimes(LIES_CELLS);
  expect((lies.where.x - x + 1) % 1).toBeCloseTo(1 / LIES_CELLS);
  lies.forget();
  expect(lies.thickest).toBeUndefined();
  scene.dispose();
});
