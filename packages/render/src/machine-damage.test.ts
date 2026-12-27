import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { createWebGPUShaderHarness } from "./webgpu-shader-harness";
import { moldedLightRig } from "./molded-plastic";
import {
  buildMeshPipelineOptions,
  createWebGPUPipelinePrewarm,
  prepareDrawsAhead,
  resolveScenePassTarget,
} from "./webgpu-pipeline-prewarm";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { cabinLighting } from "./cabin-lighting";
import { Scene } from "@babylonjs/core/scene";
import { craneAtRest, craneRest } from "@sidereal/sim/crane";
import { attachStationCranes } from "./cranes";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { BUILD_MACHINES } from "@sidereal/sim/factory-build";
import { hostedStation } from "@sidereal/sim/station-structure";
import { batchMachines } from "./conveyor/machine-batches";
import { createMachine } from "./conveyor/machines";
import { machineryMotion, playback } from "./orbital-motion";
import { shipSystems } from "./prefab-ship/orbital-systems";
import {
  damageShaderSamples,
  machineCover,
  shipCovers,
} from "./machine-damage";
import { stationFurnishFixtures } from "./station-furnish/furnish";
import { stationFurnishTestKit } from "./station-furnish/furnish-test-kit";
import { createStationGuns } from "./station-docking/guns";
import { stationDamage } from "./station/damaged-equipment";

let engine: NullEngine, scene: Scene, root: TransformNode;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  root = new TransformNode("room", scene);
});
afterEach(() => engine.dispose());
const cover = () => scene.getMeshByName("torn machine cover");

test("only the failed drive in a shared batch tears, goes dark even when paused and repairs in place", () => {
  const boxes = [-3, 3].map((x) => {
    const box = CreateBox("drive", {}, scene);
    box.position.x = x;
    return box;
  });
  const drive = Mesh.MergeMeshes(boxes, true)!;
  drive.parent = root;
  const indexCount = drive.getTotalIndices() / 2;
  drive.metadata = {
    authoredStudy: {
      placementRanges: ["a", "b"].map((id, i) => ({
        object: "propulsion:" + id,
        piece: "drive.ion-drive.sm",
        indexStart: i * indexCount,
        indexCount,
      })),
    },
  };
  const original = [...drive.getVerticesData("position")!],
    indices = [...drive.getIndices()!];
  const lamp = CreateBox("nozzle", {}, scene);
  lamp.parent = root;
  lamp.metadata = { driveSource: "mount-b" };
  const light = new PBRMaterial("emit_a", scene);
  lamp.material = light;
  const controls = playback();
  controls.paused = true;
  let created = 0;
  const systems = shipSystems(root, controls, 0, () => created++);
  const motion = machineryMotion([lamp], controls)!;
  const hp = (hp: number) => {
    systems(
      {
        shipId: "one",
        revision: 1n,
        damage: [{ id: "b", objectId: "mount:b", hp, maxHp: 10, revision: 1n }],
      },
      0,
      true,
    );
    motion(0);
  };
  hp(10);
  const lit = light.emissiveIntensity;
  expect(lit).toBeGreaterThan(0);
  expect(cover()).toBeNull();
  expect(scene.getMaterialByName("scorched steel")).toBeNull();
  hp(6);
  expect(cover()).toBeNull();
  scene.onAfterRenderObservable.notifyObservers(scene);
  const dent = cover()!;
  expect(dent.getBoundingInfo().boundingBox.minimum.x).toBeGreaterThan(2);
  hp(4);
  expect(created).toBe(1);
  expect(cover()).toBe(dent);
  // Until the public loss arrives the damaged engine keeps its casing.
  hp(0);
  motion(0);
  expect(light.emissiveIntensity).toBe(0);
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(cover()!.getTotalVertices()).toBeGreaterThan(dent.getTotalVertices());
  expect(dent.isDisposed()).toBe(true);
  // The wound layer now owns both empty sockets. No torn casing may
  // stand where the engine was.
  expect(systems.outside(["b", "missing"])).toEqual(["b", "missing"]);
  expect(cover()).toBeNull();
  systems.outside([]);
  hp(10);
  motion(0);
  expect(cover()).toBeNull();
  expect(light.emissiveIntensity).toBe(lit);
  expect(created).toBe(2);
  expect([...drive.getVerticesData("position")!]).toEqual(original);
  expect([...drive.getIndices()!]).toEqual(indices);
});

test("a batched smelter keeps working with a dent, shuts down broken and returns to the exact off pose", async () => {
  const url = (path: string) =>
    "data:model/gltf-binary;base64," +
    readFileSync(
      new URL("../../../assets/art-library/" + path, import.meta.url),
    ).toString("base64");
  const machine = await createMachine(
    scene,
    url,
    "federation",
    { id: "smelter", ...BUILD_MACHINES.smelter, x: 4, y: 3, turns: 1 },
    root,
  );
  const batch = batchMachines(scene, root, [machine]);
  function pose() {
    batch.update();
    return machine.meshes.map((mesh) => [
      mesh.material?.name,
      ...mesh.computeWorldMatrix(true).asArray(),
    ]);
  }
  machine.update(0, "off", 0, 5, 0);
  const off = pose();
  expect(cover()).toBeNull();
  machine.update(2, "working", 0.36, 5, 0.4);
  const dent = cover()!;
  expect(dent.layerMask).not.toBe(0);
  expect(pose()).not.toEqual(off);
  machine.update(3, "damaged", 0.36, 5, 1);
  expect(dent.isDisposed()).toBe(true);
  expect(cover()).toBeTruthy();
  expect(pose()).toEqual(off);
  machine.update(5, "off", 0, 5, 0);
  expect(cover()).toBeNull();
  expect(pose()).toEqual(off);
  batch.dispose();
  machine.dispose();
});

test("station faults follow the actual fixture and clear when the staff projection leaves", () => {
  const station = hostedStation({
    stationId: "keystone",
    planId: KEYSTONE_PLAN.id,
    planRevision: KEYSTONE_PLAN.revision,
  })!;
  const id = station.plan.fixtures.find(
    (f) => f.kind === "equipment:reactor",
  )!.id;
  const update = stationDamage(
    {
      station,
      rooms: {
        node: () => root,
        visible: new Set(),
        onVisible: () => () => {},
        onCut: () => () => {},
      },
    },
    stationFurnishFixtures(stationFurnishTestKit()),
  );
  expect(update([])).toBe(false);
  expect(update([id])).toBe(true);
  const torn = cover()!;
  expect(torn.parent).toBe(root);
  expect(update([id])).toBe(false);
  expect(update()).toBe(true);
  expect(torn.isDisposed()).toBe(true);
});

test("station guns share their model but a fault only tears one gun", async () => {
  const guns = createStationGuns(
    scene,
    root,
    KEYSTONE_PLAN,
    undefined,
    async () => new Map([["yaw", CreateBox("gun", {}, scene)]]),
  );
  await guns.loaded;
  guns.update(0, true, false);
  expect(cover()).toBeNull();
  guns.update(1, true, true, "all", ["gun-4-laser"]);
  expect(cover()?.parent?.name).toBe("station-gun:gun-4-laser:yaw");
  expect(
    scene.meshes.filter((m) => m.name === "torn machine cover"),
  ).toHaveLength(1);
  const yaw = scene.getTransformNodeByName("station-gun:gun-4-laser:yaw")!;
  guns.update(2, true, true, "all", ["gun-4-laser"], ["gun-4-laser"]);
  expect(cover()).toBeNull();
  expect(yaw.isEnabled()).toBe(false);
  guns.update(3, true, true);
  expect(yaw.isEnabled()).toBe(true);
  expect(cover()).toBeNull();
  guns.dispose();
});

test("a crane power cut leaves the trolley alone, a torn motor follows the trolley and comes off on repair", () => {
  const crane = KEYSTONE_PLAN.cranes!.find((c) => c.kind === "bridge")!;
  const cranes = attachStationCranes(
    scene,
    {
      station: { plan: KEYSTONE_PLAN },
      rooms: { node: () => root, visible: new Set([crane.room]) },
      materials: { solid: new PBRMaterial("station", scene) },
    },
    undefined,
    undefined,
    stationFurnishTestKit(),
  );
  const pose = craneAtRest(crane, craneRest(crane));
  const show = (damage?: number) =>
    cranes.update([{ craneId: crane.id, phase: "off", pose, damage }], [], 0);
  show();
  expect(cover()).toBeNull();
  expect(show(1)).toBe(true);
  const trolley = scene.getMeshByName(
    "station-cranes:" + crane.room + ":trolley",
  ) as Mesh;
  expect(cover()!.computeWorldMatrix(true).getTranslation().asArray()).toEqual(
    trolley.thinInstanceGetWorldMatrices()[0]!.getTranslation().asArray(),
  );
  expect(show()).toBe(true);
  expect(cover()).toBeNull();
  cranes.dispose();
});

test("preparation triangles stay hidden and warm the station ceiling separately", () => {
  const sun = new DirectionalLight("sun", Vector3.Down(), scene);
  cabinLighting(scene, [sun]);
  const samples = damageShaderSamples(scene);
  expect(samples.map((m) => m.lightSources.map((l) => l.name))).toEqual([
    ["sun"],
    ["sun"],
    ["cabin-ceiling"],
  ]);
  expect(
    samples.every((m) => !m.isVisible && !m.isEnabled() && !m.isPickable),
  ).toBe(true);
  expect(cover()).toBeNull();
});

test("one cover per frame, with stable mount-specific tears, cancelled by repairs", () => {
  const samples = damageShaderSamples(scene);
  expect(samples.every((mesh) => !mesh.isEnabled())).toBe(true);
  const ids = ["main-a", "main-b", "coolant", "battery", "reactor"];
  const models = ids.map((id) => {
    const mesh = CreateBox(id, {}, scene);
    mesh.parent = root;
    mesh.metadata = {
      authoredStudy: {
        placementRanges: [
          { piece: "drive.ion-drive.md", object: "propulsion:" + id },
        ],
      },
    };
    return mesh;
  });
  const damage = shipCovers(models),
    burst = new Map(ids.map((id) => ["mount:" + id, 1]));
  const step = () => scene.onAfterRenderObservable.notifyObservers(scene);
  const covers = () =>
    scene.meshes.filter((m) => m.name === "torn machine cover");
  damage.update(burst);
  expect(covers()).toHaveLength(0);
  for (let i = 1; i <= 2; i++) {
    const before = covers().length;
    for (let frame = 0; frame < 5 && covers().length === before; frame++)
      step();
    expect(covers()).toHaveLength(i);
  }
  expect(cover()!.material).toBe(samples[0]!.material);
  const points = [...cover()!.getVerticesData("position")!];
  expect([...covers()[1]!.getVerticesData("position")!]).not.toEqual(points);
  damage.update(new Map());
  for (let i = 0; i < 6; i++) step();
  expect(covers()).toHaveLength(0);
  damage.update(burst);
  step();
  expect([...cover()!.getVerticesData("position")!]).toEqual(points);
});

test("WebGPU reuses the shader and cached pipeline of the hidden ship sample on first damage", async () => {
  const gpu = await createWebGPUShaderHarness();
  try {
    const view = new Scene(gpu.engine);
    view.useRightHandedSystem = true;
    // The harness has no network to fetch Babylon's default BRDF lookup texture.
    view.environmentBRDFTexture = new BaseTexture(view);
    vi.spyOn(view.environmentBRDFTexture, "isReady").mockReturnValue(true);
    new ArcRotateCamera("cam", 0.4, 1, 20, Vector3.Zero(), view);
    const queue = createWebGPUPipelinePrewarm(view);
    queue.markFirstFrameReady();
    const rig = moldedLightRig(view);
    const samples = damageShaderSamples(view);
    rig.include([samples[0]!]);
    const sample = samples[0]!;
    const frames = setInterval(
      () => view.onAfterRenderObservable.notifyObservers(view),
      2,
    );
    try {
      await prepareDrawsAhead(
        view,
        [sample],
        () => !view.isDisposed,
        "ship-bank",
      );
    } finally {
      clearInterval(frames);
    }
    expect(queue.snapshot().queued).toBe(1);
    queue.step({ maxCpuMsPerFrame: 50 });
    await vi.waitFor(() => expect(queue.snapshot().inFlight).toBe(0));
    expect(queue.snapshot()).toMatchObject({
      meshesWarmed: 1,
      pipelinesCreated: 1,
      pipelinesFailed: 0,
    });
    const body = CreateBox("drive", {}, view);
    const actual = machineCover(
      new TransformNode("flight", view),
      [body],
      true,
      "mount:a",
    )!;
    rig.include([actual]);
    expect(actual.isReady(true)).toBe(true);
    expect(actual.subMeshes[0]!.effect).toBe(sample.subMeshes[0]!.effect);
    const pipeline = buildMeshPipelineOptions(
      view,
      actual,
      resolveScenePassTarget(view),
    );
    expect(pipeline.status).toBe("ready");
    if (pipeline.status === "ready")
      expect(
        gpu.engine.createRenderPipelineAsync(pipeline.entries),
      ).toHaveLength(0);
    expect(gpu.failures).toEqual([]);
    queue.dispose();
  } finally {
    gpu.dispose();
  }
}, 15000);
