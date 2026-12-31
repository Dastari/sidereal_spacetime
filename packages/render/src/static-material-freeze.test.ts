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
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { PrePassRenderer } from "@babylonjs/core/Rendering/prePassRenderer";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import "@babylonjs/core/Meshes/instancedMesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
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
import { bindCabinBounce } from "./prefab-ship/orbital-bounce";
import { SurfaceMarksPlugin } from "./surface-marks/plugin";

/** A room of boxes in front of a camera, drawn for real by an engine without a screen. */
async function room(names: readonly string[], role = "wall") {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    paint = new StandardMaterial("station paint", scene);
  new FreeCamera("camera", new Vector3(0, 0, -10), scene).setTarget(
    Vector3.Zero(),
  );
  const meshes = names.map((name) => {
    const mesh = CreateBox(name, {}, scene);
    mesh.material = paint;
    mesh.metadata = { role };
    return mesh;
  });
  /** The uses that got their shader state and all numbers again since the last call. */
  const redone = new Set<string>();
  for (const mesh of meshes)
    mesh.onBeforeBindObservable.add(() => {
      if (mesh.subMeshes[0]!._drawWrapper._forceRebindOnNextCall)
        redone.add(mesh.name);
    });
  const owner = createStaticMaterialFreeze(scene);
  owner.prepare();
  scene.render();
  await scene.whenReadyAsync();
  const draw = (pictures = 1) => {
    redone.clear();
    for (let i = 0; i < pictures; i++) scene.render();
    return [...redone];
  };
  draw(9);
  return {
    scene,
    paint,
    meshes,
    owner,
    draw,
    end() {
      owner.dispose();
      expect(paint.isFrozen).toBe(false);
      scene.dispose();
      engine.dispose();
    },
  };
}
const dirty = (mesh: AbstractMesh) => mesh.subMeshes[0]!.materialDefines!;

test("a use with other lamps is looked at alone, and one outside the picture when it comes in", async () => {
  const { meshes, paint, draw, end } = await room(["wall", "pillar", "door"]);
  const [, pillar, door] = meshes as [Mesh, Mesh, Mesh];
  expect(paint.isFrozen).toBe(true);
  expect(draw()).toEqual([]);
  dirty(pillar).markAsLightDirty();
  expect(draw()).toEqual(["pillar"]);
  expect(paint.isFrozen).toBe(true);
  expect(draw()).toEqual([]);

  door.position.x = 500;
  draw();
  paint.markAsDirty(Material.LightDirtyFlag);
  expect(draw(3)).toEqual(["wall", "pillar"]);
  door.position.x = 1;
  expect(draw()).toEqual(["door"]);
  expect(dirty(door).isDirty).toBe(false);
  expect(paint.isFrozen).toBe(true);
  end();
});

test("a paint is awake while anything alive shares it, seen or not", async () => {
  const { meshes, paint, scene, draw, end } = await room(["wall", "other"]);
  const other = meshes[1]!;
  const awake = () => {
    draw();
    return !paint.isFrozen;
  };
  for (const change of [
    { role: "crew" },
    { role: "proxy" },
    { role: "wall", mutableMaterial: true },
  ]) {
    other.metadata = change;
    expect(awake()).toBe(true);
    other.metadata = { role: "wall" };
    draw(2);
    expect(paint.isFrozen).toBe(true);
  }
  // Something may change the paint through a use that is hidden.
  other.setEnabled(false);
  other.metadata = { role: "wall", mutableMaterial: true };
  expect(awake()).toBe(true);
  // It says itself that it never changes.
  paint.metadata = { rests: true };
  draw(2);
  expect(paint.isFrozen).toBe(true);
  paint.metadata = { rests: true, mutableMaterial: true };
  expect(awake()).toBe(true);
  scene.removeMesh(other);
  paint.metadata = undefined;
  draw(2);
  expect(paint.isFrozen).toBe(true);
  end();
});

test("a hidden use that comes to life is found among many within eight pictures", async () => {
  const { meshes, paint, draw, end } = await room(
    Array.from({ length: 900 }, (_, i) => `piece ${i}`),
  );
  for (const mesh of meshes.slice(1)) mesh.setEnabled(false);
  draw(3);
  expect(paint.isFrozen).toBe(true);
  meshes[450]!.metadata = { role: "wall", mutableMaterial: true };
  let pictures = 0;
  // Those that leave meanwhile move the others in the list.
  for (; paint.isFrozen && pictures < 20; pictures++) {
    meshes[10 + pictures]!.dispose();
    meshes[880 - pictures]!.dispose();
    draw();
  }
  expect(pictures).toBeLessThanOrEqual(9);
  draw(20);
  expect(paint.isFrozen).toBe(false);
  end();
});

test("what changed while a paint was out of the picture or asleep is drawn", async () => {
  const { meshes, paint, scene, draw, end } = await room(["wall", "floor"]);
  for (const mesh of meshes) mesh.setEnabled(false);
  draw(3);
  paint.diffuseColor.set(1, 0, 0);
  for (const mesh of meshes) mesh.setEnabled(true);
  expect(draw()).toEqual(["wall", "floor"]);
  expect(draw()).toEqual([]);
  // A control wakes it, changes it and leaves it.
  paint.unfreeze();
  draw();
  expect(paint.isFrozen).toBe(true);
  expect(draw()).toEqual([]);
  meshes[1]!.position.x = 500;
  draw();
  invalidateStaticMaterials(scene);
  expect(paint.isFrozen).toBe(false);
  draw(2);
  meshes[1]!.position.x = 1;
  expect(draw()).toEqual(["floor"]);
  scene.environmentIntensity = 0.3;
  const values = vi.spyOn(paint, "bindForSubMesh"),
    asleep: boolean[] = [];
  values.mockImplementation(() => void asleep.push(paint.isFrozen));
  draw();
  expect(asleep).toEqual([false, false]);
  values.mockRestore();
  end();
});

test("the original of instances outside the scene's list follows a change of the scene", async () => {
  const { meshes, paint, scene, draw, end } = await room(["prototype"]);
  const source = meshes[0]!;
  scene.removeMesh(source);
  source.metadata = undefined;
  const placed = source.createInstance("placed");
  placed.metadata = { role: "hull" };
  draw(3);
  expect(paint.isFrozen).toBe(true);
  expect(draw()).toEqual([]);
  // The engine does not visit it by itself.
  scene.lightsEnabled = false;
  expect(dirty(source).isDirty).toBe(false);
  expect(draw()).toEqual(["prototype"]);
  source.dispose();
  end();
});

test("on WebGL2 each of two draws of one resting paint gets its own lamps", async () => {
  const { meshes, paint, scene, draw, end } = await room(["a", "b"]);
  paint.maxSimultaneousLights = 1;
  const lamps = meshes.map((mesh) => {
    const lamp = new PointLight(`lamp ${mesh.name}`, Vector3.Zero(), scene);
    lamp.includedOnlyMeshes = [mesh];
    return vi.spyOn(lamp, "_bindLight");
  });
  draw(3);
  expect(paint.isFrozen).toBe(true);
  for (const lamp of lamps) lamp.mockClear();
  expect(draw(2)).toEqual([]);
  for (const lamp of lamps) expect(lamp).toHaveBeenCalledTimes(2);
  end();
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
  // Every solid paint of the game carries it. In 0.91 it was not known here, and nothing went the short way.
  new SurfaceMarksPlugin(material, {
    data: new RawTexture(null, 1, 1, 5, scene),
    deep: false,
    asked: new WeakMap(),
  });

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
  scene.getActiveMeshes().push(box);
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

  // How near and how far the camera sees trembles in flight. This shader does not read it.
  scene.incrementRenderId();
  setFrame(5);
  camera.minZ = 0.5;
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);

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

  // Babylon works their numbers out in that picture.
  scene.incrementRenderId();
  setFrame(10.5);
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);

  scene.incrementRenderId();
  setFrame(11);
  (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBe(0);

  // The colours of a pre-pass (contact shadows) change nothing about the numbers of a paint. The way things
  // moved, and a piece that shows bullet marks, need the whole way.
  const draw = (id: number) => {
    scene.incrementRenderId();
    setFrame(id);
    (light as unknown as { _renderId: number })._renderId = scene.getRenderId();
    leftOverWrites = 0;
    material.bindForSubMesh(Matrix.Identity(), box, sub);
    leftOverAny._updateOwnerKeyed(drawContext);
    return leftOverWrites;
  };
  let motion = -1;
  scene.prePassRenderer = {
    enabled: true,
    getIndex: () => motion,
    bindAttachmentsForEffect: () => {},
    dispose: () => {},
  } as unknown as PrePassRenderer;
  expect(draw(30)).toBe(0);
  motion = 2;
  expect(draw(31)).toBeGreaterThan(5);
  scene.prePassRenderer = null;
  draw(32);
  expect(draw(33)).toBe(0);
  // Marks, and the depth between near and far, come with another shader.
  for (const more of ["SURFACE_MARKS", "PREPASS_NORMALIZED_VIEW_DEPTH"]) {
    defines[more] = true;
    owner.invalidate();
    material.freeze();
    expect(draw(34)).toBeGreaterThan(5);
    expect(draw(34.5)).toBeGreaterThan(5);
    defines[more] = false;
    draw(35);
    expect(draw(36)).toBe(0);
  }

  // A picture of the paint that is still loading, has come, and is another one now, without a word to the paint.
  const pixels = (value: number) =>
      RawTexture.CreateRGBATexture(new Uint8Array(4).fill(value), 1, 1, scene),
    skin = pixels(1),
    loading = vi.spyOn(skin, "isReady").mockReturnValue(false);
  Object.assign(material, { _albedoTexture: skin });
  expect(draw(37)).toBeGreaterThan(5);
  expect(draw(38)).toBeGreaterThan(5);
  loading.mockReturnValue(true);
  expect(draw(39)).toBeGreaterThan(5);
  expect(draw(40)).toBe(0);
  skin._texture = pixels(2)._texture;
  expect(draw(41)).toBeGreaterThan(5);
  expect(draw(42)).toBe(0);
  Object.assign(material, { _albedoTexture: null });
  draw(43);
  expect(draw(44)).toBe(0);
  // A colour that is written in place tells nobody either.
  material.albedoColor.r = 0.3;
  expect(draw(45)).toBeGreaterThan(5);
  expect(draw(46)).toBe(0);
  // A new piece of the same paint, right after a draw that sent no numbers, still sends all of its own.
  const next = CreateBox("next", {}, scene),
    part = next.subMeshes[0]!;
  next.material = material;
  part.setEffect(fakeEffect, defines);
  Object.assign(part._drawWrapper, {
    materialContext,
    drawContext: { ...drawContext, buffers: {} },
    _forceRebindOnNextCall: false,
  });
  const colours = vi.spyOn(fakeEffect, "setColor3");
  material.bindForSubMesh(Matrix.Identity(), next, part);
  expect(colours).toHaveBeenCalledWith("vEmissiveColor", expect.anything());
  part.setEffect(null);
  next.dispose();

  // Simulated device loss / buffer recreation invalidates cached slot immediately.
  scene.incrementRenderId();
  setFrame(12);
  engine.onContextLostObservable.notifyObservers(engine);
  leftOverWrites = 0;
  material.bindForSubMesh(Matrix.Identity(), box, sub);
  leftOverAny._updateOwnerKeyed(drawContext);
  expect(leftOverWrites).toBeGreaterThan(5);

  // The numbers of a shader that goes are let go here too.
  draw(47);
  expect(draw(48)).toBe(0);
  expect(leftOverAny._updateOwnerKeyed).not.toBe(origUpdateOwnerKeyed);
  leftOver.dispose();
  expect(leftOverAny._updateOwnerKeyed).toBe(origUpdateOwnerKeyed);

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
  scene.getActiveMeshes().push(box);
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
