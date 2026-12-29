import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { shopKeeperLook } from "@sidereal/content/station-shop-keepers";
import { expect, it, vi } from "vitest";
import { notifyFramePassed } from "../mesh-readiness";
import { createShopKeepers } from "./keeper";

let visualCalls = 0;
vi.mock("../crew/voxel-crew", () => ({
  createVoxelCrewVisual: async (scene: Scene, root: TransformNode) => {
    visualCalls++;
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
  const otherLook = {
    ...look,
    skin: look.skin === "#CF9782" ? "#8F5B41" : "#CF9782",
  };
  vi.useFakeTimers();
  try {
    const first = keepers.pose("first", look);
    const second = keepers.pose("second", otherLook);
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

it("reuses a cached still body for the same look without creating another crew rig", async () => {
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
  visualCalls = 0;
  vi.useFakeTimers();
  try {
    const first = keepers.pose("first", look);
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 3; i++) {
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
    }
    await vi.runAllTimersAsync();
    const firstNode = await first;
    expect(firstNode?.getChildMeshes()).toHaveLength(1);
    expect(visualCalls).toBe(1);

    const second = keepers.pose("second", look);
    await vi.runAllTimersAsync();
    const secondNode = await second;
    expect(secondNode?.getChildMeshes()).toHaveLength(1);
    expect(visualCalls).toBe(1);
    expect(secondNode?.getChildMeshes()[0]?.getTotalVertices()).toBe(
      firstNode?.getChildMeshes()[0]?.getTotalVertices(),
    );
    expect(secondNode?.getChildMeshes()[0]?.getTotalIndices()).toBe(
      firstNode?.getChildMeshes()[0]?.getTotalIndices(),
    );
  } finally {
    keepers.dispose();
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

it("deduplicates concurrent prewarm and pose requests and reuses parked still nodes", async () => {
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
  visualCalls = 0;
  vi.useFakeTimers();
  try {
    const pre = keepers.prewarm(look, undefined, 100);
    const live = keepers.pose("counter-live", look, undefined, false, {
      priority: 1,
    });
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 3; i++) {
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
    }
    await vi.runAllTimersAsync();
    await pre;
    const node = await live;
    expect(node).toBeDefined();
    expect(visualCalls).toBe(1);

    // Park the still node when its room leaves view, then reuse it directly.
    keepers.parkStill(node, look);
    expect(node?.isEnabled()).toBe(false);
    expect(keepers.stockStats().parkedStill).toBe(1);

    const reused = await keepers.pose("counter-revisit", look);
    expect(reused).toBe(node);
    expect(reused?.name).toBe("counter-revisit");
    expect(reused?.isEnabled()).toBe(true);
    expect(keepers.stockStats().stillHits).toBe(1);
    expect(visualCalls).toBe(1);
  } finally {
    keepers.dispose();
    vi.useRealTimers();
    engine.dispose();
  }
});
