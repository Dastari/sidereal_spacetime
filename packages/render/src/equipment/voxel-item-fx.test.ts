import { crewItem } from "@sidereal/content/crew-items";
import { createLocalLightBudget } from "../local-light-budget";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";

import { afterEach, expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { createHandheldFeedback } from "./handheld-impact";
import { createVoxelFxPlayer } from "./voxel-item-fx";
const engines: NullEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
  vi.restoreAllMocks();
});
function setup(maxIdle = 4) {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine),
    parent = new TransformNode("owner", scene);
  const original = SceneLoader.LoadAssetContainerAsync.bind(SceneLoader);
  const loader = vi
    .spyOn(SceneLoader, "LoadAssetContainerAsync")
    .mockImplementation((_base, file, s) =>
      original(
        "",
        "data:model/gltf-binary;base64," +
          readFileSync(
            new URL(
              "../../../../assets/runtime/crew/items/r001/" + String(file),
              import.meta.url,
            ),
          ).toString("base64"),
        s,
        undefined,
        ".glb",
      ),
    );
  vi.spyOn(engine, "getDeltaTime").mockReturnValue(100);
  const onMesh = vi.fn();
  const player = createVoxelFxPlayer(scene, parent, {
    maxLive: 4,
    maxIdle,
    onMesh,
  });
  const tick = (frames = 40) => {
    for (let i = 0; i < frames; i++)
      scene.onBeforeRenderObservable.notifyObservers(scene);
  };
  return { scene, parent, player, loader, onMesh, tick };
}
test("real authored clones reuse geometry, reset tint, pose and opacity, and retain separate concurrent materials", async () => {
  const { player, scene, onMesh, tick } = setup();
  await player.spawn("beam-lance", {
    at: Vector3.Zero(),
    direction: Vector3.Right(),
    lengthM: 40,
    tint: Color3.Red(),
    scale: 2,
    holdS: 0.1,
  });
  const first = player.meshes(),
    materials = first
      .map((m) => m.material)
      .filter((m): m is PBRMaterial => m instanceof PBRMaterial);
  tick();
  expect(player.count).toBe(0);
  await player.spawn("beam-lance", { at: new Vector3(3, 4, 5), holdS: 0.1 });
  expect(player.meshes()).toEqual(first);
  const root = scene.getTransformNodeByName("crew-fx:beam-lance")!;
  expect(root.position.asArray()).toEqual([3, 4, 5]);
  expect(root.rotationQuaternion!.asArray()).toEqual([0, 0, 0, 1]);
  expect(root.scaling.asArray()).toEqual([1, 1, 1]);
  expect(materials.some((m) => m.emissiveColor.equals(Color3.Red()))).toBe(
    false,
  );
  expect(materials.every((m) => m.alpha > 0)).toBe(true);
  await player.spawn("beam-lance", {
    at: Vector3.Zero(),
    tint: Color3.Green(),
    holdS: 0.1,
  });
  expect(
    player
      .meshes()
      .slice(first.length)
      .every(
        (m) => !m.material || !materials.includes(m.material as PBRMaterial),
      ),
  ).toBe(true);
  expect(onMesh).toHaveBeenCalledTimes(first.length * 2);
  tick();
  player.dispose();
  expect(scene.meshes).toHaveLength(0);
});
test("hundreds of identical authored bursts create one bundle after warmup", async () => {
  const { player, loader, onMesh, tick, scene } = setup();
  for (let i = 0; i < 200; i++) {
    await player.spawn("muzzle-flash", { at: Vector3.Zero() });
    tick(4);
  }
  expect(player.count).toBe(0);
  expect(loader).toHaveBeenCalledTimes(1);
  const clones = scene.meshes.filter((m) => m.name.startsWith("crew-fx:"));
  expect(onMesh).toHaveBeenCalledTimes(clones.length);
  expect(clones.length).toBeGreaterThan(0);
  player.dispose();
  expect(scene.meshes).toHaveLength(0);
});
test("global idle cap spans files and eviction callbacks fire once before parent disposal", async () => {
  const { player, tick, scene, parent } = setup(2),
    callbacks = Array.from({ length: 6 }, () => vi.fn());
  for (let i = 0; i < 6; i++)
    await player.spawn("beam-lance", {
      at: Vector3.Zero(),
      holdS: 0.1,
      onEnd: callbacks[i],
    });
  expect(player.count).toBe(4);
  expect(callbacks[0]).toHaveBeenCalledTimes(1);
  expect(callbacks[1]).toHaveBeenCalledTimes(1);
  tick();
  expect(callbacks.every((c) => c.mock.calls.length === 1)).toBe(true);
  for (const file of ["muzzle-flash", "impact-spark", "smoke-puff"]) {
    await player.spawn(file, { at: Vector3.Zero() });
    tick(100);
  }
  expect(
    scene.transformNodes.filter(
      (n) => n.parent === parent && n.name.startsWith("crew-fx:"),
    ).length,
  ).toBeLessThanOrEqual(2);
  parent.dispose();
  player.dispose();
  expect(player.count).toBe(0);
  expect(scene.meshes).toHaveLength(0);
  expect(
    scene.materials.filter((m) => m.name.startsWith("crew-fx:")),
  ).toHaveLength(0);
});
test("late asset completion after owner disposal publishes no effect", async () => {
  const f = setup();
  const original = f.loader.getMockImplementation()!;
  let complete!: () => void;
  const gate = new Promise<void>((resolve) => (complete = resolve));
  f.loader.mockImplementation(async (...args) => {
    await gate;
    return original(...args);
  });
  const pending = f.player.spawn("muzzle-flash", { at: Vector3.Zero() });
  f.parent.dispose();
  complete();
  await pending;
  await Promise.resolve();
  expect(f.player.count).toBe(0);
  expect(f.scene.meshes).toHaveLength(0);
});

test("reused short flash retains its first rendered frame when delta exceeds its duration", async () => {
  const f = setup();
  await f.player.spawn("muzzle-flash", { at: Vector3.Zero() });
  f.tick(1);
  expect(f.player.count).toBe(1);
  f.tick(1);
  expect(f.player.count).toBe(0);
  await f.player.spawn("muzzle-flash", { at: Vector3.Zero() });
  f.tick(1);
  expect(f.player.count).toBe(1);
  f.tick(1);
  expect(f.player.count).toBe(0);
  f.player.dispose();
});

test.each(["parent", "player", "throw"])(
  "onMesh %s teardown leaves no cloned material or late effect",
  async (mode) => {
    const f = setup();
    f.player.dispose();
    const player = createVoxelFxPlayer(f.scene, f.parent, {
      onMesh: () => {
        if (mode === "parent") f.parent.dispose();
        else if (mode === "player") player.dispose();
        else throw Error("callback failed");
      },
    });
    if (mode === "throw")
      await expect(
        player.spawn("muzzle-flash", { at: Vector3.Zero() }),
      ).rejects.toThrow("callback failed");
    else await player.spawn("muzzle-flash", { at: Vector3.Zero() });
    player.dispose();
    await Promise.resolve();
    await Promise.resolve();
    expect(player.count).toBe(0);
    expect(f.scene.meshes).toHaveLength(0);
    expect(
      f.scene.materials.filter((m) => m.name.startsWith("crew-fx:")),
    ).toHaveLength(0);
    const calls = f.loader.mock.calls.length;
    await player.spawn("muzzle-flash", { at: Vector3.Zero() });
    expect(f.loader).toHaveBeenCalledTimes(calls);
  },
);

test.each(["explicit", "parent", "scene"])(
  "%s teardown drains every effect when an onEnd throws",
  async (mode) => {
    const f = setup(),
      peerEnd = vi.fn();
    await f.player.spawn("muzzle-flash", {
      at: Vector3.Zero(),
      onEnd: () => {
        throw Error("callback failed");
      },
    });
    await f.player.spawn("muzzle-flash", {
      at: Vector3.Zero(),
      onEnd: peerEnd,
    });
    if (mode === "explicit")
      expect(() => f.player.dispose()).toThrow("callback failed");
    else if (mode === "parent") expect(() => f.parent.dispose()).not.toThrow();
    else expect(() => f.scene.dispose()).not.toThrow();
    f.player.dispose();
    await Promise.resolve();
    await Promise.resolve();
    expect(f.player.count).toBe(0);
    expect(peerEnd).toHaveBeenCalledTimes(1);
    expect(f.scene.meshes).toHaveLength(0);
    expect(
      f.scene.materials.filter((m) => m.name.startsWith("crew-fx:")),
    ).toHaveLength(0);
  },
);

const origin = {
  position: new Vector3(0, 1.3, 0),
  direction: new Vector3(0, 0, -1),
};

test("flashes affect a bounded group of nearby receivers and never spill to the whole scene", () => {
  const f = setup();
  f.player.dispose();
  const feedback = createHandheldFeedback(f.scene, f.parent);
  const slots = [...f.scene.lights];
  expect(slots).toHaveLength(2);
  expect(slots.every((light) => !light.isEnabled())).toBe(true);
  const budget = createLocalLightBudget();
  const frame = { focus: Vector3.Zero() };
  f.parent.position.x = 30;
  const box = (x: number) => {
    const mesh = CreateBox("wall", { size: 0.2 }, f.scene);
    mesh.position.x = x;
    mesh.computeWorldMatrix(true);
    return mesh;
  };
  const far = box(0),
    near = box(30);
  const hidden = box(30);
  hidden.setEnabled(false);
  const effect = box(30);
  effect.metadata = { role: "effect" };
  for (let i = 0; i < 35; i++) box(30.2 + i * 0.02);
  const launch = (x: number) => {
    feedback.launch(new Vector3(x, 0, 0), Color3.White(), 1);
    budget.update(feedback.getLocalLightSources(), frame);
  };
  launch(0);
  const light = slots[0];
  expect(light).toBe(f.scene.lights[0]);
  const initial = light.includedOnlyMeshes;
  expect(initial).toHaveLength(12);
  expect(initial).toContain(near);
  for (const m of [hidden, effect, far])
    expect(m.lightSources).not.toContain(light);
  launch(0);
  expect(light.includedOnlyMeshes).toBe(initial);
  launch(-30);
  expect(far.lightSources).toContain(light);
  expect(near.lightSources).not.toContain(light);
  launch(100);
  expect(light.isEnabled()).toBe(false);
  expect(f.scene.meshes.some((m) => m.lightSources.includes(light))).toBe(
    false,
  );
  budget.dispose();
  feedback.dispose();
});

test("accepted contacts share one bounded mark batch and two light slots subject to the scene budget", async () => {
  const f = setup();
  const budget = createLocalLightBudget();
  const focus = Vector3.Zero();
  f.parent.position.x = 7;
  const floor = CreateBox(
    "deck",
    { width: 50, height: 0.2, depth: 14 },
    f.scene,
  );
  floor.parent = f.parent;
  floor.position.x = 13;
  floor.computeWorldMatrix(true);
  const beam = crewItem("beam-rifle");
  f.player.shot(beam, origin, [
    { end: new Vector3(0, 1.3, -3), struck: false },
  ]);
  expect(f.scene.getMeshByName("crew impact marks")).toBeNull();
  expect(f.player.getLocalLightSources()).toHaveLength(1);
  const hits = Array.from({ length: 32 }, (_, i) => ({
    end: new Vector3(i, 1.3, -4),
    struck: true,
    deckY: 0.5,
  }));
  f.player.shot(beam, origin, hits);
  const sources = f.player.getLocalLightSources();
  expect(sources).toHaveLength(2);
  expect(f.scene.lights).toHaveLength(2);
  expect(sources[1].position.x).toBe(38);
  budget.setLimit(0);
  budget.update(sources, { focus });
  expect(f.scene.lights.every((light) => !light.isEnabled())).toBe(true);
  budget.setLimit(4);
  expect(
    f.scene.lights.every((light) => light.isEnabled() && !light.shadowEnabled),
  ).toBe(true);
  budget.update(f.player.getLocalLightSources(false), { focus });
  expect(f.scene.lights.every((light) => !light.isEnabled())).toBe(true);
  budget.update(f.player.getLocalLightSources(), { focus });
  await vi.waitFor(() => expect(f.player.count).toBe(4));
  f.tick(1);
  const marks = f.scene.meshes.filter((m) => m.name === "crew impact marks");
  expect(marks).toHaveLength(1);
  expect(marks[0].isPickable).toBe(false);
  expect(marks[0].isEnabled()).toBe(true);
  const vertices = marks[0].getVerticesData(VertexBuffer.PositionKind)!;
  expect(vertices.length).toBeLessThan(3000);
  expect(vertices[1]).toBeCloseTo(0.512);
  expect(Math.min(...vertices.filter((_, i) => i % 3 === 0))).toBeGreaterThan(
    7,
  );
  f.tick(3);
  expect(f.player.getLocalLightSources()).toHaveLength(0);
  expect(f.scene.lights.every((light) => !light.isEnabled())).toBe(true);
  f.tick(20);
  expect(marks[0].isEnabled()).toBe(false);
  expect(f.player.count).toBe(0);
  budget.dispose();
  f.parent.dispose();
  expect(f.scene.lights).toHaveLength(0);
  expect(f.scene.meshes).toHaveLength(0);
});

test.each([
  ["rail-rifle", "plasma-bolt", 1.35],
  ["rifle", "tracer", 0.92],
  ["shotgun", "tracer", 0.56],
] as const)(
  "distinct %s moving effects wait for visual arrival before showing a contact",
  async (id, effect, scale) => {
    const f = setup();
    f.player.shot(crewItem(id), origin, [
      { end: new Vector3(0, 1.3, -4), struck: true },
    ]);
    await vi.waitFor(() =>
      expect(f.scene.getTransformNodeByName("crew-fx:" + effect)).toBeTruthy(),
    );
    f.tick(1);
    expect(
      f.scene.getTransformNodeByName("crew-fx:" + effect)!.scaling.x,
    ).toBeCloseTo(scale);
    expect(f.scene.getMeshByName("crew impact marks")).toBeNull();
    f.tick(8);
    expect(f.scene.getMeshByName("crew impact marks")?.isEnabled()).toBe(true);
    f.player.dispose();
    await Promise.resolve();
    expect(f.scene.lights).toHaveLength(0);
    expect(f.scene.meshes).toHaveLength(0);
  },
);

test("the laser contracts around its fixed endpoints and releases its launch colour on reuse", async () => {
  const f = setup();
  f.player.shot(crewItem("beam-rifle"), origin, [
    { end: new Vector3(0, 1.3, -6), struck: false },
  ]);
  await vi.waitFor(() => expect(f.player.count).toBe(2));
  const beam = f.scene.getTransformNodeByName("crew-fx:beam-lance")!;
  const flash = f.scene.getTransformNodeByName("crew-fx:muzzle-flash")!;
  const material = flash
    .getChildMeshes()
    .find((mesh) => mesh.material?.name.includes("fx:glow@"))!
    .material as PBRMaterial;
  expect(material.emissiveColor.b).toBeGreaterThan(material.emissiveColor.r);
  f.tick(1);
  const width = beam.scaling.x;
  expect(beam.scaling.z).toBeCloseTo(6);
  f.tick(1);
  expect(beam.scaling.x).toBeLessThan(width);
  expect(beam.scaling.z).toBeCloseTo(6);
  f.tick(4);
  await f.player.spawn("muzzle-flash", { at: Vector3.Zero() });
  expect(material.emissiveColor.r).toBeGreaterThan(material.emissiveColor.b);
  expect(f.scene.getTransformNodeByName("crew-fx:muzzle-flash")).toBe(flash);
  f.player.dispose();
});

test("a moving socket updates both visual origins but keeps the original contact in place", async () => {
  const f = setup();
  vi.mocked(f.scene.getEngine().getDeltaTime).mockReturnValue(10);
  const position = origin.position.clone();
  const end = new Vector3(0, 1.3, -6);
  const follow = vi.fn((): typeof origin | undefined => ({
    ...origin,
    position,
  }));
  f.player.shot(crewItem("beam-rifle"), { ...origin, follow }, [
    { end, struck: false },
  ]);
  await vi.waitFor(() => expect(f.player.count).toBe(2));
  const beam = f.scene.getTransformNodeByName("crew-fx:beam-lance")!;
  const flash = f.scene.getTransformNodeByName("crew-fx:muzzle-flash")!;
  f.tick(1);
  position.set(2, 1.6, 1);
  f.tick(1);
  expect(follow).toHaveBeenCalledTimes(2);
  expect(beam.position.equals(position)).toBe(true);
  expect(flash.position.equals(position)).toBe(true);
  const contact = Vector3.TransformCoordinates(
    origin.direction,
    beam.computeWorldMatrix(true),
  );
  expect(Vector3.Distance(contact, end)).toBeLessThan(1e-5);
  follow.mockReturnValue(undefined);
  f.tick(1);
  expect(beam.isEnabled()).toBe(false);
  expect(flash.isEnabled()).toBe(false);
  f.player.dispose();
});

test("travelling effects detach on the first visible frame after asset loading", async () => {
  const f = setup();
  vi.mocked(f.scene.getEngine().getDeltaTime).mockReturnValue(10);
  const position = origin.position.clone();
  f.player.shot(
    crewItem("rifle"),
    { ...origin, follow: () => ({ ...origin, position }) },
    [{ end: new Vector3(1, 1.3, -20), struck: false }],
  );
  await vi.waitFor(() => expect(f.player.count).toBe(2));
  const tracer = f.scene.getTransformNodeByName("crew-fx:tracer")!;
  position.x = 1;
  f.tick(1);
  expect(tracer.position.x).toBe(1);
  position.x = 3;
  f.tick(1);
  expect(tracer.position.x).toBe(1);
  expect(tracer.position.z).toBeLessThan(0);
  f.player.dispose();
});
