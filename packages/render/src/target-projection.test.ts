import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Scene } from "@babylonjs/core/scene";
import { syncTargetProjection } from "./target-projection";

describe("syncTargetProjection", () => {
  it("matches Camera.getProjectionMatrix across handedness, half-Z, reverse depth, fovMode and viewport", () => {
    const cases = [
      {
        rightHanded: false,
        halfZ: false,
        reverseDepth: false,
        fovMode: Camera.FOVMODE_VERTICAL_FIXED,
      },
      {
        rightHanded: true,
        halfZ: false,
        reverseDepth: false,
        fovMode: Camera.FOVMODE_VERTICAL_FIXED,
      },
      {
        rightHanded: true,
        halfZ: true,
        reverseDepth: false,
        fovMode: Camera.FOVMODE_VERTICAL_FIXED,
      },
      {
        rightHanded: true,
        halfZ: true,
        reverseDepth: true,
        fovMode: Camera.FOVMODE_VERTICAL_FIXED,
      },
      {
        rightHanded: false,
        halfZ: true,
        reverseDepth: true,
        fovMode: Camera.FOVMODE_HORIZONTAL_FIXED,
      },
    ] as const;

    for (const cfg of cases) {
      // Screen is ultrawide (2752x991), target is square (300x300).
      const targetEngine = new NullEngine({
        renderWidth: 300,
        renderHeight: 300,
        textureSize: 300,
        deterministicLockstep: false,
        lockstepMaxSteps: 1,
      });
      const screenEngine = new NullEngine({
        renderWidth: 2752,
        renderHeight: 991,
        textureSize: 512,
        deterministicLockstep: false,
        lockstepMaxSteps: 1,
      });
      for (const eng of [targetEngine, screenEngine]) {
        Object.defineProperty(eng, "isNDCHalfZRange", {
          value: cfg.halfZ,
          configurable: true,
        });
        Object.defineProperty(eng, "useReverseDepthBuffer", {
          value: cfg.reverseDepth,
          configurable: true,
        });
      }
      const refScene = new Scene(targetEngine);
      const testScene = new Scene(screenEngine);
      refScene.useRightHandedSystem = cfg.rightHanded;
      testScene.useRightHandedSystem = cfg.rightHanded;

      const refCam = new FreeCamera("ref", Vector3.Zero(), refScene);
      const eye = new FreeCamera("eye", Vector3.Zero(), testScene);
      for (const cam of [refCam, eye]) {
        cam.fov = 0.62;
        cam.fovMode = cfg.fovMode;
        cam.minZ = 0.5;
        cam.maxZ = 420;
        cam.projectionPlaneTilt = 0.08;
        cam.viewport = new Viewport(0, 0, 0.8, 0.5);
      }

      const expected = refCam.getProjectionMatrix(true);
      syncTargetProjection(eye, { width: 300, height: 300 });
      // Even with force=true (what ObjectRenderer.initRender passes before binding RTT),
      // the frozen projection keeps the target aspect instead of the 2752x991 screen aspect.
      const actual = eye.getProjectionMatrix(true);

      for (let i = 0; i < 16; i++) {
        expect(actual.m[i]).toBeCloseTo(expected.m[i]!, 5);
      }

      targetEngine.dispose();
      screenEngine.dispose();
    }
  });

  it("rebuilds only when fov, minZ, maxZ or size change and refreshes frustum planes", () => {
    const engine = new NullEngine({
      renderWidth: 2752,
      renderHeight: 991,
      textureSize: 512,
      deterministicLockstep: false,
      lockstepMaxSteps: 1,
    });
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const eye = new FreeCamera("eye", new Vector3(0, 0, 0), scene);
    eye.setTarget(new Vector3(0, 0, -10));
    eye.fov = 0.5;
    eye.minZ = 1;
    eye.maxZ = 100;
    eye.getViewMatrix(true);

    const notified = vi.fn();
    eye.onProjectionMatrixChangedObservable.add(notified);

    const m1 = syncTargetProjection(eye, { width: 200, height: 200 });
    expect(notified).toHaveBeenCalledTimes(1);
    // Repeated call with identical inputs is a cache hit (no notification, same matrix).
    const m2 = syncTargetProjection(eye, { width: 200, height: 200 });
    expect(m2).toBe(m1);
    expect(notified).toHaveBeenCalledTimes(1);

    // Side box at x = 4.5, z = -10 is outside a 1:1 (fov=0.5, half-width ~2.55) frustum,
    // even though it would be well inside a 2752x991 (half-width ~7.1) frustum.
    const sideBox = CreateBox("side", { size: 0.4 }, scene);
    sideBox.position.set(4.5, 0, -10);
    sideBox.computeWorldMatrix(true);
    expect(eye.isInFrustum(sideBox)).toBe(false);

    // Widening target to 500x200 (aspect 2.5 -> half-width ~6.38) refreshes frustum planes
    // so the side box is now inside the frustum.
    syncTargetProjection(eye, { width: 500, height: 200 });
    expect(notified).toHaveBeenCalledTimes(2);
    expect(eye.isInFrustum(sideBox)).toBe(true);

    // Changing fov, minZ, maxZ each invalidate and rebuild.
    eye.fov = 0.8;
    syncTargetProjection(eye, { width: 500, height: 200 });
    expect(notified).toHaveBeenCalledTimes(3);

    eye.minZ = 2;
    syncTargetProjection(eye, { width: 500, height: 200 });
    expect(notified).toHaveBeenCalledTimes(4);

    eye.maxZ = 500;
    syncTargetProjection(eye, { width: 500, height: 200 });
    expect(notified).toHaveBeenCalledTimes(5);

    // Unfreezing externally is detected and re-frozen.
    eye.unfreezeProjectionMatrix();
    syncTargetProjection(eye, { width: 500, height: 200 });
    expect(notified).toHaveBeenCalledTimes(6);

    const expected = Matrix.PerspectiveFovRH(0.8, 2.5, 2, 500);
    const actual = eye.getProjectionMatrix(true);
    for (let i = 0; i < 16; i++) {
      expect(actual.m[i]).toBeCloseTo(expected.m[i]!, 5);
    }
    engine.dispose();
  });
});
