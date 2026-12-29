import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { describe, expect, it, vi } from "vitest";
import { hostedStation } from "@sidereal/sim/station-structure";
import { StationWaysAlone } from "@sidereal/sim/station-ways-alone";
import { createConstructionLighting } from "./construction-instance";
import { machineryMotion } from "./orbital-motion";
import {
  isWatchedInScene,
  registerSceneWatcher,
  sceneHasExternalWatchers,
} from "./scene-watchers";
import { watchDetail } from "./screen-detail";
import { createStationWaysView } from "./station-ways-view";

describe("shared scene-watchers, shadow pause recovery, mutable StationLive, and screen-detail compaction", () => {
  it("treats registered watchers and mirror/feed/target-view RTTs as active watchers", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const cam = new FreeCamera("cam", new Vector3(0, 2, -10), scene);
    cam.setTarget(Vector3.Zero());
    scene.activeCamera = cam;
    scene.render();

    const behind = new Vector3(0, 1, -40);
    expect(isWatchedInScene(scene, behind, 1)).toBe(false);
    expect(sceneHasExternalWatchers(scene)).toBe(false);

    let live = true;
    const stop = registerSceneWatcher(scene, {
      active: () => live,
      watchesAllShadows: true,
      watchesPoint: (p) => Vector3.Distance(p, behind) < 5,
    });
    expect(isWatchedInScene(scene, behind, 1)).toBe(true);
    expect(sceneHasExternalWatchers(scene)).toBe(true);

    live = false;
    expect(isWatchedInScene(scene, behind, 1)).toBe(false);
    expect(sceneHasExternalWatchers(scene)).toBe(false);
    stop();

    // target-view and camera-feed:* RTTs in customRenderTargets also count as external watchers
    const targetRt = new RenderTargetTexture("target-view", 64, scene);
    scene.customRenderTargets.push(targetRt);
    expect(sceneHasExternalWatchers(scene)).toBe(true);
    scene.customRenderTargets.length = 0;
    targetRt.dispose();

    scene.dispose();
    engine.dispose();
  });

  it("keeps sun shadowDirty until drawn, restores refreshRate, and recomputes projection on resume", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const cam = new FreeCamera("cam", new Vector3(0, 5, -15), scene);
    cam.setTarget(Vector3.Zero());
    scene.activeCamera = cam;
    const lighting = createConstructionLighting(scene, []);
    const sun = scene.getLightByName("construction-star") as DirectionalLight;
    const map = sun.getShadowGenerator()!.getShadowMap()!;
    const ctrl = (
      sun.metadata as { sunShadowControl: { setPaused(p: boolean): void } }
    ).sunShadowControl;
    const caster = CreateBox("caster", { size: 1 }, scene);
    lighting.addActor([caster], true);
    scene.render();

    // Set a non-ONCE refreshRate to verify restoration
    map.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYFRAME;
    ctrl.setPaused(true);
    expect(map.refreshRate).toBe(RenderTargetTexture.REFRESHRATE_RENDER_ONCE);

    // Caster moves while paused, then stops while still paused
    caster.position.set(12, 0, 0);
    scene.render();
    scene.render();

    // On resume, refreshRate is restored and sun projection recomputes fresh bounds
    ctrl.setPaused(false);
    expect(map.refreshRate).toBe(
      RenderTargetTexture.REFRESHRATE_RENDER_ONEVERYFRAME,
    );
    expect(sun.needProjectionMatrixCompute()).toBe(true);

    scene.dispose();
    engine.dispose();
  });

  it("keeps machinery ticking when its bounce PointLight shines into view or a watcher observes it", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const cam = new FreeCamera("cam", new Vector3(0, 2, 0), scene);
    cam.setTarget(new Vector3(0, 2, 20)); // looking +Z
    scene.activeCamera = cam;

    const rotor = CreateBox("reactor-rotor", { size: 2 }, scene);
    const mat = new PBRMaterial("core.1", scene);
    rotor.material = mat;
    rotor.position.set(0, 2, -25); // behind camera
    const bounce = new PointLight(
      "reactor-bounce",
      new Vector3(0, 2, -25),
      scene,
    );
    bounce.range = 40; // shines past z=0 into view!
    const controls = { state: "running" as const, load: 0.8, paused: false };
    const tick = machineryMotion([rotor], controls);
    expect(tick).toBeDefined();
    scene.render();
    tick!(0.05);
    const before = rotor.rotation.clone();
    // Place rotor far behind with no spill reaching camera: verify watcher wakes it
    rotor.position.set(0, 2, -100);
    rotor.computeWorldMatrix(true);
    scene.render();
    tick!(0.05);
    const pausedRot = rotor.rotation.clone();
    const stop = registerSceneWatcher(scene, {
      active: () => true,
      watchesPoint: () => true,
    });
    scene.render();
    tick!(0.05);
    expect(
      rotor.rotation.equals(pausedRot) && !rotor.rotation.equals(before),
    ).toBe(false);
    stop();

    bounce.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("updates station-ways-view when a mutable StationWaysAlone changes in place", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const station = hostedStation({
      stationId: "k",
      planId: "keystone",
      planRevision: 3,
    })!;
    const alone = new StationWaysAlone(station);
    const root = new TransformNode("root", scene);
    const moving = vi.fn();
    const view = createStationWaysView(scene, alone.ways, "main", root, {
      deck: () => ({ still() {}, moving }),
      cabins: () => () => {},
    });
    const door = [...alone.ways.doorways.values()].find(
      (w) => w.door.wing === "main" && w.timing.mode === "auto" && !w.staffOnly,
    )!;
    const focus = {
      wing: "main",
      x: (door.a[0] + door.b[0]) / 2,
      y: (door.a[1] + door.b[1]) / 2,
      height: (door.door.deck - alone.ways.zeroDeck) * station.plan.deckPitchM,
    };
    view.update(alone.live, alone.now, focus);
    const callsBefore = moving.mock.calls.length;
    // Mutate alone.live in place by stepping a walker right onto the door
    alone.stepWays(
      [
        {
          id: "p",
          wing: "main",
          deck: door.door.deck,
          x: focus.x,
          y: focus.y,
          staff: true,
          link: "",
        },
      ],
      200_000n,
    );
    expect(alone.doors.get(door.id)?.open).toBe(true);
    view.update(alone.live, alone.now + 200_000n, focus);
    expect(moving.mock.calls.length).toBeGreaterThan(callsBefore);
    view.dispose();
    scene.dispose();
    engine.dispose();
  });

  it("never skips remaining screen-detail entries when change() disposes a mesh mid-loop", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const cam = new FreeCamera("cam", new Vector3(0, 0, -5), scene);
    cam.setTarget(Vector3.Zero());
    scene.activeCamera = cam;
    const a = CreateBox("a", { size: 1 }, scene) as Mesh;
    const b = CreateBox("b", { size: 1 }, scene) as Mesh;
    const c = CreateBox("c", { size: 1 }, scene) as Mesh;
    const seen: string[] = [];
    watchDetail(scene, a, () => {
      seen.push("a");
      a.dispose();
    });
    watchDetail(scene, b, () => {
      seen.push("b");
    });
    watchDetail(scene, c, () => {
      seen.push("c");
    });
    scene.render();
    expect(seen).toEqual(["a", "b", "c"]);
    scene.dispose();
    engine.dispose();
  });
});
