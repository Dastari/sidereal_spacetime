import { expect, test, vi } from "vitest";
import { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { ColorCurves } from "@babylonjs/core/Materials/colorCurves";
import { Material } from "@babylonjs/core/Materials/material";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import type { Effect } from "@babylonjs/core/Materials/effect";
import {
  WEBGPU_FROZEN_PBR_BABYLON_VERSION,
  createStaticMaterialFreeze,
  frozenBindsEnabled,
  invalidateStaticMaterials,
  isBabylon940WebGpuFastPathSupported,
  verifyBabylon940FrozenBindContract,
} from "./static-material-freeze";
import { createDrawMeshCandidates } from "./draw-mesh-candidates";
import { materialScanWork } from "./interface-work";
import { bindCabinBounce } from "./prefab-ship/orbital-bounce";

test("freezing a group visits each draw pass once and leaves unrelated contexts ready", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    owner = createStaticMaterialFreeze(scene);
  const boxes = Array.from({ length: 4 }, (_, i) => {
    const box = CreateBox(String(i), {}, scene),
      material = new StandardMaterial(String(i), scene),
      sub = box.subMeshes[0];
    box.metadata = { role: "hull" };
    box.material = material;
    const defines = new MaterialDefines();
    defines.markAsProcessed();
    sub.setEffect(
      { isReady: () => true } as Effect,
      defines,
      material._materialContext,
    );
    sub._drawWrapper._wasPreviouslyReady = true;
    return { sub, material };
  });
  const { sub, material } = boxes[0]!;
  const other = sub._getDrawWrapper(2, true)!;
  other.materialContext = {} as NonNullable<typeof other.materialContext>;
  other._wasPreviouslyReady = true;
  const read = vi.spyOn(sub, "getMaterial");
  scene.onBeforeRenderObservable.notifyObservers(scene);
  read.mockClear();
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(read).toHaveBeenCalledTimes(2);
  expect(material.isFrozen).toBe(true);
  expect(sub._drawWrapper._wasPreviouslyReady).toBe(false);
  expect(other._wasPreviouslyReady).toBe(true);
  sub._drawWrapper._wasPreviouslyReady = true;
  read.mockClear();
  invalidateStaticMaterials(scene);
  expect(read).toHaveBeenCalledTimes(2);
  expect(material.isFrozen).toBe(false);
  expect(sub._drawWrapper._wasPreviouslyReady).toBe(false);
  expect(other._wasPreviouslyReady).toBe(true);
  owner.dispose();
  for (const { sub } of boxes) sub.setEffect(null);
  scene.dispose();
  engine.dispose();
});

test("hidden static banks avoid material preparation, with a live veto and first-visible binding", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const material = new StandardMaterial("shared", scene);
  const visible = CreateBox("visible", {}, scene),
    hidden = CreateBox("hidden-bank", {}, scene);
  for (const mesh of [visible, hidden]) {
    mesh.metadata = { role: "floor" };
    mesh.material = material;
    const defines = new MaterialDefines();
    defines.markAsProcessed();
    mesh.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
  }
  hidden.setEnabled(false);
  const hiddenMaterial = vi.spyOn(hidden.subMeshes[0], "getMaterial");
  const owner = createStaticMaterialFreeze(scene);
  const before = () => scene.onBeforeRenderObservable.notifyObservers(scene);
  const tick = () => {
    before();
    scene.onAfterRenderObservable.notifyObservers(scene);
  };
  before();
  expect(hiddenMaterial).not.toHaveBeenCalled();
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(material.isFrozen).toBe(true);
  // An exceptional hidden use remains a veto because it can mutate shared uniforms.
  hidden.metadata.mutableMaterial = true;
  before();
  expect(hiddenMaterial).toHaveBeenCalled();
  expect(material.isFrozen).toBe(false);
  delete hidden.metadata.mutableMaterial;
  hiddenMaterial.mockClear();
  tick();
  expect(material.isFrozen).toBe(true);
  hidden.setEnabled(true);
  hidden.metadata.mutableMaterial = true;
  before();
  expect(material.isFrozen).toBe(false);
  expect(hiddenMaterial).toHaveBeenCalled();
  owner.dispose();
  for (const mesh of [visible, hidden]) mesh.subMeshes[0].setEffect(null);
  scene.dispose();
  engine.dispose();
});

test("static sharing freezes only compiled uses and invalidates shader/scene changes before binding", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    material = new StandardMaterial("authored", scene);
  const mesh = CreateBox("hull", {}, scene);
  mesh.metadata = { role: "hull", partId: "hull" };
  mesh.material = material;
  const sub = mesh.subMeshes[0],
    defines = new MaterialDefines();
  defines.markAsProcessed();
  let ready = false;
  sub.setEffect({ isReady: () => ready } as Effect, defines);
  const freeze = vi.spyOn(material, "freeze"),
    owner = createStaticMaterialFreeze(scene);
  const before = () => {
    owner.prepare();
    scene.onBeforeRenderObservable.notifyObservers(scene);
  };
  const after = () => scene.onAfterRenderObservable.notifyObservers(scene);
  before();
  after();
  expect(material.isFrozen).toBe(false);
  mesh.isVisible = false;
  before();
  after();
  expect(material.isFrozen).toBe(false);
  mesh.isVisible = true;
  ready = true;
  before();
  after();
  expect(material.isFrozen).toBe(true);
  before();
  after();
  expect(freeze).toHaveBeenCalledTimes(1);
  defines.markAsLightDirty();
  before();
  expect(material.isFrozen).toBe(false);
  defines.markAsProcessed();
  after();
  expect(material.isFrozen).toBe(false);
  before();
  after();
  expect(material.isFrozen).toBe(true);
  scene.environmentIntensity = 0.3;
  before();
  expect(material.isFrozen).toBe(false);
  after();
  invalidateStaticMaterials(scene);
  expect(material.isFrozen).toBe(false);
  before();
  after();
  expect(material.isFrozen).toBe(true);
  owner.dispose();
  expect(material.isFrozen).toBe(false);
  sub.setEffect(null);
  scene.dispose();
  engine.dispose();
});

test("any animated, mutable or unclassified shared use keeps the original material live", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    material = new StandardMaterial("shared", scene);
  const meshes = [
    CreateBox("static", {}, scene),
    CreateBox("other", {}, scene),
  ];
  for (const mesh of meshes) {
    mesh.material = material;
    mesh.metadata = { role: "equipment", partId: mesh.name };
    const defines = new MaterialDefines();
    defines.markAsProcessed();
    mesh.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
  }
  const owner = createStaticMaterialFreeze(scene);
  const tick = () => {
    owner.prepare();
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
  };
  meshes[1].subMeshes[0].setEffect(null); // An uncompiled copy must not prevent static sharing.
  tick();
  expect(material.isFrozen).toBe(true);
  meshes[1].metadata.role = "proxy";
  meshes[1].metadata.staticMaterial = true;
  tick();
  expect(material.isFrozen).toBe(true);
  delete meshes[1].metadata.staticMaterial;
  tick();
  expect(material.isFrozen).toBe(false);
  meshes[1].metadata.role = "equipment";
  meshes[1].metadata.mutableMaterial = true;
  tick();
  expect(material.isFrozen).toBe(false);
  delete meshes[1].metadata.mutableMaterial;
  meshes[1].metadata.role = "crew";
  tick();
  expect(material.isFrozen).toBe(false);
  meshes[1].metadata.role = "equipment";
  material.metadata = { mutableMaterial: true };
  tick();
  expect(material.isFrozen).toBe(false);
  expect(meshes.every((mesh) => mesh.material === material)).toBe(true);
  owner.dispose();
  for (const mesh of meshes) mesh.subMeshes[0].setEffect(null);
  scene.dispose();
  engine.dispose();
});

test("instances use the source shader readiness even when the prototype is outside the scene mesh list", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    material = new StandardMaterial("instanced", scene);
  const source = CreateBox("prototype", {}, scene);
  source.material = material;
  source.metadata = { role: "hull" };
  scene.removeMesh(source);
  const instance = source.createInstance("placed");
  instance.metadata = { role: "hull", partId: "placed" };
  const defines = new MaterialDefines();
  defines.markAsProcessed();
  source.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
  const owner = createStaticMaterialFreeze(scene);
  owner.prepare();
  scene.onBeforeRenderObservable.notifyObservers(scene);
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(instance.subMeshes[0].effect).toBeFalsy();
  expect(material.isFrozen).toBe(true);
  scene.lightsEnabled = false;
  // The engine does not visit a detached source's shader during this setter.
  expect(defines.isDirty).toBe(false);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(material.isFrozen).toBe(false);
  expect(defines.isDirty).toBe(true);
  expect(source.subMeshes[0]._drawWrapper._forceRebindOnNextCall).toBe(true);
  expect(instance.material).toBe(source.material);
  expect(instance.metadata.partId).toBe("placed");
  owner.dispose();
  source.subMeshes[0].setEffect(null);
  source.dispose();
  scene.dispose();
  engine.dispose();
});

test("shared compiled static material stays frozen across different receiver light bindings while rebinding lights on WebGL2", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const material = new StandardMaterial("pooled", scene);
  material.maxSimultaneousLights = 1;
  const a = CreateBox("room-a", {}, scene),
    b = CreateBox("room-b", {}, scene);
  for (const mesh of [a, b]) {
    mesh.material = material;
    mesh.metadata = { role: "hull" };
    const defines = new MaterialDefines();
    defines.markAsProcessed();
    mesh.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
  }
  const ownA = new PointLight("light-a", Vector3.Zero(), scene);
  const ownB = new PointLight("light-b", Vector3.Zero(), scene);
  ownA.includedOnlyMeshes = [a];
  ownB.includedOnlyMeshes = [b];
  const owner = createStaticMaterialFreeze(scene);
  const tick = () => {
    // NullEngine has no real shader compilation; model its completed frame.
    for (const mesh of [a, b]) {
      const defines = mesh.subMeshes[0]._drawWrapper.defines;
      if (defines && typeof defines !== "string") defines.markAsProcessed();
    }
    owner.prepare();
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
  };
  tick();
  expect(material.isFrozen).toBe(true);
  // Consecutive draws with different light lists reset the cached material on
  // WebGL2 so BindLights runs without unfreezing the shared material.
  const reset = vi.spyOn(scene, "resetCachedMaterial");
  vi.spyOn(scene, "getCachedMaterial").mockReturnValue(material);
  a.onBeforeBindObservable.notifyObservers(a);
  expect(reset).toHaveBeenCalledTimes(1);
  reset.mockClear();
  a.onBeforeBindObservable.notifyObservers(a);
  expect(reset).not.toHaveBeenCalled();
  b.onBeforeBindObservable.notifyObservers(b);
  expect(reset).toHaveBeenCalledTimes(1);
  // Sharing without a per-draw guard returns once all receivers match lights.
  ownA.includedOnlyMeshes = [a, b];
  ownB.setEnabled(false);
  a._resyncLightSources();
  b._resyncLightSources();
  tick();
  expect(material.isFrozen).toBe(true);
  expect(a.onBeforeBindObservable.hasObservers()).toBe(false);
  expect(b.onBeforeBindObservable.hasObservers()).toBe(false);
  ownB.setEnabled(true);
  ownB.includedOnlyMeshes = [b];
  ownA.includedOnlyMeshes = [a];
  a._resyncLightSources();
  b._resyncLightSources();
  tick();
  expect(material.isFrozen).toBe(true);
  expect(a.onBeforeBindObservable.hasObservers()).toBe(true);
  expect(b.onBeforeBindObservable.hasObservers()).toBe(true);
  // A light change in a single shared use still releases the previous UBO on WebGL2.
  b.isVisible = false;
  tick();
  expect(material.isFrozen).toBe(true);
  expect(a.onBeforeBindObservable.hasObservers()).toBe(false);
  a.lightSources.splice(0, a.lightSources.length, ownB);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(material.isFrozen).toBe(false);
  owner.dispose();
  for (const mesh of [a, b]) mesh.subMeshes[0].setEffect(null);
  scene.dispose();
  engine.dispose();
});

test("on WebGPU (needToAlwaysBindUniformBuffers), shared static materials stay frozen across light lists with no bind observer", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  engine._features.needToAlwaysBindUniformBuffers = true;
  const material = new StandardMaterial("gpu-pooled", scene);
  material.maxSimultaneousLights = 1;
  const a = CreateBox("gpu-a", {}, scene),
    b = CreateBox("gpu-b", {}, scene);
  for (const mesh of [a, b]) {
    mesh.material = material;
    mesh.metadata = { role: "hull" };
    const defines = new MaterialDefines();
    defines.markAsProcessed();
    mesh.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
  }
  const ownA = new PointLight("gpu-light-a", Vector3.Zero(), scene);
  const ownB = new PointLight("gpu-light-b", Vector3.Zero(), scene);
  ownA.includedOnlyMeshes = [a];
  ownB.includedOnlyMeshes = [b];
  const owner = createStaticMaterialFreeze(scene);
  for (const mesh of [a, b]) {
    const defines = mesh.subMeshes[0]._drawWrapper.defines;
    if (defines && typeof defines !== "string") defines.markAsProcessed();
  }
  scene.onBeforeRenderObservable.notifyObservers(scene);
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(material.isFrozen).toBe(true);
  expect(a.onBeforeBindObservable.hasObservers()).toBe(false);
  expect(b.onBeforeBindObservable.hasObservers()).toBe(false);
  owner.dispose();
  for (const mesh of [a, b]) mesh.subMeshes[0].setEffect(null);
  scene.dispose();
  engine.dispose();
});

test("shared materialUseScan avoids duplicate mesh walks and falls back when disabled", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const material = new StandardMaterial("shared-scan", scene);
  const visible = CreateBox("visible-scan", {}, scene),
    hidden = CreateBox("hidden-scan", {}, scene);
  for (const mesh of [visible, hidden]) {
    mesh.metadata = { role: "hull" };
    mesh.material = material;
    const defines = new MaterialDefines();
    defines.markAsProcessed();
    mesh.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
  }
  hidden.setEnabled(false);
  let scanEnabled = true;
  const hiddenMaterial = vi.spyOn(hidden.subMeshes[0], "getMaterial");
  const candidates = createDrawMeshCandidates(scene, () => scanEnabled);
  const owner = createStaticMaterialFreeze(
    scene,
    () => scanEnabled,
    () => candidates.materialUses(),
    (hidden) => candidates.materialUseScan(hidden),
  );
  const tick = () => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
  };
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(hiddenMaterial).not.toHaveBeenCalled();
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(material.isFrozen).toBe(true);
  // A mutable hidden use still vetoes freeze via materialUseScan, within eight frames.
  hidden.metadata.mutableMaterial = true;
  for (let i = 0; i < 8; i++) tick();
  expect(material.isFrozen).toBe(false);
  expect(hiddenMaterial).toHaveBeenCalled();
  delete hidden.metadata.mutableMaterial;
  for (let i = 0; i < 8; i++) tick();
  expect(material.isFrozen).toBe(true);
  // A use that comes into view is asked at once.
  hidden.metadata.mutableMaterial = true;
  hidden.setEnabled(true);
  tick();
  expect(material.isFrozen).toBe(false);
  delete hidden.metadata.mutableMaterial;
  hidden.setEnabled(false);
  for (let i = 0; i < 8; i++) tick();
  expect(material.isFrozen).toBe(true);
  // Disabling candidates falls back cleanly to scene.meshes.
  scanEnabled = false;
  hiddenMaterial.mockClear();
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(hiddenMaterial).toHaveBeenCalled();
  candidates.dispose();
  owner.dispose();
  for (const mesh of [visible, hidden]) mesh.subMeshes[0].setEffect(null);
  scene.dispose();
  engine.dispose();
});

test("the paint of an original drawn in a batch is left alone until the original itself is drawn", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const near = new PointLight("near", Vector3.Zero(), scene);
  const own = new StandardMaterial("own", scene),
    shared = new StandardMaterial("shared", scene);
  const [original, twin, drawn] = ["original", "twin", "drawn"].map((name) => {
    const mesh = CreateBox(name, {}, scene);
    mesh.metadata = { role: "equipment" };
    mesh.material = name === "original" ? own : shared;
    const defines = new MaterialDefines();
    defines.markAsProcessed();
    mesh.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
    return mesh;
  });
  // Babylon asks for the lights anew when a layer changes; answer as after one normal picture.
  const layer = (mask: number) => {
    original.layerMask = twin.layerMask = mask;
    for (const mesh of [original, twin, drawn]) {
      mesh.lightSources.splice(0, 9, ...(mesh === twin ? [near] : []));
      (mesh.subMeshes[0].materialDefines as MaterialDefines).markAsProcessed();
    }
  };
  const mask = original.layerMask;
  layer(0);
  const candidates = createDrawMeshCandidates(scene);
  const owner = createStaticMaterialFreeze(
    scene,
    () => true,
    () => candidates.materialUses(),
    (hidden) => candidates.materialUseScan(hidden),
  );
  const tick = () => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
  };
  // Other lights at an original that is not drawn do not keep the shared paint busy.
  tick();
  expect([own.isFrozen, shared.isFrozen]).toEqual([false, true]);
  // The batch gives way to its originals: both stay frozen, with the multi-light
  // bind guard active on the shared material until the twin hides again.
  layer(mask);
  tick();
  expect([own.isFrozen, shared.isFrozen]).toEqual([true, true]);
  expect(twin.onBeforeBindObservable.hasObservers()).toBe(true);
  layer(0);
  tick();
  expect([own.isFrozen, shared.isFrozen]).toEqual([false, true]);
  expect(twin.onBeforeBindObservable.hasObservers()).toBe(false);
  // One that something changes while it is not drawn still keeps the paint live.
  twin.metadata.mutableMaterial = true;
  for (let i = 0; i < 8; i++) tick();
  expect(shared.isFrozen).toBe(false);
  owner.dispose();
  candidates.dispose();
  for (const mesh of [original, twin, drawn]) mesh.subMeshes[0].setEffect(null);
  scene.dispose();
  engine.dispose();
});

test("a door outside the picture keeps no paint awake and is right in its first picture", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera("camera", new Vector3(0, 0, -10), scene),
    paint = new StandardMaterial("station paint", scene);
  camera.setTarget(Vector3.Zero());
  const wall = CreateBox("wall", {}, scene),
    door = CreateBox("door", {}, scene);
  for (const mesh of [wall, door]) {
    mesh.material = paint;
    mesh.metadata = { role: "wall" };
  }
  const owner = createStaticMaterialFreeze(scene);
  scene.render();
  await scene.whenReadyAsync();
  for (let i = 0; i < 9; i++) scene.render();
  expect(paint.isFrozen).toBe(true);
  door.position.x = 500;
  // Lights, fog or a cut change the shader state of every use.
  paint.markAsDirty(Material.LightDirtyFlag);
  const state = () => door.subMeshes[0].materialDefines!.isDirty;
  scene.render();
  expect(paint.isFrozen).toBe(false);
  for (let i = 0; i < 2; i++) scene.render();
  expect(state()).toBe(true);
  expect(paint.isFrozen).toBe(true);
  // Asleep, the paint still prepares and binds the door when it comes in.
  const values = vi.spyOn(paint, "bindForSubMesh");
  door.position.x = 1;
  const forced: boolean[] = [];
  door.onBeforeBindObservable.add(() =>
    forced.push(door.subMeshes[0]._drawWrapper._forceRebindOnNextCall),
  );
  scene.render();
  expect(values.mock.calls.some(([, mesh]) => mesh === door)).toBe(true);
  expect(forced).toEqual([true]);
  expect(state()).toBe(false);
  expect(paint.isFrozen).toBe(true);
  owner.dispose();
  scene.dispose();
  engine.dispose();
});

test("a paint that says it never changes rests on signs and lamps too", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    paint = new StandardMaterial("floor paint", scene);
  new FreeCamera("camera", new Vector3(0, 0, -10), scene).setTarget(
    Vector3.Zero(),
  );
  const seen = CreateBox("seen", {}, scene),
    hidden = CreateBox("hidden", {}, scene);
  for (const mesh of [seen, hidden]) {
    mesh.material = paint;
    mesh.metadata = { role: "effect" };
  }
  hidden.setEnabled(false);
  const candidates = createDrawMeshCandidates(scene);
  const owner = createStaticMaterialFreeze(
    scene,
    undefined,
    () => candidates.materialUses(),
    (all) => candidates.materialUseScan(all),
  );
  scene.render();
  await scene.whenReadyAsync();
  for (let i = 0; i < 9; i++) scene.render();
  expect(paint.isFrozen).toBe(false);
  paint.metadata = { rests: true };
  for (let i = 0; i < 9; i++) scene.render();
  expect(paint.isFrozen).toBe(true);
  owner.dispose();
  candidates.dispose();
  scene.dispose();
  engine.dispose();
});

test("steady frames skip full materialUseScan between periodic hidden audits", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const material = new StandardMaterial("steady", scene);
  const box = CreateBox("steady-box", {}, scene);
  box.metadata = { role: "hull" };
  box.material = material;
  const defines = new MaterialDefines();
  defines.markAsProcessed();
  box.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
  // The crew's live shader has dirty defines every picture. It should not
  // keep the independent hull in a permanent full-scene scan.
  const crew = CreateBox("crew", {}, scene);
  crew.metadata = { role: "crew" };
  crew.material = new StandardMaterial("live", scene);
  crew.subMeshes[0].setEffect(
    { isReady: () => true } as Effect,
    new MaterialDefines(),
  );
  const counts = { steady: 0, rescans: 0, hiddenAudits: 0, reasons: {} };
  materialScanWork.set(scene, counts);
  const candidates = createDrawMeshCandidates(scene);
  const scanSpy = vi.spyOn(candidates, "materialUseScan");
  const owner = createStaticMaterialFreeze(
    scene,
    () => true,
    () => candidates.materialUses(),
    (hidden) => candidates.materialUseScan(hidden),
  );
  const tick = () => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
  };
  // Frame 1 compiles/queues freeze, frame 2 settles steady snapshot.
  tick();
  tick();
  expect(material.isFrozen).toBe(true);
  scanSpy.mockClear();
  // Next 6 steady frames (epochs 3..8) skip the full scene scan.
  for (let i = 0; i < 6; i++) tick();
  expect(scanSpy).not.toHaveBeenCalled();
  // Epoch 9 hits the periodic hidden audit (epoch % 8 === 1).
  tick();
  expect(scanSpy).toHaveBeenCalledTimes(1);
  expect(crew.material.isFrozen).toBe(false);
  expect(counts).toEqual({
    steady: 6,
    rescans: 1,
    hiddenAudits: 2,
    reasons: { sceneGraph: 1 },
  });
  // Dirtying defines immediately breaks out of the steady path on the next frame.
  scanSpy.mockClear();
  defines.markAsLightDirty();
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(scanSpy).toHaveBeenCalledTimes(1);
  expect(material.isFrozen).toBe(false);
  // A dormant pass has not yet processed that change. After one live
  // frame its next draw must remain armed across subsequent steady visits.
  scene.onAfterRenderObservable.notifyObservers(scene);
  tick();
  tick();
  const wrapper = box.subMeshes[0]._drawWrapper;
  expect(material.isFrozen).toBe(true);
  expect(wrapper._forceRebindOnNextCall).toBe(true);
  scanSpy.mockClear();
  tick();
  expect(scanSpy).not.toHaveBeenCalled();
  expect(wrapper._forceRebindOnNextCall).toBe(true);
  expect(wrapper._wasPreviouslyReady).toBe(false);
  wrapper._forceRebindOnNextCall = false;
  tick();
  expect(scanSpy).toHaveBeenCalledOnce();
  owner.dispose();
  candidates.dispose();
  crew.subMeshes[0].setEffect(null);
  box.subMeshes[0].setEffect(null);
  scene.dispose();
  engine.dispose();
});

test("two off-camera docking windows share a pending bind across scans and hidden audits", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const source = CreateBox("window source", {}, scene);
  const glass = new StandardMaterial("glass", scene);
  glass.metadata = { rests: true };
  source.material = glass;
  scene.removeMesh(source);
  for (const side of ["left", "right"])
    source.createInstance(side).metadata = { role: "environment" };
  const sub = source.subMeshes[0],
    defines = new MaterialDefines();
  defines.markAsProcessed();
  sub.setEffect({ isReady: () => true } as Effect, defines);
  const candidates = createDrawMeshCandidates(scene);
  const owner = createStaticMaterialFreeze(
    scene,
    () => true,
    () => candidates.materialUses(),
    (all) => candidates.materialUseScan(all),
  );
  const tick = () => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
  };
  tick();
  tick();
  expect(glass.isFrozen).toBe(true);
  defines.markAsLightDirty();
  tick();
  expect(glass.isFrozen).toBe(false);
  tick();
  tick();
  expect(glass.isFrozen).toBe(true);
  const counts = { steady: 0, rescans: 0, hiddenAudits: 0, reasons: {} };
  materialScanWork.set(scene, counts);
  for (let i = 0; i < 16; i++) tick();
  expect(counts).toEqual({
    steady: 14,
    rescans: 0,
    hiddenAudits: 2,
    reasons: {},
  });
  expect(sub._drawWrapper._forceRebindOnNextCall).toBe(true);
  expect(sub._drawWrapper._wasPreviouslyReady).toBe(false);
  // Babylon drew the shared source. A later change must wake it again.
  defines.markAsProcessed();
  sub._drawWrapper._forceRebindOnNextCall = false;
  sub._drawWrapper._wasPreviouslyReady = true;
  tick();
  defines.markAsLightDirty();
  tick();
  expect(counts.reasons).toEqual({ dirtyInstanceShader: 1 });
  expect(glass.isFrozen).toBe(false);
  owner.dispose();
  candidates.dispose();
  sub.setEffect(null);
  source.dispose();
  scene.dispose();
  engine.dispose();
});

test("WebGPU frozen PBR fast-bind guard verifies Babylon 9.40.0 contract, URL switch, and fails closed on mismatch", () => {
  expect(AbstractEngine.Version).toBe(WEBGPU_FROZEN_PBR_BABYLON_VERSION);
  expect(verifyBabylon940FrozenBindContract()).toBe(true);
  expect(verifyBabylon940FrozenBindContract("9.41.0")).toBe(false);
  expect(frozenBindsEnabled("")).toBe(true);
  expect(frozenBindsEnabled("?quality=high")).toBe(true);
  expect(frozenBindsEnabled("?frozenBinds=0")).toBe(false);
  expect(frozenBindsEnabled("?scene=D&frozenBinds=0&backend=webgpu")).toBe(
    false,
  );
  const webGpuEngine = {
    isWebGPU: true,
    _useOwnerKeyedUniformBufferSlots: true,
  };
  expect(isBabylon940WebGpuFastPathSupported(webGpuEngine)).toBe(true);
  expect(
    isBabylon940WebGpuFastPathSupported(
      webGpuEngine,
      "9.40.0",
      "?frozenBinds=0",
    ),
  ).toBe(false);
  expect(isBabylon940WebGpuFastPathSupported(webGpuEngine, "9.41.0")).toBe(
    false,
  );
  expect(
    isBabylon940WebGpuFastPathSupported({
      isWebGPU: false,
      _useOwnerKeyedUniformBufferSlots: true,
    }),
  ).toBe(false);
  expect(
    isBabylon940WebGpuFastPathSupported({
      isWebGPU: true,
      _useOwnerKeyedUniformBufferSlots: false,
    }),
  ).toBe(false);
});

test("WebGPU frozen PBR fast-bind skips leftOver writes, light rebinds, and _buffersEqual on steady draws and falls back on changes", () => {
  const engine = new NullEngine();
  Object.defineProperty(engine, "isWebGPU", {
    value: true,
    configurable: true,
  });
  Object.defineProperty(engine, "supportsUniformBuffers", {
    value: true,
    configurable: true,
  });
  (
    engine as unknown as Record<string, unknown>
  )._useOwnerKeyedUniformBufferSlots = true;
  engine._features.needToAlwaysBindUniformBuffers = true;
  const scene = new Scene(engine);
  const camera = new FreeCamera("cam", new Vector3(0, 5, -10), scene);
  scene.activeCamera = camera;
  engine.currentRenderPassId = camera.renderPassId;
  const light = new PointLight("pt", new Vector3(1, 2, 3), scene);
  const lightBuf = { uniqueId: 777 };
  (
    light as unknown as {
      _uniformBuffer: {
        useUbo: boolean;
        getBuffer: () => unknown;
        update: () => void;
        bindToEffect: () => void;
        bindUniformBuffer: () => void;
        dispose: () => void;
      };
    }
  )._uniformBuffer = {
    useUbo: true,
    getBuffer: () => lightBuf,
    update: () => {},
    bindToEffect: () => {},
    bindUniformBuffer: () => {},
    dispose: () => {},
  };

  const material = new PBRMaterial("gpu-fast-pbr", scene);
  // Mirror WebGPU's UBO + forceNoUniformBuffer setup on Material
  (material as unknown as { _useUBO: boolean })._useUBO = true;
  (material as unknown as { _uniformBuffer: UniformBuffer })._uniformBuffer =
    new UniformBuffer(engine, undefined, undefined, material.name, true);
  const playback = {
    paused: false,
    state: "running" as const,
    supply: 1,
    darkRooms: 0,
    display: 1,
  };
  const box = CreateBox("gpu-fast-box", {}, scene);
  box.metadata = { role: "hull" };
  box.material = material;
  bindCabinBounce(box, material, playback, [0.4, 0.3, 0.2], [0.2, 0.3, 0.4]);

  // Build a real UniformBuffer acting as WebGPU's per-effect leftOver UBO
  const leftOver = new UniformBuffer(
    engine,
    undefined,
    true,
    "LeftOver",
    false,
  );
  (leftOver as unknown as { _trackUBOsInFrame: boolean })._trackUBOsInFrame =
    true;
  Object.assign(leftOver, { _bufferWordViews: [] });
  const leftOverAny = leftOver as unknown as {
    _buffers: [unknown, Float32Array][];
    _buffer: unknown;
    _bufferData: Float32Array;
    _slotByOwner: WeakMap<object, number>;
    _slotFrameId: number[];
    _dataGeneration: number;
    _buffersEqual: (a: Float32Array, b: Float32Array) => boolean;
    _updateOwnerKeyed: (owner: object) => void;
    _uniformLocations: Record<string, number>;
  };
  leftOverAny._bufferData = new Float32Array(32);
  leftOverAny._uniformLocations = { cameraInfo: 0 };
  const slotGpuBuf = { uniqueId: 901 };
  leftOverAny._buffers = [[slotGpuBuf, new Float32Array(32)]];
  leftOverAny._buffer = slotGpuBuf;
  leftOverAny._slotByOwner = new WeakMap();
  leftOverAny._slotFrameId = [-1];
  (leftOverAny as unknown as Record<string, unknown>)._slotGeneration = [-1];
  (leftOverAny as unknown as Record<string, unknown>)._freeSlots = [];
  (leftOverAny as unknown as Record<string, unknown>)._ownerListsBySlot =
    new Map();
  leftOverAny._dataGeneration = 1;

  const drawContext = {
    buffers: {} as Record<string, unknown>,
    setBuffer(name: string, buf: unknown) {
      this.buffers[name] = buf;
    },
    reset() {},
    dispose() {},
  };
  const materialContext = {
    isDirty: false,
    forceBindGroupCreation: false,
    updateId: 1,
    textures: {} as Record<string, { uniqueId: number }>,
  };
  (material as unknown as { _materialContext: unknown })._materialContext =
    materialContext;
  const sub = box.subMeshes[0];
  const defines = new MaterialDefines();
  defines.markAsProcessed();
  let leftOverWrites = 0;
  const fakeEffect = {
    isReady: () => true,
    _pipelineContext: { uniformBuffer: leftOver },
    setFloat: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setFloat2: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setFloat3: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setFloat4: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setColor3: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setColor4: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setVector3: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setVector4: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setMatrix: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setTexture: () => {},
    bindUniformBuffer: () => {},
    bindUniformBlock: () => {},
    getUniformIndex: () => 0,
  } as unknown as Effect;
  sub.setEffect(fakeEffect, defines);
  (sub._drawWrapper as unknown as Record<string, unknown>).drawContext =
    drawContext;
  (sub._drawWrapper as unknown as Record<string, unknown>).materialContext =
    materialContext;

  const origUpdateOwnerKeyed = leftOverAny._updateOwnerKeyed;
  const buffersEqualSpy = vi.spyOn(leftOverAny, "_buffersEqual");
  const lightBindSpy = vi.spyOn(light, "_bindLight").mockImplementation(() => {
    (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
    (light as unknown as { _lastUseSpecular: boolean })._lastUseSpecular =
      false;
    drawContext.setBuffer("Light0", lightBuf);
  });

  const owner = createStaticMaterialFreeze(scene);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(material.isFrozen).toBe(true);
  expect(material.bindForSubMesh).not.toBe(
    PBRBaseMaterial.prototype.bindForSubMesh,
  );

  const setFrame = (id: number) => {
    (engine as unknown as { _frameId: number })._frameId = id;
  };
  // Frame 1 (cold): runs stock bind, writes leftOver uniforms, assigns slot 0.
  scene.incrementRenderId();
  setFrame(1);
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._slotByOwner.set(drawContext, 0);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);
  expect(lightBindSpy).toHaveBeenCalledTimes(1);

  // Frame 2 (steady): light already updated this frame -> 0 leftOver writes,
  // 0 light._bindLight calls, 0 _buffersEqual scans, AND Scene UBO (which carries
  // SeePlayer circle-of-dots uniforms) is still bound to the effect every draw.
  const sceneUboBindSpy = vi.spyOn(
    scene.getSceneUniformBuffer(),
    "bindToEffect",
  );
  scene.incrementRenderId();
  setFrame(2);
  (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
  (light as unknown as { _lastUseSpecular: boolean })._lastUseSpecular = false;
  leftOverWrites = 0;
  lightBindSpy.mockClear();
  buffersEqualSpy.mockClear();
  sceneUboBindSpy.mockClear();
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);
  expect(lightBindSpy).not.toHaveBeenCalled();
  expect(buffersEqualSpy).not.toHaveBeenCalled();
  expect(sceneUboBindSpy).toHaveBeenCalledTimes(1);

  // Moving / changing a lamp on a new frame calls _bindLight once on the first
  // frozen draw while still avoiding all leftOver uniform writes.
  scene.incrementRenderId();
  setFrame(20);
  light.position.x = 5;
  leftOverWrites = 0;
  lightBindSpy.mockClear();
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);
  expect(lightBindSpy).toHaveBeenCalledTimes(1);

  // Switching a lamp off / changing light budget count immediately falls back.
  scene.incrementRenderId();
  setFrame(21);
  light.setEnabled(false);
  box.lightSources.length = 0;
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);
  // Switching the lamp back on also falls back and binds the lamp again.
  scene.incrementRenderId();
  setFrame(22);
  light.setEnabled(true);
  box.lightSources.push(light);
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);

  // Changing CabinBounce supply / darkRooms (power loss) immediately falls back.
  scene.incrementRenderId();
  setFrame(3);
  playback.supply = 0.25;
  playback.darkRooms = 1;
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);

  // Damage / repair invalidation (unfreeze + mutate + refreeze, or invalidateStaticMaterials)
  // clears the cached slot so new authored paint values always reach the GPU.
  scene.incrementRenderId();
  setFrame(23);
  (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);
  material.unfreeze();
  leftOverWrites = 0;
  scene.incrementRenderId();
  setFrame(24);
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);
  material.freeze();
  scene.incrementRenderId();
  setFrame(25);
  (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);

  // Quality toggles in F3 (shadowsEnabled / environmentIntensity) invalidate and refresh.
  scene.incrementRenderId();
  setFrame(26);
  (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);
  scene.shadowsEnabled = false;
  scene.environmentIntensity = 0.6;
  scene.incrementRenderId();
  setFrame(27);
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);
  scene.shadowsEnabled = true;
  scene.environmentIntensity = 1;
  scene.incrementRenderId();
  setFrame(28);
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);

  // Next frame at the new supply value is back on the fast path.
  scene.incrementRenderId();
  setFrame(4);
  (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);

  // Changing camera.minZ also falls back cleanly.
  scene.incrementRenderId();
  setFrame(5);
  camera.minZ = 0.5;
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);

  // Exposure, fog, and lost-device buffer replacement all fall back cleanly.
  scene.incrementRenderId();
  setFrame(6);
  (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);

  scene.incrementRenderId();
  setFrame(7);
  scene.imageProcessingConfiguration.exposure = 1.4;
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);

  scene.incrementRenderId();
  setFrame(8);
  (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
  scene.fogMode = Scene.FOGMODE_EXP;
  scene.fogDensity = 0.02;
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);

  scene.incrementRenderId();
  setFrame(9);
  (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);

  // Molded colorCurves stay on the fast path when steady and fall back when mutated.
  const curves = new ColorCurves();
  curves.globalSaturation = 10;
  scene.imageProcessingConfiguration.colorCurves = curves;
  scene.imageProcessingConfiguration.colorCurvesEnabled = true;
  scene.resetCachedMaterial();
  scene.incrementRenderId();
  setFrame(10);
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);

  scene.incrementRenderId();
  setFrame(11);
  (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);

  // Simulated device loss / buffer recreation invalidates cached slot immediately.
  scene.incrementRenderId();
  setFrame(12);
  engine.onContextLostObservable.notifyObservers(engine);
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);

  // Dispose restores stock bindForSubMesh and original _updateOwnerKeyed.
  owner.dispose();
  expect(material.bindForSubMesh).toBe(
    PBRBaseMaterial.prototype.bindForSubMesh,
  );
  expect(leftOverAny._updateOwnerKeyed).toBe(origUpdateOwnerKeyed);
  sub.setEffect(null);
  scene.dispose();
  engine.dispose();
});

test("same-frame second main-pass draw discards cached slot stamp so the next frame refreshes the owned slot", () => {
  const engine = new NullEngine();
  Object.defineProperty(engine, "isWebGPU", {
    value: true,
    configurable: true,
  });
  Object.defineProperty(engine, "supportsUniformBuffers", {
    value: true,
    configurable: true,
  });
  (
    engine as unknown as { _useOwnerKeyedUniformBufferSlots: boolean }
  )._useOwnerKeyedUniformBufferSlots = true;
  engine._features.needToAlwaysBindUniformBuffers = true;
  const scene = new Scene(engine);
  const camera = new FreeCamera("gpu-same-frame-cam", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  engine.currentRenderPassId = camera.renderPassId;

  const material = new PBRMaterial("gpu-same-frame-pbr", scene);
  (material as unknown as { _useUBO: boolean })._useUBO = true;
  (material as unknown as { _uniformBuffer: UniformBuffer })._uniformBuffer =
    new UniformBuffer(engine, undefined, undefined, material.name, true);
  const box = CreateBox("gpu-same-frame-box", {}, scene);
  box.metadata = { role: "hull" };
  box.material = material;

  const leftOver = new UniformBuffer(
    engine,
    undefined,
    true,
    "LeftOver",
    false,
  );
  (leftOver as unknown as { _trackUBOsInFrame: boolean })._trackUBOsInFrame =
    true;
  Object.assign(leftOver, { _bufferWordViews: [] });
  const leftOverAny = leftOver as unknown as {
    _buffers: [unknown, Float32Array][];
    _buffer: unknown;
    _bufferIndex: number;
    _bufferData: Float32Array;
    _slotByOwner: WeakMap<object, number>;
    _slotFrameId: number[];
    _slotGeneration: number[];
    _freeSlots: number[];
    _ownerListsBySlot: Map<number, unknown[]>;
    _dataGeneration: number;
    _updateOwnerKeyed: (owner: object) => void;
    _uniformLocations: Record<string, number>;
  };
  const slot0Shadow = new Float32Array(32);
  const slot1Shadow = new Float32Array(32);
  leftOverAny._bufferData = new Float32Array(32);
  leftOverAny._uniformLocations = { vLightingIntensity: 0 };
  leftOverAny._buffers = [
    [{ uniqueId: 911 }, slot0Shadow],
    [{ uniqueId: 912 }, slot1Shadow],
  ];
  leftOverAny._buffer = leftOverAny._buffers[0][0];
  leftOverAny._slotByOwner = new WeakMap();
  leftOverAny._slotFrameId = [-1, -1];
  leftOverAny._slotGeneration = [-1, -1];
  leftOverAny._freeSlots = [1];
  leftOverAny._ownerListsBySlot = new Map();
  leftOverAny._dataGeneration = 1;

  const drawContext = {
    buffers: {} as Record<string, unknown>,
    setBuffer(name: string, buf: unknown) {
      this.buffers[name] = buf;
    },
    reset() {},
    dispose() {},
  };
  const materialContext = {
    isDirty: false,
    forceBindGroupCreation: false,
    updateId: 1,
    textures: {} as Record<string, { uniqueId: number }>,
  };
  (material as unknown as { _materialContext: unknown })._materialContext =
    materialContext;

  const sub = box.subMeshes[0];
  const defines = new MaterialDefines();
  defines.markAsProcessed();
  let leftOverWrites = 0;
  const fakeEffect = {
    isReady: () => true,
    _pipelineContext: { uniformBuffer: leftOver },
    setFloat: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setFloat2: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setFloat3: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setFloat4: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setColor3: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setColor4: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setVector3: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setVector4: (
      name: string,
      v: { x: number; y: number; z: number; w: number },
    ) => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
      if (name === "vLightingIntensity") {
        leftOverAny._bufferData[0] = v.x;
        leftOverAny._bufferData[1] = v.y;
        leftOverAny._bufferData[2] = v.z;
        leftOverAny._bufferData[3] = v.w;
      }
    },
    setMatrix: () => {
      leftOverWrites++;
      leftOverAny._dataGeneration++;
    },
    setTexture: () => {},
    bindUniformBuffer: () => {},
    bindUniformBlock: () => {},
    getUniformIndex: () => 0,
  } as unknown as Effect;
  sub.setEffect(fakeEffect, defines);
  (sub._drawWrapper as unknown as Record<string, unknown>).drawContext =
    drawContext;
  (sub._drawWrapper as unknown as Record<string, unknown>).materialContext =
    materialContext;

  const owner = createStaticMaterialFreeze(scene);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(material.isFrozen).toBe(true);

  const setFrame = (id: number) => {
    (engine as unknown as { _frameId: number })._frameId = id;
  };

  // Frame 1 (warm): stock bind writes environmentIntensity = 1 into owned slot 0.
  scene.environmentIntensity = 1;
  scene.incrementRenderId();
  setFrame(1);
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._slotByOwner.set(drawContext, 0);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);
  expect(slot0Shadow[2]).toBeCloseTo(1, 5);

  // Frame 2, draw 1: steady fast path binds owned slot 0 and stamps _slotFrameId[0] = 2.
  scene.resetCachedMaterial();
  scene.incrementRenderId();
  setFrame(2);
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);
  expect(leftOverAny._slotFrameId[0]).toBe(2);

  // Frame 2, draw 2 (same engine frame): environmentIntensity changes to 0.04.
  // Babylon's _updateOwnerKeyed routes the second draw to temporary slot 1 so
  // draw 1's owned slot 0 is not overwritten mid-frame.
  scene.resetCachedMaterial();
  scene.environmentIntensity = 0.04;
  scene.incrementRenderId();
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(0);
  expect(leftOverAny._bufferIndex).toBe(1);
  expect(slot1Shadow[2]).toBeCloseTo(0.04, 5);
  expect(slot0Shadow[2]).toBeCloseTo(1, 5);

  // Frame 3: because draw 2 used a temporary slot, the cached stamp must have
  // been discarded so frame 3 falls back and updates owned slot 0 to 0.04.
  scene.resetCachedMaterial();
  scene.incrementRenderId();
  setFrame(3);
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(0);
  expect(leftOverAny._bufferIndex).toBe(0);
  expect(slot0Shadow[2]).toBeCloseTo(0.04, 5);

  // Frame 4: back on the steady fast path with owned slot 0 holding 0.04.
  scene.resetCachedMaterial();
  scene.incrementRenderId();
  setFrame(4);
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);
  expect(leftOverAny._bufferIndex).toBe(0);
  expect(slot0Shadow[2]).toBeCloseTo(0.04, 5);

  owner.dispose();
  sub.setEffect(null);
  scene.dispose();
  engine.dispose();
});

test("steadyMiss detects shared parent disable and material swap without skipping rescans", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    parent = new TransformNode("deck", scene),
    boxA = CreateBox("a", {}, scene),
    boxB = CreateBox("b", {}, scene),
    mat1 = new StandardMaterial("m1", scene),
    mat2 = new StandardMaterial("m2", scene);
  for (const box of [boxA, boxB]) {
    box.parent = parent;
    box.metadata = { role: "equipment" };
    box.material = mat1;
    const defines = new MaterialDefines();
    defines.markAsProcessed();
    box.subMeshes[0].setEffect({ isReady: () => true } as Effect, defines);
  }
  const counts = {
    steady: 0,
    rescans: 0,
    hiddenAudits: 0,
    reasons: {} as Record<string, number>,
  };
  materialScanWork.set(scene, counts);
  const candidates = createDrawMeshCandidates(scene);
  const owner = createStaticMaterialFreeze(
    scene,
    () => true,
    candidates.materialUses,
    candidates.materialUseScan,
  );
  const tick = () => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
  };
  tick(); // frame 1 (hidden audit, queues freeze)
  tick(); // frame 2 (rescan after pendingFreeze, establishes steady snapshot)
  tick(); // frame 3 (steady)
  expect(counts.steady).toBe(1);
  // Swap material on one mesh: must trigger "material" rescan on frame 4.
  boxB.subMeshes[0].setEffect(null);
  boxB.material = mat2;
  const defines2 = new MaterialDefines();
  defines2.markAsProcessed();
  boxB.subMeshes[0].setEffect(
    {
      isReady: () => true,
      getEngine: () => engine,
      dispose: () => {},
    } as unknown as Effect,
    defines2,
  );
  tick();
  expect(counts.reasons.material).toBe(1);
  // Settle again, then disable shared parent: must trigger "visibleMesh" rescan.
  tick();
  tick();
  parent.setEnabled(false);
  tick();
  expect(counts.reasons.visibleMesh).toBe(1);
  owner.dispose();
  candidates.dispose();
  materialScanWork.delete(scene);
  boxA.subMeshes[0].setEffect(null);
  boxB.subMeshes[0].setEffect(null);
  scene.dispose();
  engine.dispose();
});
