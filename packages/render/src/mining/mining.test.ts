import { afterAll, beforeAll, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import {
  ASTEROID_MINERALS,
  buildAsteroid,
  seams,
} from "../environment/asteroid-voxel";
import { createMining, type MiningSceneState } from ".";
import { cutsOf, plannedCut, type RockBody } from "./rocks";

let engine: NullEngine, scene: Scene;
beforeAll(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  new ArcRotateCamera("eye", 0, 0.5, 80, Vector3.Zero(), scene);
});
afterAll(() => engine.dispose());

const rock: RockBody = {
    id: "rock",
    kind: "asteroid",
    x: 0,
    y: 30,
    height: 0,
    radius: 6,
    seed: 1,
    heading: 0.4,
    appearance: "titanium",
  },
  far: RockBody = { ...rock, id: "far", x: 40 },
  origin = { x: 0, y: 0 },
  mined = (left: number, on = true): MiningSceneState => ({
    beams: on
      ? [
          {
            id: "b",
            shipId: "s",
            mountId: "m",
            rockId: "rock",
            rock,
            from: { x: 0, y: 5 },
          },
        ]
      : [],
    rocks: [{ id: "rock", left, total: 40 }],
  });
const rockMeshes = () =>
  scene.meshes.filter(({ name }) => name === "voxel-asteroid");

it("shows every ore on top of a rock, from near and from afar", () => {
  for (const resolution of [8, 14, 20])
    for (const mineral of ASTEROID_MINERALS)
      for (let seed = 0; seed < 8; seed++) {
        const { colors, normals } = buildAsteroid({
            seed,
            resolution,
            mineral,
          }),
          [r, g, b] = seams[mineral],
          seen = normals.filter((up, i) =>
            mineral === "crystal"
              ? up > 0.05 && up < 0.95
              : i % 3 === 1 &&
                up > 0 &&
                Math.abs(
                  colors[((i - 1) / 3) * 4]! /
                    colors[((i - 1) / 3) * 4 + 2]! /
                    (r / b) -
                    1,
                ) < 0.01 &&
                Math.abs(
                  colors[((i - 1) / 3) * 4 + 1]! /
                    colors[((i - 1) / 3) * 4 + 2]! /
                    (g / b) -
                    1,
                ) < 0.01,
          );
        expect(seen.length, `${mineral} ${resolution} ${seed}`).toBeGreaterThan(
          0,
        );
      }
});

it("cuts the rock under a beam, breaks it at the end and leaves nothing behind", () => {
  const mining = createMining(scene, () => {});
  const frame = (
    bodies: readonly RockBody[],
    state: MiningSceneState,
    plain = false,
  ) => {
    const drawn = mining.bodies(bodies, state, origin, 0.05, plain);
    mining.update([], origin, 0.05, 6, plain);
    return drawn.map(({ id }) => id);
  };
  expect(frame([rock, far], mined(40))).toEqual(["far"]);
  const whole = rockMeshes()[0]!.getTotalVertices();
  for (let i = 0; i < 12; i++) frame([rock, far], mined(20));
  expect(rockMeshes()).toHaveLength(1);
  expect(rockMeshes()[0]!.getTotalVertices()).not.toBe(whole);
  // The server takes an empty rock away: it flies apart, in place from the first picture on.
  frame([far], { beams: [], rocks: [] });
  expect(rockMeshes().length).toBeGreaterThan(2);
  for (const mesh of rockMeshes()) expect(mesh.scaling.x).toBeGreaterThan(5);
  for (let i = 0; i < 100; i++) frame([far], { beams: [], rocks: [] });
  expect(rockMeshes()).toHaveLength(0);
  expect(scene.meshes.filter((mesh) => mesh.isEnabled())).toHaveLength(0);
  mining.dispose();
});

it("does not break a rock that only went out of view", () => {
  const mining = createMining(scene, () => {});
  mining.bodies([rock], mined(20, false), origin, 0.05, false);
  mining.bodies([], { beams: [], rocks: [] }, origin, 0.05, false);
  expect(rockMeshes()).toHaveLength(0);
  mining.dispose();
});

it("never takes more out of a rock than the generator can draw", () => {
  for (const total of [1, 40, 5000]) {
    const cuts = Array.from({ length: cutsOf(total) }, (_, i) =>
      plannedCut("rock", i, 0.15),
    );
    expect(
      buildAsteroid({ seed: 1, resolution: 20, cuts, fracture: "shatter" })
        .columns,
    ).toBeGreaterThan(0);
  }
});
