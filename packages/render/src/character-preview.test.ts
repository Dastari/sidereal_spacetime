import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  engineSetSize: vi.fn(),
  engineBeginFrame: vi.fn(),
  engineEndFrame: vi.fn(),
  engineDispose: vi.fn(),
  sceneRender: vi.fn(),
  sceneDispose: vi.fn(),
  sceneIsReady: true,
  holdEnvironment: false,
  hdr: undefined as undefined | { load: () => void; fail: () => void },
  cameraGetViewMatrix: vi.fn(() => ({})),
  cameraOrthoSets: 0,
  crewCustomize: vi.fn(),
  crewUpdate: vi.fn(),
  crewDispose: vi.fn(),
  outfitApply: vi.fn(),
  outfitDispose: vi.fn(),
  outfitOnChange: undefined as (() => void) | undefined,
  equipPending: undefined as
    | {
        resolve: (gear: {
          root: { getChildMeshes: () => unknown[] };
          dispose: () => void;
        }) => void;
      }
    | undefined,
  equipGear: undefined as
    | { root: { getChildMeshes: () => unknown[] }; dispose: () => void }
    | undefined,
  discUpdate: vi.fn(),
  discSetSubjects: vi.fn(),
  discDispose: vi.fn(),
}));

vi.mock("@babylonjs/core/Engines/engine", () => ({
  Engine: class MockEngine {
    canvas: { width: number; height: number };
    constructor(canvas: { width: number; height: number }) {
      this.canvas = canvas;
    }
    setHardwareScalingLevel() {}
    setSize(w: number, h: number) {
      mocks.engineSetSize(w, h);
      this.canvas.width = w;
      this.canvas.height = h;
    }
    beginFrame() {
      mocks.engineBeginFrame();
    }
    endFrame() {
      mocks.engineEndFrame();
    }
    dispose() {
      mocks.engineDispose();
    }
  },
}));

vi.mock("@babylonjs/core/scene", () => ({
  Scene: class MockScene {
    useRightHandedSystem = false;
    clearColor: unknown;
    skipPointerMovePicking = false;
    skipPointerDownPicking = false;
    skipPointerUpPicking = false;
    environmentTexture: unknown = null;
    environmentIntensity = 1;
    effectLayers: { isLayerReady: () => boolean }[] = [];
    render() {
      mocks.sceneRender();
    }
    isReady() {
      return mocks.sceneIsReady;
    }
    dispose() {
      mocks.sceneDispose();
    }
  },
}));

vi.mock("@babylonjs/core/Cameras/camera", () => ({
  Camera: { ORTHOGRAPHIC_CAMERA: 1 },
}));

vi.mock("@babylonjs/core/Cameras/arcRotateCamera", () => ({
  ArcRotateCamera: class MockArcRotateCamera {
    mode = 0;
    minZ = 0;
    maxZ = 0;
    private _orthoTop: number | null = null;
    orthoBottom: number | null = null;
    orthoLeft: number | null = null;
    orthoRight: number | null = null;
    get orthoTop() {
      return this._orthoTop;
    }
    set orthoTop(value: number | null) {
      mocks.cameraOrthoSets++;
      this._orthoTop = value;
    }
    getViewMatrix() {
      return mocks.cameraGetViewMatrix();
    }
  },
}));

vi.mock("@babylonjs/core/Meshes/transformNode", () => ({
  TransformNode: class MockTransformNode {
    rotation = { x: 0, y: 0, z: 0 };
    getChildMeshes() {
      return [];
    }
  },
}));

vi.mock("@babylonjs/core/Lights/directionalLight", () => ({
  DirectionalLight: class MockDirectionalLight {
    diffuse: unknown;
    intensity = 1;
  },
}));

vi.mock("@babylonjs/core/Lights/hemisphericLight", () => ({
  HemisphericLight: class MockHemisphericLight {
    diffuse: unknown;
    groundColor: unknown;
    intensity = 1;
  },
}));

vi.mock("@babylonjs/core/Materials/Textures/hdrCubeTexture", () => ({
  HDRCubeTexture: class MockHDRCubeTexture {
    constructor(...args: unknown[]) {
      const load = args[7] as () => void;
      mocks.hdr = { load, fail: args[8] as () => void };
      if (!mocks.holdEnvironment) queueMicrotask(load);
    }
    dispose() {}
  },
}));

vi.mock("@babylonjs/core/Maths/math.color", () => ({
  Color3: class MockColor3 {},
  Color4: class MockColor4 {},
}));

vi.mock("@babylonjs/core/Maths/math.vector", () => ({
  Vector3: Object.assign(
    class MockVector3 {
      x: number;
      y: number;
      z: number;
      constructor(x = 0, y = 0, z = 0) {
        this.x = x;
        this.y = y;
        this.z = z;
      }
    },
    {
      Up: () => ({ x: 0, y: 1, z: 0 }),
      TransformCoordinates: (v: { x: number; y: number; z: number }) => v,
    },
  ),
}));

vi.mock("./holographic-disc", () => ({
  createHolographicDisc: () => ({
    update: mocks.discUpdate,
    setSubjects: mocks.discSetSubjects,
    dispose: mocks.discDispose,
  }),
}));

vi.mock("./crew/voxel-crew", () => ({
  createVoxelCrewVisual: async () => ({
    customize: mocks.crewCustomize,
    update: mocks.crewUpdate,
    dispose: mocks.crewDispose,
  }),
}));

vi.mock("./crew/voxel-crew-outfit", () => ({
  createVoxelCrewOutfit: (
    _scene: unknown,
    _crew: unknown,
    options?: { onChange?: () => void },
  ) => {
    mocks.outfitOnChange = options?.onChange;
    return {
      apply: mocks.outfitApply,
      dispose: mocks.outfitDispose,
    };
  },
  toneCrewEmissive: vi.fn(),
}));

vi.mock("./crew/voxel-crew-kit", () => ({
  equipVoxelCrewItem: () =>
    new Promise((resolve) => {
      if (mocks.equipGear) {
        resolve(mocks.equipGear);
      } else {
        mocks.equipPending = { resolve };
      }
    }),
}));

import { createCharacterPreview } from "./character-preview";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mocks.sceneIsReady = true;
  mocks.holdEnvironment = false;
  mocks.hdr = undefined;
  mocks.cameraOrthoSets = 0;
  mocks.outfitOnChange = undefined;
  mocks.equipPending = undefined;
  mocks.equipGear = undefined;
});

function stubCanvasDocument() {
  vi.stubGlobal("document", {
    createElement: () => ({ width: 0, height: 0 }),
  });
}

describe("character preview lifecycle, resize skip, and 30 Hz gating", () => {
  it("skips redundant resize() and camera reframing when dimensions and framing inputs are unchanged", async () => {
    stubCanvasDocument();
    const preview = createCharacterPreview({ width: 360, height: 560 });
    await preview.ready;

    // Initial constructor canvas is already 360x560, so engine.setSize is skipped
    // while camera framing runs once.
    expect(mocks.engineSetSize).toHaveBeenCalledTimes(0);
    const orthoSetsAfterInit = mocks.cameraOrthoSets;
    expect(orthoSetsAfterInit).toBe(1);

    // Calling resize with identical dimensions must be a complete no-op.
    preview.resize(360, 560);
    preview.resize(360, 560);
    expect(mocks.engineSetSize).toHaveBeenCalledTimes(0);
    expect(mocks.cameraOrthoSets).toBe(orthoSetsAfterInit);

    // Changing dimensions resizes and reframes once.
    preview.resize(400, 600);
    expect(mocks.engineSetSize).toHaveBeenCalledTimes(1);
    expect(mocks.cameraOrthoSets).toBe(orthoSetsAfterInit + 1);

    // Identical new dimensions skip again.
    preview.resize(400, 600);
    expect(mocks.engineSetSize).toHaveBeenCalledTimes(1);
    expect(mocks.cameraOrthoSets).toBe(orthoSetsAfterInit + 1);

    preview.dispose();
  });

  it("gates idle redraws to 30 Hz and wakes immediately on rotation or appearance changes", async () => {
    stubCanvasDocument();
    const preview = createCharacterPreview({ width: 360, height: 560 });
    await preview.ready;

    // Initial frame renders immediately because dirty === true.
    expect(preview.nextRenderDelayMs(1.0)).toBe(0);
    expect(preview.render(1.0, false)).toBe(true);
    expect(preview.needsRender).toBe(false);

    // Within 1/30 s window: render skips and reports remaining delay.
    expect(preview.render(1.01, false)).toBe(false);
    expect(preview.nextRenderDelayMs(1.01)).toBe(24);

    // After 1/30 s elapsed: renders again.
    expect(preview.nextRenderDelayMs(1.034)).toBe(0);
    expect(preview.render(1.034, false)).toBe(true);

    // Rotation marks dirty and wakes immediately regardless of 30 Hz interval.
    preview.setRotation(1.25);
    expect(preview.nextRenderDelayMs(1.035)).toBe(0);
    expect(preview.render(1.035, false)).toBe(true);

    // Identical setAppearance does not mark dirty.
    preview.setAppearance("engineer", {});
    expect(preview.needsRender).toBe(false);
    // Changing appearance wakes immediately.
    preview.setAppearance("explorer", {});
    expect(preview.needsRender).toBe(true);
    expect(preview.nextRenderDelayMs(1.036)).toBe(0);

    preview.dispose();
  });

  it.each(["load", "fail"] as const)(
    "waits for portrait HDR %s after the user enters the world",
    async (outcome) => {
      stubCanvasDocument();
      mocks.holdEnvironment = true;
      const onInvalidate = vi.fn();
      const preview = createCharacterPreview({ onInvalidate });
      await preview.ready;
      preview.dispose();
      expect(preview.status).toBe("disposed");
      expect(mocks.sceneDispose).not.toHaveBeenCalled();
      expect(mocks.engineDispose).not.toHaveBeenCalled();
      onInvalidate.mockClear();
      mocks.hdr![outcome]();
      preview.dispose();
      expect(mocks.sceneDispose).toHaveBeenCalledTimes(1);
      expect(mocks.engineDispose).toHaveBeenCalledTimes(1);
      expect(onInvalidate).not.toHaveBeenCalled();
    },
  );

  it("disposes outfit immediately and cleans up late equipment loads when closed in-flight", async () => {
    stubCanvasDocument();
    const onInvalidate = vi.fn();
    const preview = createCharacterPreview({
      width: 360,
      height: 560,
      onInvalidate,
    });
    await preview.ready;

    preview.setAppearance("engineer", { equipmentItem: "rifle-01" });
    expect(mocks.equipPending).toBeDefined();
    onInvalidate.mockClear();

    // Dispose while equipment load is in-flight.
    preview.dispose();
    expect(preview.status).toBe("disposed");
    expect(mocks.outfitDispose).toHaveBeenCalledTimes(1);
    // Scene/engine wait for in-flight Babylon import to settle before release.
    expect(mocks.engineDispose).not.toHaveBeenCalled();

    // Late outfit callback after disposal is ignored.
    mocks.outfitOnChange?.();
    expect(onInvalidate).not.toHaveBeenCalled();

    // Late equipment load disposes itself and releases the engine cleanly.
    const lateGearDispose = vi.fn();
    mocks.equipPending!.resolve({
      root: { getChildMeshes: () => [] },
      dispose: lateGearDispose,
    });
    await vi.waitFor(() => {
      expect(lateGearDispose).toHaveBeenCalledTimes(1);
      expect(mocks.sceneDispose).toHaveBeenCalledTimes(1);
      expect(mocks.engineDispose).toHaveBeenCalledTimes(1);
    });
    expect(onInvalidate).not.toHaveBeenCalled();
  });

  it("invalidates when a superseded equipment request settles last and pending drops to zero", async () => {
    stubCanvasDocument();
    const onInvalidate = vi.fn();
    const preview = createCharacterPreview({
      width: 360,
      height: 560,
      onInvalidate,
    });
    await preview.ready;

    // Render once, start request 1, supersede it, and render the clean frame
    // while request 1 is still in flight (presentationStatus stays "loading").
    preview.render(1.0, false);
    preview.setAppearance("engineer", { equipmentItem: "rifle-01" });
    const superseded = mocks.equipPending!;
    preview.setAppearance("engineer", {});
    preview.render(1.05, false);
    expect(preview.presentationStatus).toBe("loading");
    onInvalidate.mockClear();

    const lateDispose = vi.fn();
    superseded.resolve({
      root: { getChildMeshes: () => [] },
      dispose: lateDispose,
    });
    await vi.waitFor(() => {
      expect(lateDispose).toHaveBeenCalledTimes(1);
      expect(preview.presentationStatus).toBe("ready");
      expect(onInvalidate).toHaveBeenCalled();
    });
    preview.dispose();
  });
});
