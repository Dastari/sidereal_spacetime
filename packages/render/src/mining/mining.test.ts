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
import {
  bite,
  breakLines,
  packCells,
  partCircle,
  rockGrid,
} from "@sidereal/sim/rock-pieces";
import type { RockBody, RockForm } from "./rocks";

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
  grid = rockGrid(rock.seed, rock.radius),
  form = (cells: Uint8Array, dx = 0): RockForm => ({
    cellsLeft: packCells(cells),
    rockRadius: rock.radius,
    ...{ frameX: rock.x + dx, frameY: rock.y, fromX: rock.x, fromY: rock.y },
  }),
  /** The cells that are left after a laser has cut `n` of them away. */
  eaten = (n: number) => {
    const left = grid.solid.slice();
    bite(left, grid.n, { x: 0, y: -2 }, { x: 0, y: 0 }, n);
    return left;
  },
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
    rocks: [
      {
        ...{ id: "rock", left, total: 40 },
        form: left < 40 ? form(eaten(40 - left)) : undefined,
      },
    ],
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

const frame = (
  mining: ReturnType<typeof createMining>,
  bodies: readonly RockBody[],
  state: MiningSceneState,
  plain = false,
) => {
  const drawn = mining.bodies(bodies, state, origin, 0.05, plain);
  mining.update([], origin, 0.05, 6, plain);
  return drawn.map(({ id }) => id);
};

it("cuts the rock under a beam, and the last bit of it falls to dust", () => {
  const mining = createMining(scene, () => {});
  expect(frame(mining, [rock, far], mined(40))).toEqual(["far"]);
  const whole = rockMeshes()[0]!.getTotalVertices();
  for (let i = 0; i < 12; i++) frame(mining, [rock, far], mined(20));
  expect(rockMeshes()).toHaveLength(1);
  expect(rockMeshes()[0]!.getTotalVertices()).not.toBe(whole);
  // The server takes an empty rock away: it flies apart, in place from the first picture on.
  frame(mining, [far], { beams: [], rocks: [] });
  expect(rockMeshes().length).toBeGreaterThan(2);
  for (const mesh of rockMeshes()) expect(mesh.scaling.x).toBeGreaterThan(5);
  for (let i = 0; i < 100; i++) frame(mining, [far], { beams: [], rocks: [] });
  expect(rockMeshes()).toHaveLength(0);
  expect(scene.meshes.filter((mesh) => mesh.isEnabled())).toHaveLength(0);
  mining.dispose();
});

it("shows the pieces of a broken rock where it was, lets them drift to their places and keeps them", () => {
  const mining = createMining(scene, () => {}),
    left = eaten(30),
    pieces = breakLines(left, grid.n, {
      ...{ id: "rock", middle: { x: 0, y: 0 }, size: 1, radiusM: rock.radius },
    }).map((cells, i) => {
      const own = new Uint8Array(left.length),
        { x, y, radius } = partCircle(cells, grid.n, rock.radius);
      for (const k of cells) own[k] = 1;
      return {
        body: {
          ...rock,
          ...{ id: `rock~0.${i}`, x: rock.x + x + 3, y: rock.y + y, radius },
        },
        amount: { id: `rock~0.${i}`, left: 9, total: 9, form: form(own, 3) },
      };
    }),
    bodies = pieces.map(({ body }) => body),
    state = { beams: [], rocks: pieces.map(({ amount }) => amount) };
  frame(mining, [rock], mined(20));
  expect(frame(mining, bodies, state)).toEqual([]);
  expect(rockMeshes()).toHaveLength(pieces.length);
  const off = () =>
    Math.max(
      ...bodies.map(({ x }) =>
        Math.min(...rockMeshes().map((m) => Math.abs(m.position.x - x))),
      ),
    );
  expect(off()).toBeGreaterThan(1);
  for (let i = 0; i < 200; i++) frame(mining, bodies, state);
  expect(rockMeshes()).toHaveLength(pieces.length);
  expect(off()).toBeLessThan(0.01);
  mining.dispose();
});

it("does not break a rock that only went out of view", () => {
  const mining = createMining(scene, () => {});
  mining.bodies([rock], mined(20, false), origin, 0.05, false);
  mining.bodies([], { beams: [], rocks: [] }, origin, 0.05, false);
  expect(rockMeshes()).toHaveLength(0);
  mining.dispose();
});
