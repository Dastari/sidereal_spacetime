import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  KEYSTONE_PLAN,
  NELCYNDA_PLAN,
  TUMBE_PLAN,
} from "@sidereal/content/station-plan";
import { stationStructure } from "@sidereal/sim/station-structure";
import { afterEach, expect, it, vi } from "vitest";
import { lampShadow } from "../lamp-walls";
import {
  readRuntimeKit,
  stationFurnishTestKit,
} from "../station-furnish/furnish-test-kit";
import {
  stationFurnishDress,
  stationFurnishFixtures,
} from "../station-furnish/furnish";
import { stationWornPieces } from "../station-furnish/worn";
import { STATION_KIT_URLS } from "../station-kit/game-kit";
import { createStationKit } from "../station-kit/kit-file";
import { stationKitPieces } from "../station-kit/kit-pieces";
import * as geometry from "./geometry";
import * as core from "./geometry-core";
import { createStationMaterials } from "./materials";
import { createStationPieces } from "./pieces";
import { createStationRoom, stationRoomCenter } from "./room-mesh";

afterEach(() => vi.restoreAllMocks());

const furnish = stationFurnishTestKit();
const pieces = createStationPieces({
  ...stationKitPieces(
    createStationKit(STATION_KIT_URLS.flatMap(readRuntimeKit)),
  ),
  dress: stationFurnishDress(furnish),
  fixture: stationFurnishFixtures(furnish),
  worn: stationWornPieces(furnish),
});

it.each([
  { plan: KEYSTONE_PLAN, id: "arrivals" },
  { plan: NELCYNDA_PLAN, id: "hall" },
  { plan: TUMBE_PLAN, id: "hall" },
])(
  "lights $plan.id/$id exactly like the unpruned neighbourhood, from far to near",
  ({ plan, id }) => {
    const station = stationStructure(plan.id, plan.revision)!;
    const engine = new NullEngine(),
      scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    try {
      const materials = createStationMaterials(scene, plan);
      const make = core.createStationGeometryCore;
      const grid = core.stationLightGridSteps;
      const index = vi.spyOn(core, "stationLightGridSteps");
      // Compare every channel before packing, including the inactive wall cuts.
      const colors: Buffer[] = [];
      vi.spyOn(core, "createStationGeometryCore").mockImplementation(
        (...args) => {
          const part = make(...args),
            bake = part.lightSteps;
          part.lightSteps = function* (...inputs) {
            yield* bake(...inputs);
            colors.push(Buffer.from(new Float64Array(part.shades()).buffer));
          };
          return part;
        },
      );
      const build = () => {
        const root = new TransformNode(id, scene);
        const room = createStationRoom(
          scene,
          root,
          station,
          id,
          pieces,
          materials,
          false,
          true,
        )!;
        geometry.finishSteps(
          room.detail(true, stationRoomCenter(station, id)!, true)!,
        );
        root.dispose();
        return colors.splice(0);
      };
      const actual = build();
      expect(index).toHaveBeenCalledTimes(1);
      expect(index.mock.calls[0]![1]).toBe("room");
      expect(actual.some((part) => part.length > 0)).toBe(true);
      index.mockImplementation((lights) => grid(lights, "piece"));
      const reference = build();
      expect(actual.length).toBe(reference.length);
      for (const [i, part] of actual.entries())
        expect(part.equals(reference[i]!), `piece ${i}`).toBe(true);
    } finally {
      engine.dispose();
    }
  },
);

it("keeps a paused bake independent of a replacement room and its changed walls", () => {
  const lights: core.StationLight[] = Array.from({ length: 129 }, (_, i) => ({
    at: [-2, 2, -2],
    watts: 1 / (i + 1),
    color: [1, 0.5, 0.25],
    shadow: lampShadow([[-1, -4, -1, 0]], -2, -2, core.LAMP_REACH_M),
  }));
  const make = () => {
    const part = core.createStationGeometryCore(0);
    for (let i = 0; i < 20; i++)
      part.box("primary", [-3 + i / 2, 1, 0], [-2.5 + i / 2, 3, 1]);
    return part;
  };
  const before = make(),
    reference = make(),
    after = make();
  reference.light(lights, 0.1, true, true);
  const prepare = core.stationLightGridSteps(lights, "room");
  expect(prepare.next().done).toBe(false);
  const grid = geometry.finishSteps(prepare);
  const pending = before.lightSteps(grid, 0.1, true, true);
  expect(pending.next().done).toBe(false);
  for (const light of lights) light.shadow = undefined;
  after.light(
    geometry.finishSteps(core.stationLightGridSteps(lights, "room")),
    0.1,
    true,
    true,
  );
  geometry.finishSteps(pending);
  expect(before.shades()).toEqual(reference.shades());
  expect(after.shades()).not.toEqual(reference.shades());
});

it("keeps the shadow on the far side of a wall that crosses a light cell", () => {
  const lamp: core.StationLight = {
    at: [-2, 2, -1],
    color: [1, 0.5, 0.25],
    watts: 10,
    shadow: lampShadow([[-1, -2, -1, 0]], -2, -1, core.LAMP_REACH_M),
  };
  const part = core.createStationGeometryCore(0);
  // Each point lies in the same cell. The middle one is on the wall.
  part.mesh({
    slot: "metal",
    positions: [-1.5, 1, 0, -1, 1, 0, -0.5, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2],
  });
  part.light(
    geometry.finishSteps(core.stationLightGridSteps([lamp], "room")),
    0,
  );
  const shades = part.shades();
  expect(shades[0]).toBeGreaterThan(0);
  expect(shades[4]).toBeGreaterThan(0);
  expect(shades.slice(8)).toEqual([0, 0, 0, 1]);
});
