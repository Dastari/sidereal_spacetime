import { crewItem } from "@sidereal/content/crew-items";
import { STUN_COLOR } from "@sidereal/content/weapon-feel";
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

test("rapid fire reuses two depth-tested sprites without changing receiver lights", () => {
  const f = setup();
  f.player.dispose();
  const feedback = createHandheldFeedback(f.scene, f.parent);
  const budget = createLocalLightBudget();
  const wall = CreateBox("wall", {}, f.scene);
  const count = f.scene.meshes.length;
  const read = vi.spyOn(wall, "getBoundingInfo");
  for (let i = 0; i < 100; i++) {
    feedback.launch(new Vector3(i, 0, 0), Color3.White(), 1);
    feedback.impact(new Vector3(i, 0, -1), 0, Color3.White(), 1);
    budget.update(feedback.getLocalLightSources(), { focus: Vector3.Zero() });
    feedback.tick(0.2);
  }
  expect(read).not.toHaveBeenCalled();
  expect(f.scene.lights).toHaveLength(0);
  expect(f.scene.meshes.length).toBe(count + 1);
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
  const stunner = crewItem("stun-gun");
  f.player.shot(stunner, origin, [
    { end: new Vector3(0, 1.3, -3), struck: false },
  ]);
  expect(f.scene.getMeshByName("crew impact marks")).toBeNull();
  expect(f.player.getLocalLightSources()).toHaveLength(1);
  const hits = Array.from({ length: 32 }, (_, i) => ({
    end: new Vector3(i, 1.3, -4),
    struck: true,
    deckY: 0.5,
  }));
  f.player.shot(stunner, origin, hits);
  const sources = f.player.getLocalLightSources();
  expect(sources).toHaveLength(2);
  const flashes = f.scene.meshes.filter(
    (m) =>
      m.name.startsWith("crew-glint:") &&
      m.name.includes(String(f.parent.uniqueId)),
  );
  expect(flashes).toHaveLength(2);
  expect(f.scene.lights).toHaveLength(0);
  expect(sources[1].position.x).toBe(38);
  budget.setLimit(0);
  budget.update(sources, { focus });
  expect(flashes.every((m) => !m.isEnabled())).toBe(true);
  budget.setLimit(4);
  expect(flashes.every((m) => m.isEnabled() && !m.isPickable)).toBe(true);
  budget.update(f.player.getLocalLightSources(false), { focus });
  expect(flashes.every((m) => !m.isEnabled())).toBe(true);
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
  expect(flashes.every((m) => !m.isEnabled())).toBe(true);
  f.tick(20);
  expect(marks[0].isEnabled()).toBe(false);
  expect(f.player.count).toBe(0);
  budget.dispose();
  f.parent.dispose();
  expect(f.scene.lights).toHaveLength(0);
  expect(f.scene.meshes).toHaveLength(0);
});

test.each([
  ["rail-rifle", "plasma.sniper-rifle"],
  ["rifle", "ballistic.assault-rifle"],
  ["shotgun", "ballistic.shotgun"],
] as const)(
  "a travelling %s round shows its contact on arrival, without loading a model",
  (id, profile) => {
    const f = setup();
    vi.mocked(f.scene.getEngine().getDeltaTime).mockReturnValue(20);
    const heard: string[] = [];
    const weapons = new Set<string | undefined>();
    f.player.feel.onEvent((e) => {
      heard.push(`${e.kind}:${e.profile}`);
      weapons.add(e.weaponId);
    });
    f.player.shot(
      crewItem(id),
      origin,
      [{ end: new Vector3(0, 1.3, -4), struck: true }],
      { definitionId: id },
    );
    expect(heard).toContain(`shot:${profile}`);
    f.tick(1);
    expect(heard).not.toContain(`impact:${profile}`);
    expect(f.player.feel.stats().rounds).toBe(1);
    f.tick(10);
    expect(heard).toContain(`impact:${profile}`);
    expect([...weapons]).toEqual([id]);
    expect(f.player.feel.stats().rounds).toBe(0);
    expect(f.loader).not.toHaveBeenCalled();
    expect(f.scene.lights).toHaveLength(0);
    f.player.dispose();
    expect(f.scene.meshes).toHaveLength(0);
  },
);

test("an arc keeps its fixed endpoints and releases its launch colour on reuse", async () => {
  const f = setup();
  f.player.shot(crewItem("stun-gun"), origin, [
    { end: new Vector3(0, 1.3, -6), struck: false },
  ]);
  await vi.waitFor(() => expect(f.player.count).toBe(2));
  const beam = f.scene.getTransformNodeByName("crew-fx:stun-arc")!;
  const flash = f.scene.getTransformNodeByName("crew-fx:muzzle-flash")!;
  const material = flash
    .getChildMeshes()
    .find((mesh) => mesh.material?.name.includes("fx:glow@"))!
    .material as PBRMaterial;
  expect(material.emissiveColor.b).toBeGreaterThan(material.emissiveColor.r);
  f.tick(1);
  const contact = Vector3.TransformCoordinates(
    origin.direction,
    beam.computeWorldMatrix(true),
  );
  expect(contact.z).toBeCloseTo(-6);
  f.tick(20);
  await f.player.spawn("muzzle-flash", { at: Vector3.Zero() });
  expect(material.emissiveColor.r).toBeGreaterThan(material.emissiveColor.b);
  expect(f.scene.getTransformNodeByName("crew-fx:muzzle-flash")).toBe(flash);
  f.player.dispose();
});

test("a stun is violet on the gun, on the baton and round the body it holds", async () => {
  const f = setup();
  const shock = Color3.FromHexString(STUN_COLOR).toLinearSpace();
  const colours = () =>
    f.player
      .meshes()
      .map((mesh) => mesh.material as PBRMaterial | null)
      .filter((material) => material?.name.includes("fx:glow@stun-arc"))
      .map((material) => material!.emissiveColor);
  for (const play of [
    () =>
      f.player.shot(crewItem("stun-gun"), origin, [
        { end: new Vector3(0, 1.3, -6), struck: false },
      ]),
    () =>
      f.player.melee(crewItem("baton"), Vector3.Zero(), new Vector3(0, 0, -1)),
    () => f.player.stun(Vector3.Zero()),
  ]) {
    play();
    await vi.waitFor(() => expect(colours().length).toBeGreaterThan(0));
    for (const colour of colours())
      expect(colour.equalsWithEpsilon(shock)).toBe(true);
    f.tick();
  }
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
  f.player.shot(crewItem("stun-gun"), { ...origin, follow }, [
    { end, struck: false },
  ]);
  await vi.waitFor(() => expect(f.player.count).toBe(2));
  const beam = f.scene.getTransformNodeByName("crew-fx:stun-arc")!;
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

test("a loaded travelling effect detaches on its first visible frame", async () => {
  const f = setup();
  vi.mocked(f.scene.getEngine().getDeltaTime).mockReturnValue(10);
  const position = origin.position.clone();
  await f.player.spawn("tracer", {
    at: position,
    direction: origin.direction,
    travelTo: new Vector3(1, 1.3, -20),
    attachment: { follow: () => ({ ...origin, position }) },
  });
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
