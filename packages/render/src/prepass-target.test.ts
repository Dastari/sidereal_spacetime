import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import "@babylonjs/core/Rendering/prePassRendererSceneComponent";
import { disablePrePassOnTarget } from "./prepass-target";
import {
  createPlanetIceCopy,
  showBehindIce,
} from "./environment/reviewed-native/planet-ice-copy";

test("disablePrePassOnTarget prevents PrePassRenderer target allocation and scene-wide material invalidation", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const camera = new FreeCamera("cam", new Vector3(0, 0, -10), scene);
    scene.activeCamera = camera;

    (
      engine.getCaps() as { drawBuffersExtension: boolean }
    ).drawBuffersExtension = true;
    const prepass = scene.enablePrePassRenderer()!;
    expect(prepass).toBeTruthy();
    // Register the PrePassRenderer scene component stages (normally triggered on first scene.render()).
    const ppComp = scene._getComponent("PrePassRenderer");
    ppComp?.register();
    expect(scene._beforeRenderTargetClearStage.length).toBeGreaterThan(0);

    // Populate materials so any unexpected PrePassRenderer._update() would be obvious.
    const materials = Array.from({ length: 20 }, (_, i) => {
      const m = new PBRMaterial(`mat-${i}`, scene);
      const box = MeshBuilder.CreateBox(`box-${i}`, { size: 1 }, scene);
      box.material = m;
      return m;
    });
    const dirtySpies = materials.map((m) => vi.spyOn(m, "markAsDirty"));

    // Simulate active SSAO/PrePass on defaultRT.
    const prepassInternal = prepass as unknown as {
      _enabled: boolean;
      _createRenderTarget: (...args: unknown[]) => unknown;
      _update: (...args: unknown[]) => unknown;
      _currentTarget: { enabled: boolean };
    };
    prepassInternal._enabled = true;
    prepass.defaultRT.enabled = true;
    prepassInternal._currentTarget = prepass.defaultRT;

    const createSpy = vi.spyOn(prepassInternal, "_createRenderTarget");
    const updateSpy = vi.spyOn(prepassInternal, "_update");
    const bindAttachmentsSpy = vi.spyOn(engine, "bindAttachments");

    const target = disablePrePassOnTarget(
      new RenderTargetTexture("aux-rtt", 128, scene, {
        generateMipMaps: false,
      }),
    );
    expect(target.noPrePassRenderer).toBe(true);
    // Calling twice is idempotent.
    expect(disablePrePassOnTarget(target)).toBe(target);

    const mesh = MeshBuilder.CreateBox("rtt-mesh", { size: 1 }, scene);
    mesh.material = materials[0]!;
    target.renderList = [mesh];

    let targetEnabledDuringRender: boolean | undefined;
    let isSceneRtDuringRender: boolean | undefined;
    target.onBeforeRenderObservable.add(() => {
      targetEnabledDuringRender = prepass.getRenderTarget().enabled;
      isSceneRtDuringRender = prepass.currentRTisSceneRT;
      // Calling bindAttachmentsForEffect during an excluded RTT must be a no-op.
      prepass.bindAttachmentsForEffect(
        { _multiTarget: true } as never,
        mesh.subMeshes[0]!,
      );
    });

    target.render();

    expect(createSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
    for (const spy of dirtySpies) expect(spy).not.toHaveBeenCalled();
    expect(bindAttachmentsSpy).not.toHaveBeenCalled();
    expect(targetEnabledDuringRender).toBe(false);
    expect(isSceneRtDuringRender).toBe(false);
    // Restored cleanly after unbind so main camera pass stays intact.
    expect(prepass.getRenderTarget()).toBe(prepass.defaultRT);
    expect(prepass.currentRTisSceneRT).toBe(true);

    // Negative control: an unguarded RTT under an active PrePassRenderer DOES
    // allocate a PrePassRenderTarget and dirty scene materials on first render.
    const unguarded = new RenderTargetTexture("unguarded-rtt", 64, scene, {
      generateMipMaps: false,
    });
    unguarded.renderList = [mesh];
    unguarded.render();
    expect(createSpy).toHaveBeenCalled();
    expect(updateSpy).toHaveBeenCalled();
    expect(dirtySpies.some((spy) => spy.mock.calls.length > 0)).toBe(true);
    unguarded.dispose();

    target.dispose();
  } finally {
    engine.dispose();
  }
});

test("createPlanetIceCopy excludes planet-ice-behind from PrePassRenderer while preserving its own render list", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const camera = new FreeCamera("cam", new Vector3(0, 0, -10), scene);
    scene.activeCamera = camera;

    (
      engine.getCaps() as { drawBuffersExtension: boolean }
    ).drawBuffersExtension = true;
    const prepass = scene.enablePrePassRenderer()!;
    scene._getComponent("PrePassRenderer")?.register();
    const prepassInternal = prepass as unknown as {
      _enabled: boolean;
      _createRenderTarget: (...args: unknown[]) => unknown;
      _update: (...args: unknown[]) => unknown;
      _currentTarget: { enabled: boolean };
    };
    prepassInternal._enabled = true;
    prepass.defaultRT.enabled = true;
    prepassInternal._currentTarget = prepass.defaultRT;

    const createSpy = vi.spyOn(prepassInternal, "_createRenderTarget");
    const updateSpy = vi.spyOn(prepassInternal, "_update");

    const iceMat = new PBRMaterial("ice", scene);
    const sky = MeshBuilder.CreateBox("sky", { size: 1 }, scene);
    showBehindIce(sky);
    const planet = MeshBuilder.CreateBox("ice-planet", { size: 2 }, scene);
    planet.metadata = { role: "planet" };
    planet.material = iceMat;

    const copy = createPlanetIceCopy(scene, new Set([iceMat]));
    expect(copy.target.noPrePassRenderer).toBe(true);
    expect(copy.target.samples).toBe(4);
    expect(copy.target.disableImageProcessing).toBe(true);

    expect(copy.target._shouldRender()).toBe(true);
    copy.target.render();

    expect(createSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(prepass.getRenderTarget()).toBe(prepass.defaultRT);
    expect(copy.target.getCustomRenderList?.(0, null, 0)).toContain(sky);

    copy.dispose();
  } finally {
    engine.dispose();
  }
});

test("disposing an excluded target while bound restores PrePassRenderer._currentTarget", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    (
      engine.getCaps() as { drawBuffersExtension: boolean }
    ).drawBuffersExtension = true;
    const prepass = scene.enablePrePassRenderer()!;
    const target = disablePrePassOnTarget(
      new RenderTargetTexture("mid-bind-dispose", 64, scene),
    );
    target.onBeforeBindObservable.notifyObservers(target);
    expect(prepass.getRenderTarget().enabled).toBe(false);
    target.dispose();
    expect(prepass.getRenderTarget()).toBe(prepass.defaultRT);
  } finally {
    engine.dispose();
  }
});
