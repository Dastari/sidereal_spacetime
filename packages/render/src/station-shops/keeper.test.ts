import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { shopKeeperLook } from "@sidereal/content/station-shop-keepers";
import { expect, it, vi } from "vitest";
import { loadSimplifier } from "../mesh-simplify";
import { notifyFramePassed } from "../mesh-readiness";
import { outfitCacheFor } from "../station-people/outfit-cache";
import { setScenePeopleWorkerOptions } from "../station-people/people-worker-client";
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

async function settleFit(scene: Scene) {
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 3; i++) {
    scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
  }
  await Promise.resolve();
  await Promise.resolve();
}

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
    await settleFit(scene);
    expect(scene.getMeshByName("fitting")?.isEnabled()).toBe(false);
    expect(scene.getNodeByName("first")).toBeNull();
    await vi.advanceTimersToNextTimerAsync();
    expect(scene.getNodeByName("first")?.isEnabled()).toBe(false);
    await vi.advanceTimersToNextTimerAsync();
    expect((await first)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect(scene.getMeshByName("fitting")).toBeNull();
    await vi.advanceTimersToNextTimerAsync();
    await settleFit(scene);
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
    await settleFit(scene);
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

it("deduplicates concurrent prewarm and pose requests", async () => {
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
    await settleFit(scene);
    await vi.runAllTimersAsync();
    await pre;
    const node = await live;
    expect(node).toBeDefined();
    expect(visualCalls).toBe(1);
  } finally {
    keepers.dispose();
    vi.useRealTimers();
    engine.dispose();
  }
});

it("recovers on the main thread when the worker throws on postMessage, errors, replies error, or times out", async () => {
  await loadSimplifier();
  type FailureMode = "postThrow" | "onerror" | "errorReply" | "timeout";
  const modes: FailureMode[] = [
    "postThrow",
    "onerror",
    "errorReply",
    "timeout",
  ];
  const baseLook = {
    ...shopKeeperLook({ id: "goods", planId: "keystone" }, "work"),
    wear: undefined,
  };
  for (const mode of modes) {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    let frame = 1;
    vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
    let terminated = 0;
    setScenePeopleWorkerOptions(scene, {
      timeoutMs: 50,
      createWorker: () => {
        const w = {
          onmessage: null as ((e: MessageEvent) => void) | null,
          onerror: null as ((e: ErrorEvent) => void) | null,
          onmessageerror: null as ((e: MessageEvent) => void) | null,
          postMessage(msg: { id: number }) {
            if (mode === "postThrow") throw new Error("DataCloneError");
            if (mode === "onerror") {
              setTimeout(() => w.onerror?.({} as ErrorEvent), 5);
            } else if (mode === "errorReply") {
              setTimeout(
                () =>
                  w.onmessage?.({
                    data: { id: msg.id, kind: "error", message: "boom" },
                  } as MessageEvent),
                5,
              );
            }
            // "timeout": never replies
          },
          terminate() {
            terminated++;
          },
        };
        return w as unknown as Worker;
      },
    });
    const keepers = createShopKeepers(scene, {
      lit: new PBRMaterial("lit", scene),
      glow: new PBRMaterial("glow", scene),
    });
    const otherLook = {
      ...baseLook,
      skin: baseLook.skin === "#CF9782" ? "#8F5B41" : "#CF9782",
    };
    vi.useFakeTimers();
    try {
      const firstP = keepers.pose(`first-${mode}`, baseLook);
      const secondP = keepers.pose(`second-${mode}`, otherLook);
      for (let tick = 0; tick < 12; tick++) {
        frame++;
        scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
        scene.onAfterRenderObservable.notifyObservers(scene);
        await vi.advanceTimersByTimeAsync(20);
      }
      const first = await firstP;
      const second = await secondP;
      expect(first, `first person missing under ${mode}`).toBeDefined();
      expect(first!.getChildMeshes()[0]?.isEnabled()).toBe(true);
      expect(second, `second person stalled under ${mode}`).toBeDefined();
      expect(second!.getChildMeshes()[0]?.isEnabled()).toBe(true);
      if (mode !== "errorReply") expect(terminated).toBeGreaterThanOrEqual(1);
    } finally {
      keepers.dispose();
      setScenePeopleWorkerOptions(scene, undefined);
      vi.useRealTimers();
      engine.dispose();
    }
  }
});

it("leaves no observers, cache entries or live workers behind after 3 station visits on one scene", async () => {
  await loadSimplifier();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const look = {
    ...shopKeeperLook({ id: "goods", planId: "keystone" }, "work"),
    wear: undefined,
  };
  let spawned = 0;
  let terminated = 0;
  setScenePeopleWorkerOptions(scene, {
    createWorker: () => {
      spawned++;
      const w = {
        onmessage: null as ((e: MessageEvent) => void) | null,
        onerror: null as ((e: ErrorEvent) => void) | null,
        onmessageerror: null as ((e: MessageEvent) => void) | null,
        postMessage(msg: { id: number }) {
          setTimeout(
            () =>
              w.onmessage?.({
                data: { id: msg.id, kind: "error", message: "fallback" },
              } as MessageEvent),
            0,
          );
        },
        terminate() {
          terminated++;
        },
      };
      return w as unknown as Worker;
    },
  });
  const lit = new PBRMaterial("lit", scene);
  const glow = new PBRMaterial("glow", scene);
  const baseActiveObs =
    scene.onBeforeActiveMeshesEvaluationObservable.observers.length;
  const baseAfterObs = scene.onAfterRenderObservable.observers.length;
  let afterFirstVisitDisposeObs: number | undefined;
  vi.useFakeTimers();
  try {
    for (let visit = 0; visit < 3; visit++) {
      const keepers = createShopKeepers(scene, { lit, glow });
      const p = keepers.pose(`visit-${visit}`, look);
      for (let tick = 0; tick < 8; tick++) {
        frame++;
        scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
        scene.onAfterRenderObservable.notifyObservers(scene);
        await vi.advanceTimersByTimeAsync(10);
      }
      const node = await p;
      expect(node).toBeDefined();
      expect(outfitCacheFor(scene)!.stats().bytes).toBeGreaterThan(0);
      node!.dispose();
      keepers.dispose();

      // Leaving the station terminates the worker, empties cache, and leaves no growing observers.
      expect(terminated).toBe(spawned);
      expect(outfitCacheFor(scene)!.stats().bytes).toBe(0);
      if (afterFirstVisitDisposeObs === undefined) {
        afterFirstVisitDisposeObs = scene.onDisposeObservable.observers.length;
      } else {
        expect(scene.onDisposeObservable.observers.length).toBe(
          afterFirstVisitDisposeObs,
        );
      }
      expect(
        scene.onBeforeActiveMeshesEvaluationObservable.observers.length,
      ).toBe(baseActiveObs);
      expect(scene.onAfterRenderObservable.observers.length).toBe(baseAfterObs);
    }
    expect(spawned).toBe(3);
    expect(terminated).toBe(3);
  } finally {
    lit.dispose();
    glow.dispose();
    setScenePeopleWorkerOptions(scene, undefined);
    vi.useRealTimers();
    engine.dispose();
  }
});
