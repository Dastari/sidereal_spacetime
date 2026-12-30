import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { createAppearFades } from "../appear-fade";
import * as models from "./model";
import type { Find } from "./finds";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { createMining, type MiningSceneState } from ".";
import { loadPieces } from "./model";
import { createRockFades } from "../environment/rock-fades";
import { rockRim, rockShadow } from "../ship-lamps/shadow-outlines";
import {
  bite,
  breakLines,
  packCells,
  partCircle,
  rockGrid,
} from "@sidereal/sim/rock-pieces";
import { rockInside } from "@sidereal/sim/rock-carving";
import { toldOre } from "@sidereal/sim/rock-sight";
import { cutCells, type RockBody, type RockForm } from "./rocks";
import { setRockBuilderSyncForTests } from "./look/rock-builder";

let engine: NullEngine, scene: Scene;
beforeAll(() => {
  setRockBuilderSyncForTests(true);
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  new ArcRotateCamera("eye", 0, 0.5, 80, Vector3.Zero(), scene);
});
afterAll(() => {
  engine.dispose();
  setRockBuilderSyncForTests(false);
});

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
const rockMeshes = () => scene.meshes.filter(({ name }) => name === "rock");

/** Of the body that a mesh belongs to. */
const standsAt = ({ parent }: (typeof scene.meshes)[number]) =>
  (parent!.parent as TransformNode).position.x;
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
  const fades = createRockFades(scene),
    mining = createMining(scene, () => {}, fades);
  expect(frame(mining, [rock, far], mined(40))).toEqual(["far"]);
  // Mining has taken over this rock. It still stops lamps, at the new rim on every cut.
  const rim = () => rockShadow(fades.cutNode(rock.id)!, 1)!.outline.edges;
  expect(rim()).toEqual(rockRim(grid.solid).edges);
  const whole = rockMeshes()[0]!.getTotalVertices();
  for (let i = 0; i < 12; i++) frame(mining, [rock, far], mined(20));
  expect(rockMeshes()).toHaveLength(1);
  expect(rockMeshes()[0]!.getTotalVertices()).not.toBe(whole);
  expect(rim()).toEqual(rockRim(eaten(20)).edges);
  // The server takes an empty rock away: it flies apart, in place from the first picture on.
  frame(mining, [far], { beams: [], rocks: [] });
  expect(rockMeshes().length).toBeGreaterThan(2);
  for (const { parent } of rockMeshes())
    expect((parent as TransformNode).scaling.x).toBeGreaterThan(0.9);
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
        Math.min(...rockMeshes().map((m) => Math.abs(standsAt(m) - x))),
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

it("cuts a cell out of a large rock without another picture of the rest", () => {
  const mining = createMining(scene, () => {}),
    big: RockBody = { ...rock, id: "big", y: 70, radius: 50, heading: 0 },
    { n, solid } = rockGrid(big.seed, big.radius),
    { vein } = rockInside(big.seed, big.radius, ["titanium", "ice"]),
    left = solid.slice(),
    carve = (): MiningSceneState => ({
      beams: [],
      rocks: [
        {
          ...{ id: "big", left: 90, total: 100 },
          form: {
            ...{ cellsLeft: packCells(left), rockRadius: 50 },
            ...{ frameX: 0, frameY: 70, fromX: 0, fromY: 70 },
            minerals: "titanium,ice",
            ...toldOre(vein, { n, solid }, left),
          },
        },
      ],
    });
  // It is prepared as soon as the ship is near, and the environment draws it until then.
  expect(frame(mining, [{ ...big, y: 170 }], { beams: [], rocks: [] })).toEqual(
    ["big"],
  );
  expect(rockMeshes()).toHaveLength(0);
  for (const k of [...solid.keys()].filter((k) => solid[k]).slice(0, 4))
    left[k] = 0;
  expect(frame(mining, [big], carve())).toEqual([]);
  frame(mining, [big], carve());
  const before = new Set(rockMeshes());
  expect(before.size).toBeGreaterThan(10);
  left[[...left.keys()].find((k) => left[k])!] = 0;
  frame(mining, [big], carve());
  const kept = rockMeshes().filter((mesh) => before.has(mesh));
  expect(rockMeshes()).toHaveLength(before.size);
  expect(kept.length).toBeGreaterThan(before.size / 2);
  expect(kept.length).toBeLessThan(before.size);
  expect(n).toBe(40);
  mining.dispose();
}, 60_000);

it("a crater glows however large it is, and the part that came loose with it does not", () => {
  const before = grid.solid.slice(),
    solid = [...before.keys()].filter((k) => before[k]),
    crater = solid.slice(60, 100),
    part = solid.slice(0, 30),
    now = before.slice(),
    own = new Uint8Array(before.length);
  for (const k of [...crater, ...part]) now[k] = 0;
  for (const k of part) own[k] = 1;
  const { gone, hit } = cutCells(before, now, grid, [packCells(own)]);
  expect(gone).toHaveLength(70);
  expect(hit).toEqual(crater);
});

it("keeps showing the uncut asteroid in the environment when the rock worker is unavailable", () => {
  setRockBuilderSyncForTests(false);
  const isolated = new Scene(engine);
  const mining = createMining(isolated, () => {});
  try {
    // With no Worker API and sync disabled, carved build fails without marking ready,
    // so mining does not hide the uncut rock from the environment.
    expect(frame(mining, [rock, far], mined(40))).toEqual(["rock", "far"]);
    expect(frame(mining, [rock, far], mined(20))).toEqual(["rock", "far"]);
  } finally {
    mining.dispose();
    isolated.dispose();
    setRockBuilderSyncForTests(true);
  }
});

it.each(["strongbox", "crystal-chest"])(
  "the lights of a %s come with its body and its lid",
  async (chest) => {
    const pieces = await loadPieces(
      scene,
      new Uint8Array(readFileSync(`assets/runtime/mining/r002/${chest}.glb`)),
    );
    expect([...pieces.keys()].sort()).toEqual([
      "crate-body",
      "crate-inside",
      "crate-lid",
    ]);
    for (const part of ["crate-body", "crate-lid"])
      expect(
        pieces
          .get(part)!
          .map(({ paint }) => paint)
          .sort(),
      ).toEqual(["chest", "glow"]);
  },
);
it.each(["bodies first", "gap", "bare stone", "plain", "beam first"])(
  "hands a broken rock directly to its pieces when the updates arrive apart (%s)",
  (order) => {
    const fades = createAppearFades(scene);
    fades.settle();
    const views = createRockFades(scene),
      mining = createMining(scene, () => {}, views),
      child = { ...rock, id: "rock~3.0", x: 3 },
      state = {
        beams: [],
        rocks: [
          { id: child.id, left: 10, total: 10, form: form(eaten(30), 3) },
        ],
      },
      previous =
        order === "bare stone"
          ? {
              beams: [],
              rocks: [
                { id: rock.id, left: 0, total: 0, form: form(eaten(20)) },
              ],
            }
          : mined(20),
      draw = (bodies: RockBody[], rows: MiningSceneState) => {
        const whole = frame(mining, bodies, rows, order === "plain");
        views.begin(bodies, origin);
        views.finish();
        return whole;
      };
    try {
      draw([rock], previous);
      for (let ms = 0; ms <= 1100; ms += 100) fades.step(ms);
      const parent = views.cutNode(rock.id)!;
      if (order === "gap") {
        draw([], { beams: [], rocks: [] });
        expect(scene.getTransformNodeByName("rock-crumb")).toBeTruthy();
      } else {
        // Real ids are available through sharedWorld.bodies before the scene update.
        const early =
          order === "beam first"
            ? {
                rocks: [],
                beams: previous.beams.map((beam) => ({
                  ...beam,
                  rockId: child.id,
                  rock: child,
                })),
              }
            : previous;
        for (let i = 0; i < 5; i++) expect(draw([child], early)).toEqual([]);
        expect(parent.isEnabled()).toBe(true);
        expect(scene.getTransformNodeByName("rock-crumb")).toBeNull();
      }
      expect(draw([child], state)).toEqual([]);
      expect(parent.isDisposed()).toBe(true);
      expect(scene.getTransformNodeByName("rock-crumb")).toBeNull();
      const node = views.cutNode(child.id)!;
      expect(node.position.x).toBeCloseTo(order === "plain" ? child.x : 0);
      expect(fades.share(node)).toBe(1);
      expect(rockMeshes()).toHaveLength(1);
      draw([], { beams: [], rocks: [] });
      expect(fades.leaving(node)).toBe(true);
      for (let ms = 1200; ms <= 1800; ms += 100) fades.step(ms);
      expect(node.isDisposed()).toBe(true);
    } finally {
      mining.dispose();
      fades.dispose();
    }
  },
);

it("bounds the wait when a fragment shape never arrives", () => {
  const mining = createMining(scene, () => {}),
    child = { ...rock, id: "rock~3.0" };
  frame(mining, [rock], mined(20));
  for (let i = 0; i < 32; i++) frame(mining, [child], mined(20));
  expect(rockMeshes()).toHaveLength(0);
  expect(frame(mining, [child], mined(20))).toEqual([child.id]);
  mining.dispose();
});

it("releases only the matching ore at full size, then reuses the draw for a range arrival", async () => {
  const triangle = {
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2],
    shades: [1, 1, 1],
    paint: "stone",
  };
  const load = vi
    .spyOn(models, "loadPieces")
    .mockResolvedValue(new Map([["crust-iron", [triangle]]]));
  const fades = createAppearFades(scene),
    mining = createMining(scene, () => {}),
    child = { ...rock, id: "rock~3.0", x: 3 },
    rows = {
      beams: [],
      rocks: [{ id: child.id, left: 12, total: 12, form: form(eaten(30), 3) }],
    },
    ore: Find = {
      id: "ore",
      x: 12,
      y: 30,
      find: "ore",
      oreRock: rock.id,
      look: "iron",
      theme: "federation",
      open: false,
    },
    draw = (...items: Find[]) => {
      mining.bodies([child], rows, origin, 0.05, false);
      mining.update(items, origin, 0.05, 6, false);
    };
  try {
    fades.settle();
    for (let ms = 0; ms <= 1100; ms += 100) fades.step(ms);
    frame(mining, [rock], mined(20));
    for (let i = 0; i < 10; i++) draw();
    draw(ore);
    await Promise.resolve();
    draw(ore);
    const mesh = scene.meshes.find((m) => m.name.startsWith("ore-")) as Mesh;
    expect(mesh.thinInstanceCount).toBe(1);
    const first = mesh.thinInstanceGetWorldMatrices()[0]!;
    expect(first.m[15]).toBe(1);
    expect(first.getTranslation().x).toBeCloseTo(0, 1);
    expect(
      Math.hypot(first.m[0]!, first.m[1]!, first.m[2]!),
    ).toBeGreaterThanOrEqual(0.89);
    draw({ ...ore, taken: true });
    draw();
    expect(mesh.isEnabled()).toBe(false);
    draw({ ...ore, oreRock: "different" });
    expect(mesh.thinInstanceCount).toBe(1);
    expect(scene.getTransformNodeByName("fade:ore")).toBeTruthy();
    draw();
    expect(mesh.isEnabled()).toBe(false);
    for (let i = 0; i < 32; i++) draw();
    draw(ore);
    expect(scene.getTransformNodeByName("fade:ore")).toBeTruthy();
  } finally {
    mining.dispose();
    fades.dispose();
    load.mockRestore();
  }
});
