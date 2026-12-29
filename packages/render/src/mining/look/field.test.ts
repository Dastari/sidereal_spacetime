import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { rockMaterial } from "./material";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { formSeed } from "@sidereal/sim/rock-form";
import { rockGrid } from "@sidereal/sim/rock-pieces";
import { rockRim, rockShadow } from "../../ship-lamps/shadow-outlines";
import { buffersOf, runRockJob } from "./job";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import {
  createSpaceEnvironment,
  type SpaceBodyState,
} from "../../environment/index";
import { createAppearFades } from "../../appear-fade";
import { createRockField } from "./field";
import { rockBuilderOf, setRockBuilderSyncForTests } from "./rock-builder";
import { madeFor, stepFor, fieldRockKey } from "./models";

beforeAll(() => setRockBuilderSyncForTests(true));
afterAll(() => setRockBuilderSyncForTests(false));

test("rock detail stops at zero weight while coarse crystals still use both grain layers", () => {
  const scene = new Scene(new NullEngine()),
    plugin = rockMaterial(scene).pluginManager!.getPlugin("RockGrain")!;
  for (const language of [ShaderLanguage.GLSL, ShaderLanguage.WGSL]) {
    const code = plugin
      .getCustomCode("fragment", language)!
      .CUSTOM_FRAGMENT_BEFORE_LIGHTS!.replace(/\s+/g, "");
    expect(code).toContain("if(rockNear>0.0||rockBig>0.0){rockE=rockGrain(");
    expect(code).toContain("if(rockFine>0.0){rockB=rockGrain(");
    expect(code).toContain("if(rockFine>0.0){rockF=rockShard(");
    expect(code).toContain("if(rockOre>0.01&&rockSharp>0.0){rockC=rockShard(");
  }
  scene.dispose();
});

test("queues the ore pattern with the mesh, without sending live body data", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("field", scene);
  const build = vi
    .spyOn(rockBuilderOf(scene), "build")
    .mockReturnValue(() => {});
  try {
    const make = createRockField(root);
    const body = {
      id: "r",
      seed: 9,
      radius: 12,
      appearance: "iron",
      unrelated: () => {},
    };
    const first = make(body);
    first.detail(65);
    make({ ...body, id: "twin" }).detail(65);
    expect(build).toHaveBeenCalledTimes(1);
    const job = structuredClone(build.mock.calls[0]![0]);
    expect(job).toEqual({
      kind: "whole",
      body: { seed: 9, radius: 12, appearance: "iron" },
      step: stepFor(madeFor(12), 65),
    });
    expect(rockShadow(first.node, 1)).toBeUndefined();
    const built = runRockJob(job);
    const cells = rockGrid(body.seed, body.radius).solid;
    const result = structuredClone(built, { transfer: buffersOf(built) });
    expect(built[0]!.solid!.byteLength).toBe(0);
    expect(cells.byteLength).toBeGreaterThan(0);
    expect(result[0]!.solid).toEqual(cells);
    build.mock.calls[0]![2](result);
    expect(rockShadow(first.node, 1)?.outline).toEqual(rockRim(cells));
    const big = {
      seed: 9,
      radius: 60,
      minerals: "ice,,iron",
      skin: "A".repeat(24),
    };
    expect(fieldRockKey(big, 2)).not.toBe(
      fieldRockKey({ ...big, skin: "B".repeat(24) }, 2),
    );
  } finally {
    build.mockRestore();
    scene.dispose();
    engine.dispose();
  }
});

test("rocks of a field share their pictures, and each has its own place and size", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode("environment", scene),
    make = createRockField(root),
    // Another rock of the same form.
    again = Array.from({ length: 200 }, (_, i) => 6 + i).find(
      (seed) => formSeed(seed) === formSeed(5),
    )!,
    near = [6, 6.3, 6, 12].map((radius, i) => {
      const rock = make({
        ...{ id: `r${i}`, radius, appearance: i === 2 ? "ice" : "iron" },
        seed: i === 1 ? again : 5,
      });
      rock.detail(70);
      return rock;
    }),
    [a, b, ice, large] = near.map(
      ({ node }) => node.getChildMeshes()[0] as InstancedMesh,
    );
  expect(a!.sourceMesh).toBe(b!.sourceMesh);
  const shadow = rockShadow(near[0]!.node, 1)!;
  const twin = rockShadow(near[1]!.node, 1)!;
  expect(twin.outline).toBe(shadow.outline);
  expect([shadow.scale, twin.scale]).toEqual([6, 6.3]);
  expect(ice!.sourceMesh).not.toBe(a!.sourceMesh);
  expect(large!.sourceMesh).not.toBe(a!.sourceMesh);
  expect(near.map(({ node }) => node.scaling.x)).toEqual([6, 6.3, 6, 12]);
  // Its skin reaches about as far as its radius says.
  a!.computeWorldMatrix(true);
  const { maximumWorld: most, minimumWorld: least } =
    a!.getBoundingInfo().boundingBox;
  expect(Math.max(most.x, -least.x)).toBeGreaterThan(4.5);
  expect(Math.max(most.x, -least.x)).toBeLessThan(7);
  near[0]!.node.dispose();
  expect(b!.isEnabled()).toBe(true);
  root.dispose();
  expect(scene.meshes).toHaveLength(0);
  engine.dispose();
});

test("from one step of detail to the next both pictures are there until the fade is over", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    fades = createAppearFades(scene),
    root = new TransformNode("environment", scene),
    rock = createRockField(root)({ id: "r", radius: 12, seed: 5 });
  let ms = 0;
  const pass = (long: number) => {
    for (const end = ms + long; ms < end; ms += 100) fades.step(ms);
  };
  fades.settle();
  pass(1200);
  expect(rock.ready()).toBe(false);
  rock.detail(12);
  expect(rock.node.getChildMeshes()).toHaveLength(1);
  rock.detail(300);
  expect(rock.node.getChildMeshes()).toHaveLength(2);
  pass(5000);
  expect(rock.node.getChildMeshes()).toHaveLength(1);
  rock.detail(12);
  root.dispose();
  expect(scene.meshes).toHaveLength(0);
  expect(fades.count).toBe(0);
  engine.dispose();
});

test("a rock is as fine as it is seen, and does not flicker between two", () => {
  for (const radius of [3, 9, 24, 50, 140]) {
    const made = madeFor(radius);
    expect(made / radius).toBeGreaterThan(0.79);
    expect(made / radius).toBeLessThan(1.26);
    let step: number | undefined,
      changes = 0;
    for (let px = 5; px < 400; px *= 1.02) {
      const next = stepFor(made, px, step);
      if (next !== step) changes++;
      // Nor does it go back when it is a little smaller again.
      expect(stepFor(made, px * 0.9, next)).toBe(next);
      step = next;
    }
    // Once for each step of detail, and never back.
    expect(changes).toBeGreaterThan(1);
    expect(changes).toBeLessThan(7);
  }
});

test("live environment keeps XY contact transforms and becomes finer near by without being another body", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const camera = new FreeCamera("flight", Vector3.Zero(), scene);
  const environment = createSpaceEnvironment(scene);
  await environment.ready;
  const body: SpaceBodyState = {
    kind: "asteroid",
    id: "field-rock",
    appearance: "stone",
    x: 101,
    y: 100,
    height: 2,
    vx: 0,
    vy: 0,
    omega: 0,
    seed: 5,
    radius: 3,
    heading: 0.57,
  };
  const options = {
    id: "deep-space",
    x: 100,
    y: 300,
    enabled: true,
    dt: 1 / 60,
    reducedMotion: false,
    bodies: [body],
  };
  environment.update(options);
  const current = () =>
    scene.getTransformNodeByName("physical-asteroid-field-rock")!;
  const far = current(),
    corners = () => far.getChildMeshes()[0]!.getTotalVertices(),
    count = corners();
  expect(far.position.asArray()).toEqual([1, 2, 200]);
  expect(far.rotation.y).toBe(0.57);
  expect(far.metadata.bodyId).toBe("field-rock");
  far.computeWorldMatrix(true);
  environment.update(options);
  expect(far.isSynchronized()).toBe(true);
  environment.update({ ...options, x: 101 });
  expect(far.position.x).toBe(0);
  body.x += 0.5;
  environment.update(options);
  expect(current()).toBe(far);
  camera.position.z = 198;
  environment.update(options);
  expect(current()).toBe(far);
  expect(corners()).toBeGreaterThan(count);
  environment.update({ ...options, bodies: [] });
  expect(far.isDisposed()).toBe(true);
  environment.dispose();
  scene.dispose();
  engine.dispose();
});
