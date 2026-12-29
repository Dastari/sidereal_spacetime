import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { TUMBE_PLAN } from "@sidereal/content/station-plan";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPlanetShadows } from "../environment/planet-shadows";
import { moldedLightRig } from "../molded-plastic";
import { paintAhead } from "../prefab-ship/paint-ahead";
import {
  backgroundPrepRemainingMs,
  chargeBackgroundPrep,
  FIRST_MINUTE_BUDGET_MS,
  isStationBuilding,
  markSceneOpened,
  setStationBuildingCount,
} from "./build-budget";
import { createStationDockingView } from "../station-docking";
import { createStationExteriors } from "./exterior";
import { createStationTilt } from "./tilt";

let engine: NullEngine;
let scene: Scene;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
});

afterEach(() => {
  scene.dispose();
  engine.dispose();
});

it("starts building an in-sight station under the loading cover without 3 ms slicing and never blocks on broken plans", () => {
  const camera = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
  const ext = createStationExteriors(scene, { fadeInMs: 600 });
  const pose = {
    id: "outpost-1",
    planId: TUMBE_PLAN.id,
    planRevision: TUMBE_PLAN.revision,
    x: 0,
    y: 200,
    heading: 0,
  };
  const broken = {
    id: "missing-1",
    planId: "nonexistent-plan",
    planRevision: 1,
    x: 0,
    y: 200,
    heading: 0,
  };
  let now = 1000;
  const spy = vi.spyOn(performance, "now").mockImplementation(() => (now += 5));
  try {
    // Under cover (`opened=false`, `cover=true`), builds to completion in one tick without 3 ms slicing.
    ext.update(
      [pose, broken],
      { x: 0, y: 0 },
      undefined,
      camera,
      720,
      { x: 0, y: 0 },
      false,
      false,
      false,
      Date.now(),
      false,
      false,
      undefined,
      true,
    );
    const root = ext.root("outpost-1");
    expect(root).toBeDefined();
    expect(root!.isEnabled()).toBe(true);
    // Built under cover -> already full visibility (no post-entry fade-in).
    const shell = scene.getMeshByName("station-exterior:shell")!;
    expect(shell.visibility).toBe(1);
    // Broken station never causes entryReady to return false.
    expect(ext.entryReady([broken], { x: 0, y: 0 })).toBe(true);
  } finally {
    spy.mockRestore();
    ext.dispose();
  }
});

it("pauses paintAhead and planet-shadow-preparation while a station is building and shares the 1 ms first-minute budget", async () => {
  let now = 10_000;
  let frame = 1;
  const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => now);
  const frameSpy = vi
    .spyOn(scene, "getFrameId")
    .mockImplementation(() => frame);
  try {
    markSceneOpened(scene, now);
    expect(backgroundPrepRemainingMs(scene, now)).toBe(FIRST_MINUTE_BUDGET_MS);

    // Charging 1.1 ms exhausts the shared budget for this frame, then resets next frame.
    chargeBackgroundPrep(scene, now - 1.1, now);
    expect(backgroundPrepRemainingMs(scene, now)).toBe(0);
    frame++;
    expect(backgroundPrepRemainingMs(scene, now)).toBe(FIRST_MINUTE_BUDGET_MS);

    // While a station is building, paintAhead must not run.
    setStationBuildingCount(scene, 1);
    expect(isStationBuilding(scene)).toBe(true);
    expect(backgroundPrepRemainingMs(scene, now)).toBe(0);

    const hull = CreateBox("hull", {}, scene);
    hull.material = new PBRMaterial("armour", scene);
    moldedLightRig(scene).include([hull]);
    const isReadySpy = vi
      .spyOn(Mesh.prototype, "isReady")
      .mockReturnValue(true);
    const ahead = paintAhead(scene);
    ahead.ask([{ mesh: hull, role: "remote", coloured: true }]);
    ahead.step();
    expect(isReadySpy).not.toHaveBeenCalled();

    // Planet shadow preparation also defers while a station is building, then resumes once done.
    const shadows = createPlanetShadows(scene);
    shadows.setPrimaryLight(new DirectionalLight("sun", Vector3.Down(), scene));
    const planet = CreateBox("planet", {}, scene);
    planet.metadata = { planetShadow: { cast: false } };
    const planetMat = new PBRMaterial("ground", scene);
    planet.material = planetMat;
    const compiledOnFrames: number[] = [];
    vi.spyOn(planetMat, "forceCompilationAsync").mockImplementation(
      async () => {
        compiledOnFrames.push(frame);
      },
    );
    const prep = shadows.prepare(planet, async () => {
      frame++;
      if (frame === 4) setStationBuildingCount(scene, 0);
    });
    await prep;
    // Did not compile while building on frames 2 & 3; started on frame 4.
    expect(compiledOnFrames[0]).toBe(4);

    // Now that building finished, paintAhead runs on a fresh frame.
    frame++;
    ahead.step();
    expect(isReadySpy).toHaveBeenCalled();

    isReadySpy.mockRestore();
    ahead.dispose();
    shadows.dispose();
  } finally {
    nowSpy.mockRestore();
    frameSpy.mockRestore();
  }
});

it("pauses station-docking background prep while a station builds and keeps tilt/transforms clean", () => {
  const docking = createStationDockingView(scene, async () => undefined);
  const state = {
    revision: "r1",
    stationId: "outpost-1",
    plan: TUMBE_PLAN,
    pose: { x: 0, y: 4000, heading: 0 },
    traffic: { taken: new Set<string>(), closed: new Set<string>() },
    ships: [],
    inside: false,
  };
  try {
    // Far station with quiet=true must NOT create docking meshes while a station is building.
    setStationBuildingCount(scene, 1);
    docking.update(state, { x: 0, y: 0 }, 1, false, "all", 0, true, false);
    expect(scene.getTransformNodeByName("station-docking")).toBeNull();

    // Once station build finishes, docking prep proceeds and stationary updates do not dirty root.
    setStationBuildingCount(scene, 0);
    const nearState = { ...state, pose: { x: 0, y: 100, heading: 0.25 } };
    docking.update(nearState, { x: 0, y: 0 }, 1, false, "all", 0, false, false);
    const root = scene.getTransformNodeByName("station-docking")!;
    expect(root).not.toBeNull();
    root.computeWorldMatrix(true);
    expect(root.isSynchronized()).toBe(true);
    docking.update(nearState, { x: 0, y: 0 }, 2, false, "all", 0, false, false);
    expect(root.isSynchronized()).toBe(true);

    // Tilt safely handles removed/disposed temporary Stage 1 meshes.
    const tilt = createStationTilt();
    const box = CreateBox("temp-far", {}, scene);
    const total = box.getTotalIndices();
    tilt.addPrecomputed(box, new Uint32Array(20).fill(total));
    tilt.remove(box);
    box.dispose();
    expect(() => tilt.update(0.2, 1000)).not.toThrow();
  } finally {
    setStationBuildingCount(scene, 0);
    docking.dispose();
  }
});
