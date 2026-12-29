import { readdirSync, readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createAppearFades } from "../appear-fade";
import { isStaticMaterialUse } from "../static-material-freeze";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { createWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import { gateStep } from "./far-steps";
import { createJumpGates, type JumpGateState } from "./index";

const FOLDER = new URL(
  "../../../../assets/runtime/station/kit-r001/",
  import.meta.url,
);
const kit = createStationKit(
  readdirSync(FOLDER)
    .filter((name) => name.endsWith(".glb"))
    .flatMap((name) => {
      const file = readFileSync(new URL(name, FOLDER));
      return readStationKitFile(
        file.buffer.slice(
          file.byteOffset,
          file.byteOffset + file.byteLength,
        ) as ArrayBuffer,
      );
    }),
);

const stands = (id: string, look: string, x: number): JumpGateState => ({
  ...{ id, look, factionId: "", x, y: 0, heading: 0 },
  ...{ phase: "standby", elapsed: 0, length: 1, busy: false },
  ...{ arriving: 0, shipId: "" },
});
it("comes into view and goes out of it dot by dot, but not in a jump", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  new FreeCamera("camera", Vector3.Zero(), scene);
  const fades = createAppearFades(scene),
    gates = createJumpGates(scene, { kit: () => Promise.resolve(kit) }),
    at = { x: 0, y: 0 },
    here = [stands("here", "ring", 5)],
    root = () => scene.getTransformNodeByName("jump-gate:here");
  let now = 0;
  const pass = (ms: number) => {
    for (const end = now + ms; now < end;) fades.step((now += 50));
  };
  fades.settle();
  pass(1100);
  gates.update(here, at, 1);
  // Even without a preview the first draw cannot finish the whole ring.
  await Promise.resolve();
  const clock = vi.spyOn(performance, "now").mockImplementation(() => ++now);
  try {
    gates.update(here, at, 1);
    expect(root()).toBeNull();
  } finally {
    clock.mockRestore();
  }
  // Its shaders are made first, a step in each picture.
  for (let i = 0; i < 900 && !root()?.isEnabled(); i++) {
    await Promise.resolve();
    scene.onAfterRenderObservable.notifyObservers(scene);
    gates.update(here, at, 1);
  }
  expect(root()?.isEnabled()).toBe(true);
  expect(fades.share(root()!)).toBe(0);
  pass(4000);
  expect(fades.share(root()!)).toBe(1);
  // Out of sight: it stays at its place in the world until nothing of it is left.
  gates.update([], at, 2);
  pass(250);
  gates.update([], { x: 3, y: 0 }, 2);
  expect(root()!.position.x).toBe(2);
  expect(fades.share(root()!)).toBeCloseTo(0.5);
  // Seen again: it turns round.
  gates.update(here, at, 2);
  pass(300);
  expect(fades.share(root()!)).toBe(1);
  gates.update([], at, 2);
  pass(600);
  expect(root()).toBeNull();
  gates.dispose();
  scene.dispose();
  engine.dispose();
});

it.each([
  ["ring", /^jump-gate(-ring)?$/],
  ["wild", /^jump-gate(-pods(-far)?|-light)?$/],
])(
  "the gate at the other end of a jump needs no new triangles: %s",
  async (look, shapes) => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      gates = createJumpGates(scene, { kit: () => Promise.resolve(kit) }),
      gate = (id: string, x: number) => stands(id, look, x),
      solids = (id: string) =>
        (
          scene.getTransformNodeByName(`jump-gate:${id}`)?.getChildMeshes() ??
          []
        ).filter((mesh) => shapes.test(mesh.name)) as Mesh[];
    gates.update([gate("here", 0)], { x: 0, y: 0 }, 1);
    await Promise.resolve();
    // A wild gate is made in parts, one in each picture.
    for (let i = 0; i < 12; i++)
      gates.update([gate("here", 0)], { x: 0, y: 0 }, 2);
    const before = solids("here").map((mesh) => mesh.geometry);
    expect(before.length).toBeGreaterThan(1);
    // The ship is thrown: this gate is far away, the other one near.
    gates.update([gate("there", 9e6)], { x: 9e6, y: 0 }, 3);
    expect(solids("here")).toEqual([]);
    expect(solids("there").map((mesh) => mesh.geometry)).toEqual(before);
    const arrival = scene.getTransformNodeByName("jump-gate:there")!;
    arrival.computeWorldMatrix();
    gates.update([gate("there", 9e6)], { x: 9e6, y: 0 }, 4);
    expect(arrival.isSynchronized()).toBe(true);
    gates.update(
      [{ ...gate("there", 9e6), heading: 0.5 }],
      { x: 9e6 + 2, y: 3 },
      5,
    );
    expect(arrival.position.asArray()).toEqual([-2, 0, 3]);
    expect(arrival.rotation.y).toBe(0.5);
    expect(
      solids("there").every(
        (mesh) =>
          // Off: the version for far away and the light of a shut gate.
          mesh.isEnabled(false) === !/far|light/.test(mesh.name),
      ),
    ).toBe(true);
    // Nothing of them stays for long.
    gates.update([], { x: 0, y: 0 }, 100);
    expect(scene.meshes).toHaveLength(0);
    gates.dispose();
    scene.dispose();
    engine.dispose();
  },
);

// Each look once was up to 33 draws of one material that was worked out again in every picture (#766).
it.each([
  ["halves", 5],
  ["ring", 6],
  ["wild", 7],
])("a gate is a few draws, and its paints rest: %s", async (look, most) => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    gates = createJumpGates(scene, { kit: () => Promise.resolve(kit) }),
    here = [stands("here", look, 0)];
  for (let i = 0; i < 14; i++) {
    gates.update(here, { x: 0, y: 0 }, 1);
    await Promise.resolve();
  }
  const meshes = scene
    .getTransformNodeByName("jump-gate:here")!
    .getChildMeshes()
    .filter((mesh) => mesh.getTotalIndices());
  expect(meshes.length).toBeGreaterThan(2);
  expect(meshes.length).toBeLessThanOrEqual(most);
  const solid = meshes.filter(({ material }) =>
    material?.name.startsWith("station-solid"),
  );
  expect(solid.length).toBeGreaterThan(0);
  expect(solid.filter((mesh) => !isStaticMaterialUse(mesh))).toEqual([]);
  // The coils of the rings change their light with the power.
  for (const mesh of meshes)
    if (mesh.name === "jump-gate-coils")
      expect(isStaticMaterialUse(mesh)).toBe(false);
  gates.dispose();
  scene.dispose();
  engine.dispose();
});

it("shows ever fewer triangles far away, in the same draws", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("camera", new Vector3(0, 150, 0), scene),
    gates = createJumpGates(scene, { kit: () => Promise.resolve(kit) }),
    here = [stands("here", "ring", 0)],
    parts = () =>
      scene
        .getTransformNodeByName("jump-gate:here")!
        .getChildMeshes()
        .filter((mesh) => /^jump-gate(-ring)?$/.test(mesh.name)) as Mesh[],
    corners = () =>
      parts().map((mesh) => mesh.subMeshes.map((part) => part.indexCount)),
    from = async (height: number) => {
      camera.position.y = height;
      for (let i = 0; i < 4; i++) {
        gates.update(here, { x: 0, y: 0 }, 1);
        scene.render();
        await new Promise((done) => setTimeout(done));
      }
      return corners().map(([count]) => count!);
    };
  camera.setTarget(Vector3.Zero());
  const near = await from(150);
  for (let i = 0; i < 300 && parts()[1]!.getTotalIndices() === near[1]; i++)
    await from(150);
  expect(await from(150)).toEqual(near);
  const middle = await from(1500),
    far = await from(12_000);
  // The ring is drawn four times.
  expect(middle[1]).toBeLessThan(near[1]! * 0.6);
  expect(far[1]).toBeLessThan(near[1]! * 0.4);
  expect(far[0]).toBeLessThan(near[0]! * 0.7);
  expect(far.every((count) => count > 0)).toBe(true);
  expect(parts().every((mesh) => mesh.subMeshes.length === 1)).toBe(true);
  // Back near it is whole, while a second one far off has a step of its own.
  expect(await from(150)).toEqual(near);
  gates.update([...here, stands("there", "ring", 900)], { x: 0, y: 0 }, 1);
  expect(
    scene
      .getTransformNodeByName("jump-gate:there")!
      .getChildMeshes()
      .filter((mesh) => mesh.name === "jump-gate-ring")
      .map((mesh) => mesh.subMeshes[0]!.indexCount),
  ).toEqual([middle[1]]);
  expect(corners()[1]).toEqual([near[1]]);
  gates.dispose();
  scene.dispose();
  engine.dispose();
}, 30_000);
it("does not flicker between two steps", () => {
  expect(gateStep(10, 0)).toBe(0);
  expect(gateStep(0.45, 0)).toBe(1);
  expect(gateStep(0.55, 1)).toBe(1);
  expect(gateStep(0.6, 1)).toBe(0);
  expect(gateStep(0.1, 0)).toBe(2);
});

it("keeps a prepared ring hidden across a row gap and reuses it only in the same paint", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  new FreeCamera("camera", Vector3.Zero(), scene);
  const fades = createAppearFades(scene),
    gates = createJumpGates(scene, { kit: () => Promise.resolve(kit) });
  const at = { x: 0, y: 0 },
    first = stands("first", "ring", 130),
    next = stands("next", "ring", 200);
  const root = (id: string) => scene.getTransformNodeByName("jump-gate:" + id);
  try {
    gates.prepare([first], 1, Infinity);
    await Promise.resolve();
    gates.prepare([first], 1, Infinity);
    for (let n = 0; n < 1600 && !gates.prepare([first], 1, Infinity); n++) {
      await Promise.resolve();
      scene.onAfterRenderObservable.notifyObservers(scene);
    }
    expect(gates.prepare([first], 1, Infinity)).toBe(true);
    const original = root("first")!;
    gates.update([{ ...first, arriving: 1 }], at, 2);
    expect(original.isEnabled()).toBe(true);
    expect(original.position.x).toBe(130);
    const light = original
      .getChildMeshes()
      .find((m) => m.name === "jump-gate-light")!;
    expect(light.isEnabled()).toBe(true);
    gates.update([], at, 3, { hidden: true });
    expect(original.isEnabled()).toBe(false);
    expect(root("first")).toBeNull();
    expect(gates.prepare([next], 4, Infinity)).toBe(true);
    expect(root("next")).toBe(original);
    gates.update([], at, 5);
    expect(root("next")).toBeNull();
    expect(original.isEnabled()).toBe(false);
    fades.settle();
    for (let i = 0; i < 25; i++) fades.step(i * 50);
    gates.update([next], at, 6);
    expect(root("next")).toBe(original);
    expect(original.position.x).toBe(200);
    expect(light.isEnabled()).toBe(false);
    expect(fades.share(original)).toBe(0);
    gates.update([], at, 7, { hidden: true });
    gates.prepare([{ ...first, factionId: "other" }], 8, Infinity);
    expect(root("first")).not.toBe(original);
    expect(root("first")).not.toBeNull();
    gates.update([], at, 90);
    expect(original.isDisposed()).toBe(true);
  } finally {
    gates.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it("yields during ring preparation and can abandon an unfinished gate without drawing", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const gates = createJumpGates(scene, { kit: () => Promise.resolve(kit) });
  const preview = [stands("next", "ring", 300)];
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => ++now);
  try {
    gates.prepare(preview, 1, Infinity);
    await Promise.resolve();
    for (let i = 0; i < 5; i++)
      expect(gates.prepare(preview, 1, now + 3)).toBe(false);
    expect(scene.meshes).toHaveLength(0);
    gates.update([], { x: 0, y: 0 }, 2);
    gates.prepare(preview, 3, Infinity);
    const root = scene.getTransformNodeByName("jump-gate:next")!;
    expect(root.isEnabled()).toBe(false);
    expect(root.getChildMeshes().some((mesh) => mesh.isEnabled())).toBe(false);
    gates.update([], { x: 0, y: 0 }, 4);
    expect(root.isDisposed()).toBe(true);
  } finally {
    clock.mockRestore();
    gates.dispose();
    engine.dispose();
  }
});

it("shows an arriving gate as soon as shaders finish even when WebGPU pipeline prewarm stalls", async () => {
  const timings: number[] = [];
  for (const stall of [false, true]) {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      queue = createWebGPUPipelinePrewarm(scene);
    Object.defineProperty(queue, "supported", { value: true });
    queue.ensureMeshReady = () => !stall;
    let now = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
    const gates = createJumpGates(scene, { kit: () => Promise.resolve(kit) }),
      here = [{ ...stands("arriving", "ring", 5), arriving: 1 }],
      at = { x: 0, y: 0 };
    try {
      for (let i = 0; i < 600; i++) {
        gates.update(here, at, now / 1000);
        if (scene.getTransformNodeByName("jump-gate:arriving")?.isEnabled())
          break;
        scene.onAfterRenderObservable.notifyObservers(scene);
        for (let j = 0; j < 8; j++) await Promise.resolve();
        now += 50;
      }
      expect(
        scene.getTransformNodeByName("jump-gate:arriving")?.isEnabled(),
      ).toBe(true);
      timings.push(now);
    } finally {
      clock.mockRestore();
      queue.dispose();
      gates.dispose();
      scene.dispose();
      engine.dispose();
    }
  }
  expect(timings[1]).toBe(timings[0]);
});
