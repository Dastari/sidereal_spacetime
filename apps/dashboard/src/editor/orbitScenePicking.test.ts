import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { PointerEventTypes } from "@babylonjs/core/Events/pointerEvents";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import "@babylonjs/core/Culling/ray";
import { configureOrbitScenePicking } from "./orbitScenePicking";

type Listener = (event: unknown) => void;

function createMockEventTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener(type: string, listener: Listener) {
      let bucket = listeners.get(type);
      if (!bucket) {
        bucket = new Set();
        listeners.set(type, bucket);
      }
      bucket.add(listener);
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatch(type: string, event: Record<string, unknown>) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
  };
}

function createHarness(options?: {
  configure?: boolean;
  skipPointerMovePicking?: boolean;
}) {
  const hostWindow = createMockEventTarget();
  const canvasTarget = createMockEventTarget();
  const canvas = {
    ...canvasTarget,
    width: 640,
    height: 480,
    clientWidth: 640,
    clientHeight: 480,
    tabIndex: 0,
    style: { cursor: "" },
    focus: vi.fn(),
    setPointerCapture: vi.fn(),
    releasePointerCapture: vi.fn(),
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      right: 640,
      bottom: 480,
      width: 640,
      height: 480,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  };

  vi.stubGlobal("window", {
    ...hostWindow,
    PointerEvent: class {},
    setTimeout,
    clearTimeout,
  });
  vi.stubGlobal("document", {
    ...createMockEventTarget(),
    pointerLockElement: null,
    createElement: () => ({}),
  });

  const engine = new NullEngine({
    renderWidth: 640,
    renderHeight: 480,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 1,
  });
  engine.inputElement = canvas as unknown as HTMLElement;
  engine.getInputElement = () => canvas as unknown as HTMLElement;
  engine.getInputElementClientRect = () =>
    canvas.getBoundingClientRect() as DOMRect;

  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const camera = new ArcRotateCamera(
    "orbit-test-camera",
    Math.PI / 2,
    Math.PI / 2,
    10,
    Vector3.Zero(),
    scene,
  );
  camera.attachControl(false, false, 1);
  if (options?.configure) {
    configureOrbitScenePicking(scene, {
      skipPointerMovePicking: options.skipPointerMovePicking,
    });
  }

  const target = CreateBox("ship-hull", { size: 4 }, scene);
  target.isPickable = true;
  scene.render();

  const pickSpy = vi.spyOn(scene, "pick");

  const pointerEvent = (
    type: "pointerdown" | "pointermove" | "pointerup",
    x: number,
    y: number,
    buttons: number,
    button = 0,
  ) => ({
    type,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    button: type === "pointermove" ? -1 : button,
    buttons,
    clientX: x,
    clientY: y,
    offsetX: x,
    offsetY: y,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    target: canvas,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  });

  const drag = (
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    button = 0,
  ) => {
    const mask = button === 2 ? 2 : button === 1 ? 4 : 1;
    canvas.dispatch(
      "pointerdown",
      pointerEvent("pointerdown", fromX, fromY, mask, button),
    );
    canvas.dispatch(
      "pointermove",
      pointerEvent("pointermove", toX, toY, mask, button),
    );
    const picksBeforeUp = pickSpy.mock.calls.length;
    canvas.dispatch(
      "pointerup",
      pointerEvent("pointerup", toX, toY, 0, button),
    );
    const picksOnUp = pickSpy.mock.calls.length - picksBeforeUp;
    scene.render();
    return { picksBeforeUp, picksOnUp };
  };

  const click = (x: number, y: number) => {
    canvas.dispatch("pointerdown", pointerEvent("pointerdown", x, y, 1));
    canvas.dispatch("pointerup", pointerEvent("pointerup", x, y, 0));
    scene.render();
  };

  return {
    scene,
    camera,
    target,
    pickSpy,
    drag,
    click,
    dispose() {
      scene.dispose();
      engine.dispose();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("configureOrbitScenePicking", () => {
  it("defers pointer-up picks after an orbit drag while keeping camera orbit and pointer-up delivery", () => {
    const eager = createHarness({ configure: false });
    let eagerUpEvents = 0;
    eager.scene.onPointerObservable.add(() => {
      eagerUpEvents++;
    }, PointerEventTypes.POINTERUP);
    const eagerStartAlpha = eager.camera.alpha;
    const eagerStartBeta = eager.camera.beta;
    const eagerResult = eager.drag(320, 240, 400, 280);
    const eagerDeltaAlpha = eager.camera.alpha - eagerStartAlpha;
    const eagerDeltaBeta = eager.camera.beta - eagerStartBeta;
    eager.dispose();

    const lazy = createHarness({ configure: true });
    let lazyUpEvents = 0;
    lazy.scene.onPointerObservable.add(() => {
      lazyUpEvents++;
    }, PointerEventTypes.POINTERUP);
    const lazyStartAlpha = lazy.camera.alpha;
    const lazyStartBeta = lazy.camera.beta;
    const lazyResult = lazy.drag(320, 240, 400, 280);
    const lazyDeltaAlpha = lazy.camera.alpha - lazyStartAlpha;
    const lazyDeltaBeta = lazy.camera.beta - lazyStartBeta;
    const rightDragResult = lazy.drag(400, 280, 320, 240, 2);
    lazy.dispose();

    expect(eagerResult.picksOnUp).toBe(1);
    expect(lazyResult.picksOnUp).toBe(0);
    expect(rightDragResult.picksOnUp).toBe(0);
    expect(eagerUpEvents).toBe(1);
    expect(lazyUpEvents).toBe(2);
    expect(Math.abs(lazyDeltaAlpha)).toBeGreaterThan(0.01);
    expect(Math.abs(lazyDeltaBeta)).toBeGreaterThan(0.01);
    expect(lazyDeltaAlpha).toBeCloseTo(eagerDeltaAlpha, 6);
    expect(lazyDeltaBeta).toBeCloseTo(eagerDeltaBeta, 6);
  });

  it("computes the pointer-up pick lazily once if an observer reads pickInfo after a drag", () => {
    const h = createHarness({ configure: true });
    let picksBeforeRead = -1;
    let picksAfterFirstRead = -1;
    let picksAfterSecondRead = -1;
    let pickedName: string | undefined;

    h.scene.onPointerObservable.add((info) => {
      picksBeforeRead = h.pickSpy.mock.calls.length;
      const first = info.pickInfo;
      picksAfterFirstRead = h.pickSpy.mock.calls.length;
      const second = info.pickInfo;
      picksAfterSecondRead = h.pickSpy.mock.calls.length;
      expect(second).toBe(first);
      pickedName = first?.pickedMesh?.name;
    }, PointerEventTypes.POINTERUP);

    // Drag into the center where the target box is projected.
    h.drag(220, 200, 320, 240);
    h.dispose();

    expect(picksBeforeRead).toBe(1); // pointerdown pick only
    expect(picksAfterFirstRead).toBe(2); // deferred pointerup pick ran on read
    expect(picksAfterSecondRead).toBe(2); // cached on second read
    expect(pickedName).toBe("ship-hull");
  });

  it("preserves non-drag click picking and camera-only orbit behavior for PreviewPanel and AtlasShips modes", () => {
    for (const skipPointerMovePicking of [false, true]) {
      const h = createHarness({ configure: true, skipPointerMovePicking });
      expect(h.scene.lazyPointerUpPicking).toBe(true);
      expect(h.scene.skipPointerMovePicking).toBe(skipPointerMovePicking);
      expect(h.scene.skipPointerDownPicking).toBe(false);
      expect(h.scene.skipPointerUpPicking).toBe(false);

      // Camera-only orbit drag (no extra observers) rotates camera with zero scene.pick calls.
      const beforeAlpha = h.camera.alpha;
      const orbit = h.drag(320, 240, 380, 260);
      expect(orbit.picksBeforeUp).toBe(0);
      expect(orbit.picksOnUp).toBe(0);
      expect(h.camera.alpha).not.toBe(beforeAlpha);

      // Normal click with a click observer still delivers POINTERPICK and POINTERTAP.
      const pickedMeshes: string[] = [];
      let tapCount = 0;
      h.scene.onPointerObservable.add((info) => {
        if (
          info.type === PointerEventTypes.POINTERPICK &&
          info.pickInfo?.pickedMesh
        ) {
          pickedMeshes.push(info.pickInfo.pickedMesh.name);
        }
        if (info.type === PointerEventTypes.POINTERTAP) {
          tapCount++;
        }
      });

      h.click(320, 240);
      h.dispose();

      expect(pickedMeshes).toEqual(["ship-hull"]);
      expect(tapCount).toBe(1);
    }
  });
});
