import type { DataBuffer } from "@babylonjs/core/Buffers/dataBuffer";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { WebGPUBundleList } from "@babylonjs/core/Engines/WebGPU/webgpuBundleList";
import { WebGPUEngine } from "@babylonjs/core/Engines/webgpuEngine";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { MorphTargetManager } from "@babylonjs/core/Morph/morphTargetManager";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it, vi } from "vitest";
import {
  createKeptDraws,
  mainPassId,
  type Lamp,
  type ShortWay,
} from "./kept-draws";

/** A graphics card that takes recorded commands. */
class Card extends NullEngine {
  override get compatibilityMode() {
    return false;
  }
  override get isWebGPU() {
    return true;
  }
  readonly _cacheRenderPipeline = { colorFormats: ["rgba16float"] };
  readonly _bundleList = new WebGPUBundleList(undefined as never);
  readonly _counters = { numBundleReuseNonCompatMode: 0 };
  depthWrite = true;
  _depthTextureFormat = "depth32float";
  readonly _useOwnerKeyedUniformBufferSlots = true;
  override get supportsUniformBuffers() {
    return true;
  }
  override createUniformBuffer = () => ({}) as DataBuffer;
  override updateUniformBuffer() {}
  override bindUniformBuffer() {}
  override getDepthWrite = () => this.depthWrite;
  override enableEffect() {}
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
  card.currentRenderPassId = mainPassId(scene);
  box.material = paint;
  box.lightSources.push(lamp);
  paint.freeze();
  const paintBlock = {
      buffer: {},
      getBuffer: () => paintBlock.buffer,
      _updateOwnerKeyed: vi.fn(),
    },
    context = {
      fastBundle: undefined as object | undefined,
      _fastBundlePipeline: "",
      _previousFastBundle: undefined as object | undefined,
      _previousFastBundlePipeline: "",
      dirty: false,
      isDirty: () => context.dirty,
      buffers: {} as Record<string, unknown>,
      dispose() {},
    },
    pass = Object.assign(part._drawWrapper, {
      effect: {
        dispose() {},
        getEngine: () => card,
        _pipelineContext: { uniformBuffer: paintBlock },
      },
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
  const numbers = { rests: true, same: true, used: 0 },
    short: ShortWay = {
      taken() {
        const it = last;
        last = undefined;
        return it;
      },
      still: () => numbers.same,
      use: () => numbers.used++,
    },
    /** Sends every number, as Babylon does, and gives the blocks they went to. */
    send = () => {
      scene.getSceneUniformBuffer().unbindEffect();
      scene.finalizeSceneUbo();
      box.transferToEffect(box.getWorldMatrix());
      const [now] = box.lightSources as unknown as Lamp[];
      now!._bindLight(0, scene, null, false, false);
      pass._forceRebindOnNextCall = false;
      last = numbers.rests ? context : undefined;
      return {
        Scene: scene.getSceneUniformBuffer().getBuffer(),
        Mesh: box.getMeshUniformBuffer().getBuffer(),
        Light0: now!._uniformBuffer.getBuffer(),
        LeftOver: paintBlock.buffer,
      } as Record<string, unknown>;
    },
    bind = vi.spyOn(paint, "bindForSubMesh").mockImplementation(() => {
      const { buffers } = context;
      context.buffers = send();
      if (
        Object.keys(buffers).some((it) => buffers[it] !== context.buffers[it])
      )
        context.dirty = true;
    }),
    /** The commands Babylon has of this draw, by what they were made for; `_draw` of its engine keeps the last two
     * and changes nothing when it finds one of them. Those without colours it keeps elsewhere. */
    commands = {
      waits: false,
      made: 0,
      name: () =>
        `${card._cacheRenderPipeline.colorFormats} ${card.getColorWrite()}`,
      find(): object {
        const now = commands.name();
        if (!card.getColorWrite()) return { now };
        if (context._fastBundlePipeline === now) return context.fastBundle!;
        if (context._previousFastBundlePipeline === now)
          return context._previousFastBundle!;
        commands.made++;
        context._previousFastBundle = context.fastBundle;
        context._previousFastBundlePipeline = context._fastBundlePipeline;
        context._fastBundlePipeline = now;
        return (context.fastBundle = { now });
      },
    },
    whole = vi.spyOn(SubMesh.prototype, "render").mockImplementation(function (
      this: SubMesh,
    ) {
      context.buffers = send();
      context.dirty = false;
      if (!commands.waits)
        card._bundleList.addBundle(commands.find() as GPURenderBundle);
      return this;
    }),
    watched = vi.spyOn(paint, "isReadyForSubMesh").mockReturnValue(true),
    draws = createKeptDraws(scene, short)!;
  draws.watch(part);
  /** Draws the next picture. Did its recorded command go out again, with only its place ("quick") or with all of its
   * numbers ("bound"), or was it drawn as a "whole"? */
  const picture = (transparent = false) => {
    scene.incrementRenderId();
    card._bundleList.reset();
    whole.mockClear();
    bind.mockClear();
    part.render(transparent);
    const sent = card._bundleList as unknown as {
      _currentItemIsBundle: boolean;
      _currentBundleList: { now: string }[];
    };
    if (sent._currentItemIsBundle)
      // Always one, and always the one for what is drawn into now.
      expect(sent._currentBundleList).toEqual([{ now: commands.name() }]);
    if (whole.mock.calls.length) return "whole";
    expect(sent._currentItemIsBundle).toBe(true);
    return bind.mock.calls.length ? "bound" : "quick";
  };
  return {
    ...{ card, scene, camera, lamp, paint, box, part, context, pass },
    ...{ numbers, paintBlock, commands, watched, draws, picture },
  };
}
afterEach(() => vi.restoreAllMocks());

it("sends the recorded command of a standing piece again, with its place and its lamps as they are now", () => {
  const { box, lamp, numbers, picture, card } = room();
  expect(picture()).toBe("whole");
  const place = vi.spyOn(box, "transferToEffect"),
    light = vi.spyOn(lamp, "_bindLight");
  expect(picture()).toBe("quick");
  expect(place).toHaveBeenCalledOnce();
  expect(light).toHaveBeenCalledOnce();
  expect(numbers.used).toBe(1);
  // The eye went on, or the piece did: only its place is another.
  box.position.x = 3;
  box.computeWorldMatrix(true);
  expect(picture()).toBe("quick");
  expect(place).toHaveBeenLastCalledWith(box.getWorldMatrix());
  card.dispose();
});

type Room = ReturnType<typeof room>;
type Changes = Record<string, (it: Room) => void>;
const inNumbers: Changes = {
  "of its paint": (it) => (it.numbers.same = false),
  "its paint asks for all again": (it) =>
    it.watched.mockImplementation(() => {
      it.pass._forceRebindOnNextCall = true;
      return true;
    }),
  "its paint does not rest": (it) => {
    it.numbers.rests = false;
    expect(it.picture()).toBe("quick");
    it.numbers.same = false;
    expect(it.picture()).toBe("bound");
  },
  "of its bones": (it) => {
    it.numbers.same = false;
    it.box.skeleton = {} as never;
    expect(it.picture()).toBe("bound");
    it.numbers.same = true;
  },
};
it.each(Object.entries(inNumbers))(
  "sends all numbers and the same command when only numbers changed: %s",
  (_, change) => {
    const it = room();
    it.picture();
    expect(it.picture()).toBe("quick");
    change(it);
    expect(it.picture()).toBe("bound");
    expect(it.paintBlock._updateOwnerKeyed).toHaveBeenLastCalledWith(
      it.context,
    );
    it.card.dispose();
  },
);

const inCommand: Changes = {
  "the watch says no": (it) => it.watched.mockReturnValue(false),
  "another paint": (it) =>
    (it.box.material = new StandardMaterial("other", it.scene)),
  "a paint of another state": (it) => it.paint.markAsDirty(1),
  "sees both sides": (it) => (it.paint.sideOrientation = 0),
  "depth writes for all after it": (it) => (it.paint.forceDepthWrite = true),
  "its depth first": (it) => (it.paint.needDepthPrePass = true),
  "only its edges": (it) => (it.scene.forceWireframe = true),
  "nearer to the eye": (it) => (it.paint.zOffset = -1),
  "nearer by units": (it) => (it.paint.zOffsetUnits = -1),
  "both sides, one after the other": (it) => {
    it.paint.backFaceCulling = false;
    it.picture();
    it.picture();
    it.paint.separateCullingPass = true;
  },
  "a mark on the glass": (it) => (it.paint.stencil.enabled = true),
  "another shader": (it) =>
    Object.assign(it.pass, { effect: { ...it.pass.effect } }),
  "another picture on it": (it) => (it.context.dirty = true),
  fades: (it) => (it.box.visibility = 0.5),
  "less of it": (it) => (it.part.indexCount = 6),
  "another part of it": (it) => (it.part.indexStart = 6),
  "other points": (it) => (it.part.verticesStart = 4),
  "other corners": (it) =>
    Object.assign(it.box.geometry!, { _indexBuffer: {} }),
  "several of it": (it) =>
    vi.spyOn(it.box, "_getDrawnInstanceCount").mockReturnValue(2),
  "copies of it": (it) => it.box.createInstance("copy"),
  "another form": (it) =>
    vi
      .spyOn(it.box, "morphTargetManager", "get")
      .mockReturnValue({} as MorphTargetManager),
  "a line around it": (it) => (it.box.renderOutline = true),
  "a colour over it": (it) => (it.box.renderOverlay = true),
  "another shape": (it) =>
    CreateBox("other", {}, it.scene).geometry!.applyToMesh(it.box),
  "somebody listens": (it) => it.box.onBeforeDrawObservable.add(() => {}),
  mirrored: (it) => {
    it.box.scaling.x = -1;
    it.box.computeWorldMatrix(true);
  },
  "a lamp that was exchanged": (it) => {
    it.box.lightSources[0] = new PointLight("new", Vector3.Up(), it.scene);
  },
  "its block was built again": (it) =>
    vi
      .spyOn(it.box.getMeshUniformBuffer(), "getBuffer")
      .mockReturnValue({} as DataBuffer),
  "the block of its paint was built again": (it) => {
    it.numbers.same = false;
    it.paintBlock.buffer = {};
  },
  "no depth is written": (it) => (it.card.depthWrite = false),
  "no depth is asked": (it) => it.card.setDepthBuffer(false),
  "another question of depth": (it) => it.card.setDepthFunction(519),
  "no colour is written": (it) => it.card.setColorWrite(false),
  "marks are asked": (it) => it.card.setStencilBuffer(true),
  "mixed another way": (it) => it.card.setAlphaMode(1),
  "a snapshot runs": (it) =>
    vi.spyOn(it.card, "snapshotRendering", "get").mockReturnValue(true),
  "drawn into something else": (it) =>
    (it.card._cacheRenderPipeline.colorFormats = ["bgra8unorm", "rgba8unorm"]),
  "its command is gone": (it) =>
    Object.assign(it.context, {
      fastBundle: undefined,
      _fastBundlePipeline: "",
    }),
};
it.each(Object.entries(inCommand))(
  "draws a piece as a whole when its command is another: %s",
  (_, change) => {
    const it = room();
    it.picture();
    expect(it.picture()).toBe("quick");
    change(it);
    expect(it.picture()).toBe("whole");
    it.card.dispose();
  },
);

it("sends the command that belongs to what is drawn into, also after going back and forth between two", () => {
  const it = room(),
    { card, commands, picture } = it,
    into = (...formats: string[]) =>
      (card._cacheRenderPipeline.colorFormats = formats);
  // The highest quality draws into several pictures at once, the middle one into a single one.
  for (const formats of [["a", "b"], ["a"], ["a", "b"], ["a"], ["a", "b"]]) {
    into(...formats);
    expect(picture()).toBe("whole");
    expect(picture()).toBe("quick");
    expect(picture()).toBe("quick");
  }
  expect(commands.made).toBe(2);
  // Babylon has a third kind of command for what only covers.
  card.setColorWrite(false);
  expect(picture()).toBe("whole");
  expect(picture()).toBe("whole");
  card.setColorWrite(true);
  expect(picture()).toBe("whole");
  expect(picture()).toBe("quick");
  // The pipeline for these is still being made: nothing goes out, and the command for the others does not either.
  into("c");
  commands.waits = true;
  expect(picture()).toBe("whole");
  expect(picture()).toBe("whole");
  commands.waits = false;
  expect(picture()).toBe("whole");
  expect(picture()).toBe("quick");
  card.dispose();
});

it("sends the highlight of a lamp too when a piece without highlights was the first to use it", () => {
  const { card, scene, lamp, part, picture } = room(),
    write = vi.spyOn(lamp._uniformBuffer, "updateColor4"),
    highlight = () =>
      write.mock.calls
        .filter(([name]) => name === "vLightSpecular")
        .at(-1)?.[1];
  part.materialDefines = { SPECULARTERM: true } as never;
  picture();
  expect(picture()).toBe("quick");
  expect(highlight()?.r).toBe(1);
  lamp.specular.set(0.2, 0, 0);
  const next = scene.incrementRenderId.bind(scene);
  vi.spyOn(scene, "incrementRenderId").mockImplementation(() => {
    next();
    (lamp as unknown as Lamp)._bindLight(0, scene, null, false, false);
  });
  expect(picture()).toBe("quick");
  expect(highlight()?.r).toBeCloseTo(0.2);
  card.dispose();
});

it("keeps the glass and the solid order apart and leaves other views alone, and gives everything back", () => {
  const it = room();
  it.picture();
  expect(it.picture()).toBe("quick");
  const view = it.card.currentRenderPassId;
  it.card.currentRenderPassId = view + 1;
  expect(it.picture()).toBe("whole");
  it.card.currentRenderPassId = view;
  expect(it.picture()).toBe("quick");
  expect(it.picture(true)).toBe("whole");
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
      ...["getAlphaMode", "snapshotRendering", "enableEffect"],
    ]),
  ).toEqual([]);
  expect(
    has(Mesh.prototype, [
      ...["_runsCodeOnDraw", "_getDrawnInstanceCount", "_setAlphaModes"],
      ...["_getDrawSideOrientation", "_getRenderingFillMode"],
      "transferToEffect",
    ]),
  ).toEqual([]);
  const list = new WebGPUBundleList(undefined as never),
    command = {} as GPURenderBundle;
  list.addBundle(command);
  expect(list).toMatchObject({
    _currentItemIsBundle: true,
    _currentBundleList: [command],
  });
  list.reset();
  expect(list).toHaveProperty("_currentItemIsBundle", false);
  expect(
    (
      WebGPUEngine.prototype as unknown as Record<string, object>
    )._draw!.toString(),
  ).toMatch(/_previousFastBundlePipeline === pipeline/);
  expect(has(Material.prototype, ["_getPipelineStateKey"])).toEqual([]);
  expect(
    has(UniformBuffer.prototype, ["_markOwnerSlotUsed", "_updateOwnerKeyed"]),
  ).toEqual([]);
});
