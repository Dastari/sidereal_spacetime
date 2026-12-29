import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { shopKeeperLook } from "@sidereal/content/station-shop-keepers";
import { expect, it, vi } from "vitest";
import { notifyFramePassed } from "../mesh-readiness";
import { createShopKeepers } from "./keeper";

vi.mock("../crew/voxel-crew", () => ({
  createVoxelCrewVisual: async (scene: Scene, root: TransformNode) => {
    const body = CreateBox("fitting", {}, scene);
    body.parent = root;
    return {
      root,
      face: { ready: true },
      customize() {},
      dispose() {
        body.dispose();
      },
    };
  },
}));
let pending = 0;
vi.mock("../crew/voxel-crew-outfit", () => ({
  createVoxelCrewOutfit: () => ({
    apply() {},
    get pending() {
      return pending;
    },
    dispose() {},
  }),
}));

it("lets a picture through before baking, before simplifying and before the next fitting", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  vi.spyOn(scene, "getFrameId").mockReturnValue(1);
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  const look = {
    ...shopKeeperLook({ id: "goods", planId: "keystone" }, "work"),
    wear: undefined,
  };
  vi.useFakeTimers();
  try {
    const first = keepers.pose("first", look);
    const second = keepers.pose("second", look);
    const fit = async () => {
      await vi.advanceTimersByTimeAsync(0);
      for (let i = 0; i < 3; i++) {
        scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
        scene.onAfterRenderObservable.notifyObservers(scene);
      }
      await Promise.resolve();
      await Promise.resolve();
    };
    await fit();
    expect(scene.getMeshByName("fitting")?.isEnabled()).toBe(false);
    expect(scene.getNodeByName("first")).toBeNull();
    await vi.advanceTimersToNextTimerAsync();
    expect(scene.getNodeByName("first")?.isEnabled()).toBe(false);
    await vi.advanceTimersToNextTimerAsync();
    expect((await first)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect(scene.getMeshByName("fitting")).toBeNull();
    await vi.advanceTimersToNextTimerAsync();
    await fit();
    await vi.advanceTimersToNextTimerAsync();
    expect(scene.getNodeByName("second")?.isEnabled()).toBe(false);
    keepers.dispose();
    await vi.runAllTimersAsync();
    expect(await second).toBeUndefined();
    expect(scene.getNodeByName("second")).toBeNull();
    expect(scene.meshes).toHaveLength(1);
  } finally {
    vi.useRealTimers();
    engine.dispose();
  }
});

it("bakes a standing keeper once dressed under the cover, before the first world draw", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  vi.useFakeTimers();
  try {
    pending = 1;
    const keeper = keepers.pose("counter", {
      ...shopKeeperLook({ id: "goods", planId: "keystone" }, "work"),
      wear: undefined,
    });
    await vi.advanceTimersByTimeAsync(0);
    notifyFramePassed(scene);
    await vi.runAllTimersAsync();
    expect(scene.getNodeByName("counter")).toBeNull();
    pending = 0;
    notifyFramePassed(scene);
    await vi.runAllTimersAsync();
    expect((await keeper)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect(scene.getMeshByName("fitting")).toBeNull();
    expect(scene.getFrameId()).toBe(0);
  } finally {
    pending = 0;
    keepers.dispose();
    vi.useRealTimers();
    engine.dispose();
  }
});
