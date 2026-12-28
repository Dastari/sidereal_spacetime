import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createFightBudget } from "./fight-budget";
import { fightDetail, QUALITY } from "./quality-presets";
import { Shape, type CombatBatch } from "./ship-activation-batch";
import { createSmoke } from "./ship-smoke";

/** 1000 x 1000 points, 100 m from edge to edge, seen from straight above. */
function above() {
  const engine = new NullEngine({
      ...{ renderWidth: 1000, renderHeight: 1000 },
      ...{
        textureSize: 512,
        deterministicLockstep: false,
        lockstepMaxSteps: 1,
      },
    }),
    scene = new Scene(engine),
    camera = new FreeCamera("above", new Vector3(0, 100, 0), scene);
  camera.upVector = new Vector3(0, 0, 1);
  camera.setTarget(Vector3.Zero());
  camera.fov = 2 * Math.atan(0.5);
  scene.updateTransformMatrix(true);
  return { scene, view: { x: 500, y: -300, pixelsPerM: 10 } };
}

it("lowers only what is far from the middle and from what the own guns hit, and only over the budget", () => {
  const { scene, view } = above(),
    budget = createFightBudget(scene),
    run = (layers: number) => {
      for (let now = 0; now < 4000; now += 50) {
        budget.spend(layers * 100 * 100);
        budget.begin(now, view, { pieces: 1, layers: 4 });
        budget.heed(view.x + 45, view.y);
      }
    };
  run(3.9);
  expect(budget.share(-45, 0)).toBe(1);
  run(9);
  expect(budget.share(-45, 0)).toBeCloseTo(0.4);
  expect(budget.share(0, 0)).toBe(1);
  expect(budget.share(45, 0)).toBe(1);
  // What is out of the picture costs nothing at all.
  expect(budget.sees(0, 3, 0, 1)).toBe(true);
  expect(budget.sees(49, 3, -49, 1)).toBe(true);
  expect(budget.sees(60, 3, 0, 12)).toBe(true);
  expect(budget.sees(60, 3, 0, 2)).toBe(false);
  expect(budget.sees(0, 3, -70, 5)).toBe(false);
  scene.getEngine().dispose();
});

it("gives weaker pictures fewer pieces and a smaller budget", () => {
  const [low, medium, high] = (["low", "medium", "high"] as const).map((q) =>
    fightDetail(QUALITY[q]),
  );
  for (const key of ["pieces", "layers"] as const) {
    expect(low![key]).toBeLessThan(medium![key]);
    expect(medium![key]).toBeLessThan(high![key]);
  }
  expect(fightDetail({ preset: "high", particles: false })).toEqual(low);
});

it("thins a trail as it ages and under load, as dense as before and without a jump", () => {
  let load = 0,
    pieces = 1;
  type Puff = { id: string; share: number; metres2: number; light: number };
  let drawn: Puff[] = [];
  const smoke = createSmoke(),
    batch = {
      budget: {
        ...{ aside: () => 1 },
        get load() {
          return load;
        },
        get detail() {
          return { pieces, layers: 1 };
        },
      },
      strip: (_: Shape, ...a: number[]) => {
        const [x, , , , , long, wide, , share] = a as [number, ...number[]];
        if (share! > 0)
          drawn.push({
            id: "thread " + (x + long! / 2).toFixed(3),
            ...{ share: share!, metres2: 2 * long! * wide! },
            light: share! * 2 * long! * wide!,
          });
      },
      piece: (_: Shape, ...a: number[]) => {
        const [x, , , r, , , share] = a as [number, ...number[]];
        drawn.push({
          ...{
            id: "cloud " + x.toFixed(3),
            share: share!,
            metres2: 4 * r! ** 2,
          },
          // What several layers cover together, so that few dense ones can be compared with many thin ones.
          light: -Math.log(1 - Math.min(0.99, share!)) * 4 * r! ** 2,
        });
      },
    } as unknown as CombatBatch,
    fly = { x: 0, y: 0, vx: 60, vy: 0, salvo: false, remainder: 0 };
  let now = 0;
  for (; now < 2000; now += 16) {
    const { x, y } = fly;
    fly.x += 0.96;
    smoke.trail(fly, x, y, now, 1);
  }
  const look = () => {
      drawn = [];
      smoke.draw(batch, { x: 0, y: 0 }, now, 3, false);
      const sum = (key: "metres2" | "light") =>
        drawn.reduce((n, p) => n + p[key], 0);
      return { cost: sum("metres2"), light: sum("light"), all: drawn };
    },
    full = look();
  load = 1;
  const half = look();
  expect(half.cost).toBeLessThan(0.95 * full.cost);
  expect(half.light / full.light).toBeGreaterThan(0.8);
  expect(half.light / full.light).toBeLessThan(1.2);
  // Clouds still lie on each other (they would touch at 2), or the trail would fall apart into dabs.
  const at = (p: Puff) => Number(p.id.slice(6)),
    // Older than this the first ones are gone.
    strong = half.all.filter(
      (p) => p.id.startsWith("cloud") && at(p) > fly.x - 70,
    );
  strong.sort((a, b) => at(a) - at(b));
  for (let i = 1; i < strong.length; i++)
    expect(at(strong[i]!) - at(strong[i - 1]!)).toBeLessThan(
      1.3 * Math.sqrt(strong[i]!.metres2 / 4),
    );
  // Every puff comes and goes little by little.
  let before = full;
  for (load = 0; load <= 1; load += 0.05) {
    const next = look(),
      last = new Map(before.all.map((p) => [p.id, p.share]));
    if (load)
      for (const p of next.all) {
        const was = last.get(p.id);
        if (was !== undefined)
          expect(Math.abs(p.share - was)).toBeLessThan(0.05);
        else expect(p.share).toBeLessThan(0.05);
      }
    before = next;
  }
  load = 0;
  pieces = 0.4;
  expect(look().cost).toBeLessThan(0.95 * full.cost);
});
