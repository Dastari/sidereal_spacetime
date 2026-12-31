import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { WebGPUEngine } from "@babylonjs/core/Engines/webgpuEngine";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it, vi } from "vitest";
import { createKeptDraws, type ShortWay } from "./kept-draws";

/** A graphics card that takes recorded commands, and notes them. */
class Card extends NullEngine {
  override get compatibilityMode() {
    return false;
  }
  override get isWebGPU() {
    return true;
  }
  readonly _cacheRenderPipeline = { colorFormats: ["rgba16float"] };
  readonly sent: object[] = [];
  readonly _bundleList = { addBundle: (it: object) => this.sent.push(it) };
  readonly _counters = { numBundleReuseNonCompatMode: 0 };
  depthWrite = true;
  _depthTextureFormat = "depth32float";
  override get supportsUniformBuffers() {
    return true;
  }
  override createUniformBuffer = () => ({}) as DataBuffer;
  override updateUniformBuffer() {}
  override bindUniformBuffer() {}
  override getDepthWrite = () => this.depthWrite;
  _getCurrentRenderPass() {}
  _applyRenderPassChanges() {}
}

/** One lit box that has been drawn once with a resting paint. */
function room() {
  const card = new Card(),
    scene = new Scene(card),
    camera = new FreeCamera("eye", Vector3.Zero(), scene),
    lamp = new PointLight("lamp", Vector3.Up(), scene),
    paint = new StandardMaterial("paint", scene),
    box = CreateBox("box", {}, scene),
    part = box.subMeshes[0]!;
  scene.activeCamera = camera;
  box.material = paint;
  box.lightSources.push(lamp);
  paint.freeze();
  const context = {
      fastBundle: {} as object | undefined,
      dirty: false,
      isDirty: () => context.dirty,
      buffers: {} as Record<string, unknown>,
      dispose() {},
    },
    pass = Object.assign(part._drawWrapper, {
      effect: { dispose() {}, getEngine: () => card },
      drawContext: context,
      materialContext: {
        updateId: 1,
        isDirty: false,
        forceBindGroupCreation: false,
      },
      _wasPreviouslyReady: true,
      _forceRebindOnNextCall: false,
    });
  let last: object | undefined;
  const numbers = { same: true, used: 0 },
    short: ShortWay = {
      taken() {
        const it = last;
        last = undefined;
        return it;
      },
      still: () => numbers.same,
      use: () => numbers.used++,
    },
    whole = vi.spyOn(SubMesh.prototype, "render").mockImplementation(function (
      this: SubMesh,
    ) {
      scene.getSceneUniformBuffer().unbindEffect();
      scene.finalizeSceneUbo();
      box.transferToEffect(box.getWorldMatrix());
      lamp._bindLight(0, scene, null as never, false, false);
      context.buffers = {
        Scene: scene.getSceneUniformBuffer().getBuffer(),
        Mesh: box.getMeshUniformBuffer().getBuffer(),
        Light0: lamp._uniformBuffer.getBuffer(),
      };
      last = context;
      return this;
    }),
    watched = vi.spyOn(paint, "isReadyForSubMesh").mockReturnValue(true),
    draws = createKeptDraws(scene, short)!;
  draws.watch(part);
  /** Draws the next picture. Did its recorded command go out as it was? */
  const picture = (transparent = false) => {
    scene.incrementRenderId();
    card.sent.length = 0;
    whole.mockClear();
    part.render(transparent);
    expect(whole.mock.calls.length + card.sent.length).toBe(1);
    if (card.sent.length) expect(card.sent[0]).toBe(context.fastBundle);
    return card.sent.length > 0;
  };
  return {
    ...{ card, scene, camera, lamp, paint, box, part, context, pass },
    ...{ numbers, watched, draws, picture },
  };
}
afterEach(() => vi.restoreAllMocks());

it("sends the recorded command of a standing piece again, with its place and its lamps as they are now", () => {
  const { box, lamp, numbers, picture, card } = room();
  expect(picture()).toBe(false);
  const place = vi.spyOn(box, "transferToEffect"),
    light = vi.spyOn(lamp, "_bindLight");
  expect(picture()).toBe(true);
  expect(place).toHaveBeenCalledOnce();
  expect(light).toHaveBeenCalledOnce();
  expect(numbers.used).toBe(1);
  // The eye went on, or the piece did: only its place is another.
  box.position.x = 3;
  box.computeWorldMatrix(true);
  expect(picture()).toBe(true);
  expect(place).toHaveBeenLastCalledWith(box.getWorldMatrix());
  card.dispose();
});

type Room = ReturnType<typeof room>;
const changes: Record<string, (it: Room) => void> = {
  "numbers of its paint": (it) => (it.numbers.same = false),
  "the watch says no": (it) => it.watched.mockReturnValue(false),
  "the watch asks for all of it again": (it) =>
    it.watched.mockImplementation(() => {
      it.pass._forceRebindOnNextCall = true;
      return true;
    }),
  "paint no longer rests": (it) => it.paint.unfreeze(),
  "another paint": (it) =>
    (it.box.material = new StandardMaterial("other", it.scene)),
  "sees both sides": (it) => (it.paint.sideOrientation = 0),
  "depth writes for all after it": (it) => (it.paint.forceDepthWrite = true),
  "its depth first": (it) => (it.paint.needDepthPrePass = true),
  "another shader": (it) =>
    Object.assign(it.pass, { effect: { ...it.pass.effect } }),
  "another picture on it": (it) => (it.context.dirty = true),
  fades: (it) => (it.box.visibility = 0.5),
  "less of it": (it) => (it.part.indexCount = 6),
  "another shape": (it) =>
    CreateBox("other", {}, it.scene).geometry!.applyToMesh(it.box),
  "a skeleton": (it) => (it.box.skeleton = {} as never),
  "somebody listens": (it) => it.box.onBeforeDrawObservable.add(() => {}),
  mirrored: (it) => {
    it.box.scaling.x = -1;
    it.box.computeWorldMatrix(true);
  },
  "a lamp that was exchanged": (it) => {
    it.box.lightSources[0] = new PointLight("new", Vector3.Up(), it.scene);
  },
  "its block was built again": (it) =>
    (it.context.buffers.Mesh = {} as DataBuffer),
  "no depth is written": (it) => (it.card.depthWrite = false),
  "drawn into something else": (it) =>
    (it.card._cacheRenderPipeline.colorFormats = ["bgra8unorm", "rgba8unorm"]),
  "another command": (it) => (it.context.fastBundle = undefined),
};
it.each(Object.entries(changes))(
  "draws a piece as a whole when something changed: %s",
  (_, change) => {
    const it = room();
    it.picture();
    expect(it.picture()).toBe(true);
    change(it);
    expect(it.picture()).toBe(false);
    it.card.dispose();
  },
);

it("keeps nothing of a piece that did not go the short way, and gives everything back", () => {
  const it = room();
  it.box.skeleton = {} as never;
  it.picture();
  it.box.skeleton = null;
  expect(it.picture()).toBe(false);
  expect(it.picture()).toBe(true);
  // Behind glass and in front of it are two orders.
  expect(it.picture(true)).toBe(false);
  it.draws.dispose();
  expect(Object.hasOwn(it.part, "render")).toBe(false);
  it.card.dispose();
});

it("finds in this Babylon what it asks", () => {
  const has = (of: object, names: string[]) =>
    names.filter((name) => !(name in of));
  expect(
    has(WebGPUEngine.prototype, [
      ...["_getCurrentRenderPass", "_applyRenderPassChanges"],
      ...["_reportDrawCall", "getColorWrite", "getDepthBuffer"],
      ...["getDepthWrite", "getDepthFunction", "getStencilBuffer"],
      ...["getAlphaMode", "snapshotRendering"],
    ]),
  ).toEqual([]);
  expect(
    has(Mesh.prototype, [
      ...["_runsCodeOnDraw", "_getDrawnInstanceCount", "_setAlphaModes"],
      ...["_getDrawSideOrientation", "transferToEffect"],
    ]),
  ).toEqual([]);
  expect(has(Material.prototype, ["_getPipelineStateKey"])).toEqual([]);
  expect(has(UniformBuffer.prototype, ["_markOwnerSlotUsed"])).toEqual([]);
});
