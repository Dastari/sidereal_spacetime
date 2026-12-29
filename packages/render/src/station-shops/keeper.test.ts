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
import {
  chargePeopleBudget,
  waitPeopleTurn,
} from "../station-people/people-budget";
import { setScenePeopleWorkerOptions } from "../station-people/people-worker-client";
import { createShopKeepers } from "./keeper";

let visualCalls = 0;
let crewDisposeCalls = 0;
let outfitDisposeCalls = 0;
let onCreateVisual:
  ((scene: Scene, root: TransformNode) => (() => void) | void) | undefined;
vi.mock("../crew/voxel-crew", () => ({
  createVoxelCrewVisual: async (scene: Scene, root: TransformNode) => {
    visualCalls++;
    const body = CreateBox("fitting", {}, scene);
    body.parent = root;
    const extraDispose = onCreateVisual?.(scene, root);
    return {
      root,
      model: root,
      face: { ready: true },
      customize() {},
      update() {},
      dispose() {
        crewDisposeCalls++;
        extraDispose?.();
        if (!body.isDisposed()) body.dispose();
      },
    };
  },
}));
let pending = 0;
let pendingFor: ((look: unknown) => number) | undefined;
vi.mock("../crew/voxel-crew-outfit", () => ({
  createVoxelCrewOutfit: () => {
    let appliedLook: unknown;
    return {
      covers: [],
      apply(look: unknown) {
        appliedLook = look;
      },
      get pending() {
        return pendingFor ? pendingFor(appliedLook) : pending;
      },
      dispose() {
        outfitDisposeCalls++;
      },
    };
  },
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

it("drops the temporary rig before waiting on the worker and still keeps seated hair on worker retry", async () => {
  await loadSimplifier();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const look = {
    ...shopKeeperLook({ id: "goods", planId: "keystone" }, "work"),
    wear: undefined,
  };
  let workerJob: { id: number; fail: () => void } | undefined;
  setScenePeopleWorkerOptions(scene, {
    createWorker: () => {
      const w = {
        onmessage: null as ((e: MessageEvent) => void) | null,
        onerror: null as ((e: ErrorEvent) => void) | null,
        onmessageerror: null as ((e: MessageEvent) => void) | null,
        postMessage(msg: { id: number }) {
          workerJob = {
            id: msg.id,
            fail: () =>
              w.onmessage?.({
                data: { id: msg.id, kind: "error", message: "retry-test" },
              } as MessageEvent),
          };
        },
        terminate() {},
      };
      return w as unknown as Worker;
    },
  });
  crewDisposeCalls = 0;
  outfitDisposeCalls = 0;
  onCreateVisual = (s, root) => {
    const hair = CreateBox("fitting-hair", {}, s);
    hair.parent = root;
    return () => {
      if (!hair.isDisposed()) hair.dispose();
    };
  };
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  vi.useFakeTimers();
  try {
    const seatedP = keepers.pose(
      "seated-person",
      look,
      { kind: "bench", seatHeightM: 0.45 } as never,
      false,
    );
    for (let tick = 0; tick < 8 && !workerJob; tick++) {
      frame++;
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(workerJob).toBeDefined();
    // Rig and outfit observers must ALREADY be disposed while the worker runs.
    expect(scene.getMeshByName("fitting")).toBeNull();
    expect(scene.getMeshByName("fitting-hair")).toBeNull();
    expect(outfitDisposeCalls).toBe(1);
    expect(crewDisposeCalls).toBe(1);

    // Worker fails; main-thread retry uses the intact backup buffers (body 24 + hair 24 = 48 verts).
    workerJob!.fail();
    for (let tick = 0; tick < 6; tick++) {
      frame++;
      scene.onAfterRenderObservable.notifyObservers(scene);
      await vi.advanceTimersByTimeAsync(10);
    }
    const node = await seatedP;
    expect(node).toBeDefined();
    expect(node!.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect(node!.getChildMeshes()[0]?.getTotalVertices()).toBe(48);
  } finally {
    onCreateVisual = undefined;
    keepers.dispose();
    setScenePeopleWorkerOptions(scene, undefined);
    vi.useRealTimers();
    engine.dispose();
  }
});

it("preempts a running background prewarm for an opened room and does not hold the serial slot across worker or file waits", async () => {
  await loadSimplifier();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const lookA = {
    ...shopKeeperLook({ id: "goods", planId: "keystone" }, "work"),
    wear: undefined,
  };
  const lookB = { ...lookA, skin: "#8F5B41" };
  const lookC = { ...lookA, skin: "#5C3A28" };
  const pendingReplies: (() => void)[] = [];
  setScenePeopleWorkerOptions(scene, {
    createWorker: () => {
      const w = {
        onmessage: null as ((e: MessageEvent) => void) | null,
        onerror: null as ((e: ErrorEvent) => void) | null,
        onmessageerror: null as ((e: MessageEvent) => void) | null,
        postMessage(msg: { id: number }) {
          pendingReplies.push(() =>
            w.onmessage?.({
              data: { id: msg.id, kind: "error", message: "fallback" },
            } as MessageEvent),
          );
        },
        terminate() {},
      };
      return w as unknown as Worker;
    },
  });
  let slowFileB = 1;
  pendingFor = (look) => (look === lookB ? slowFileB : 0);
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  const step = async (n = 6) => {
    for (let i = 0; i < n; i++) {
      frame++;
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
      await vi.advanceTimersByTimeAsync(10);
    }
  };
  vi.useFakeTimers();
  try {
    // 1. Start a background prewarm for room B whose outfit GLB is still loading.
    let preDone = false;
    const preP = keepers.prewarm(lookB, undefined, 100).then(() => {
      preDone = true;
    });
    await step(2);
    expect(scene.getMeshByName("fitting")).not.toBeNull();

    // 2. Room A opens at once: must preempt room B's prewarm immediately and finish
    //    without waiting for room B's slow GLB file.
    const roomAP = keepers.pose("roomA-first", lookA, undefined, false, {
      priority: 1,
    });
    await step(6);
    expect(pendingReplies).toHaveLength(1);
    pendingReplies.shift()!();
    await step(4);
    const roomA = await roomAP;
    expect(roomA).toBeDefined();
    expect(roomA!.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect(preDone).toBe(false);

    // 3. Unblock room B's file so prewarm resumes and submits to the worker,
    //    then open room C while room B is still waiting on the worker:
    //    the serial slot must be free so room C also submits immediately.
    slowFileB = 0;
    await step(6);
    expect(pendingReplies).toHaveLength(1);
    const roomCP = keepers.pose("roomC-first", lookC, undefined, false, {
      priority: 1,
    });
    await step(6);
    expect(pendingReplies).toHaveLength(2);
    // Reply to room C first (while room B's worker job is still pending).
    const replyB = pendingReplies.shift()!;
    const replyC = pendingReplies.shift()!;
    replyC();
    await step(4);
    expect(await roomCP).toBeDefined();
    replyB();
    await step(4);
    await preP;
    expect(preDone).toBe(true);
  } finally {
    pendingFor = undefined;
    keepers.dispose();
    setScenePeopleWorkerOptions(scene, undefined);
    vi.useRealTimers();
    engine.dispose();
  }
});

it("cleans up promptly on !wanted() in dressed(), while hidden in waitNextFrame, and when awake() throws", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const look = {
    ...shopKeeperLook({ id: "goods", planId: "keystone" }, "work"),
    wear: undefined,
  };
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  vi.useFakeTimers();
  const prevDoc = globalThis.document;
  try {
    // (a) dressed() ends promptly on !wanted() without waiting 1800 frames.
    pending = 1;
    crewDisposeCalls = 0;
    outfitDisposeCalls = 0;
    let keep = true;
    const leavingP = keepers.pose("leaving", look, undefined, false, {
      wanted: () => keep,
    });
    await vi.advanceTimersByTimeAsync(0);
    scene.onAfterRenderObservable.notifyObservers(scene);
    expect(scene.getMeshByName("fitting")).not.toBeNull();
    keep = false;
    scene.onAfterRenderObservable.notifyObservers(scene);
    await vi.advanceTimersByTimeAsync(0);
    expect(await leavingP).toBeUndefined();
    expect(scene.getMeshByName("fitting")).toBeNull();
    expect(outfitDisposeCalls).toBe(1);
    expect(crewDisposeCalls).toBe(1);
    pending = 0;

    // (b) waitNextFrame settles on !wanted() while document.hidden is true (0 frames rendered).
    const baseAfterObs = scene.onAfterRenderObservable.observers.length;
    const listeners = new Set<() => void>();
    (globalThis as { document?: unknown }).document = {
      hidden: true,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    };
    chargePeopleBudget(scene, 0, 5);
    let cancelled = false;
    const waitP = waitPeopleTurn(scene, () => cancelled);
    expect(scene.onAfterRenderObservable.observers.length).toBe(
      baseAfterObs + 1,
    );
    cancelled = true;
    await vi.advanceTimersByTimeAsync(300);
    expect(await waitP).toBe(false);
    expect(scene.onAfterRenderObservable.observers.length).toBe(baseAfterObs);
    expect(listeners.size).toBe(0);
    (globalThis as { document?: unknown }).document = prevDoc;

    // (c) awake() calls fitted.leave() in catch when livingBodyAsync throws.
    frame++;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    crewDisposeCalls = 0;
    outfitDisposeCalls = 0;
    const wakeP = keepers.wake(look, () => true);
    await settleFit(scene);
    await vi.runAllTimersAsync();
    expect(await wakeP).toBeUndefined();
    expect(scene.getMeshByName("fitting")).toBeNull();
    expect(outfitDisposeCalls).toBe(1);
    expect(crewDisposeCalls).toBe(1);
    warnSpy.mockRestore();
  } finally {
    pending = 0;
    (globalThis as { document?: unknown }).document = prevDoc;
    keepers.dispose();
    vi.useRealTimers();
    engine.dispose();
  }
});
