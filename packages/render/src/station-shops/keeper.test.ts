import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { shopKeeperLook } from "@sidereal/content/station-shop-keepers";
import { expect, it, vi } from "vitest";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { loadSimplifier } from "../mesh-simplify";
import { notifyFramePassed } from "../mesh-readiness";
import { farOfJoined } from "../screen-detail";
import { outfitCacheFor } from "../station-people/outfit-cache";
import { chargePeopleBudget } from "../station-people/people-budget";
import { setScenePeopleWorkerOptions } from "../station-people/people-worker-client";
import { createShopKeepers } from "./keeper";

let visualCalls = 0;
let liveRigs = 0;
let maxLiveRigs = 0;
let crewDisposeCalls = 0;
let outfitDisposeCalls = 0;
let onCreateVisual:
  ((scene: Scene, root: TransformNode) => (() => void) | void) | undefined;
let blockVisual: (() => Promise<void> | undefined) | undefined;
let onOutfitApply: ((look: unknown) => void) | undefined;
vi.mock("../crew/voxel-crew", () => ({
  createVoxelCrewVisual: async (scene: Scene, root: TransformNode) => {
    const hold = blockVisual?.();
    if (hold) await hold;
    visualCalls++;
    liveRigs++;
    if (liveRigs > maxLiveRigs) maxLiveRigs = liveRigs;
    const body = CreateBox("fitting", {}, scene);
    body.parent = root;
    const extraDispose = onCreateVisual?.(scene, root);
    let disposed = false;
    return {
      root,
      model: root,
      face: { ready: true },
      customize() {},
      update() {},
      dispose() {
        if (disposed) return;
        disposed = true;
        liveRigs--;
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
        onOutfitApply?.(look);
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

function resetCounters() {
  visualCalls = 0;
  liveRigs = 0;
  maxLiveRigs = 0;
  crewDisposeCalls = 0;
  outfitDisposeCalls = 0;
  pending = 0;
  pendingFor = undefined;
  onCreateVisual = undefined;
  blockVisual = undefined;
  onOutfitApply = undefined;
}

const baseLook = () => ({
  ...shopKeeperLook({ id: "goods", planId: "keystone" }, "work"),
  wear: undefined,
});

const lookWithSkin = (skin: string) => ({ ...baseLook(), skin });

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
  resetCounters();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  vi.spyOn(scene, "getFrameId").mockReturnValue(1);
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  const look = baseLook();
  const otherLook = lookWithSkin(
    look.skin === "#CF9782" ? "#8F5B41" : "#CF9782",
  );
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

it("bakes a standing keeper once dressed under the cover, before the first world draw", async () => {
  resetCounters();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  vi.useFakeTimers();
  try {
    pending = 1;
    const keeper = keepers.pose("counter", baseLook());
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
    resetCounters();
    keepers.dispose();
    vi.useRealTimers();
    engine.dispose();
  }
});

it("opens a room with A and B visible while B is being prepared and delivers both dressed (also when a shared caller cancels)", async () => {
  await loadSimplifier();
  resetCounters();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const lookA = lookWithSkin("#CF9782");
  const lookB = lookWithSkin("#8F5B41");
  let pendingB = 1;
  pendingFor = (look) => (look === lookB ? pendingB : 0);
  setScenePeopleWorkerOptions(scene, {
    createWorker: () => {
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
            5,
          );
        },
        terminate() {},
      };
      return w as unknown as Worker;
    },
  });
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  const step = async (n = 8) => {
    for (let i = 0; i < n; i++) {
      frame++;
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
      await vi.advanceTimersByTimeAsync(10);
    }
  };
  vi.useFakeTimers();
  try {
    // B starts as a prewarm with clothes still loading.
    const preB = keepers.prewarm(lookB, undefined, 100);
    await step(2);
    // Room opens synchronously requesting A and B together while B is still loading.
    const poseA = keepers.pose("A", lookA, undefined, false, { priority: 1 });
    const poseB = keepers.pose("B", lookB, undefined, false, { priority: 1 });
    await step(2);
    // B must NOT bake while its clothes are still pending.
    expect(scene.getNodeByName("B")).toBeNull();
    pendingB = 0;
    await step(18);
    await preB;
    const nodeA = await poseA;
    const nodeB = await poseB;
    expect(nodeA?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect(nodeB?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect(visualCalls).toBe(2);

    // Two visible callers sharing one uncached look: if the first cancels, the second still appears dressed.
    const lookC = lookWithSkin("#5C3A28");
    let keepC1 = true;
    const c1 = keepers.pose("C1", lookC, undefined, false, {
      priority: 1,
      wanted: () => keepC1,
    });
    const c2 = keepers.pose("C2", lookC, undefined, false, { priority: 1 });
    await step(1);
    keepC1 = false;
    await step(14);
    expect(await c1).toBeUndefined();
    expect((await c2)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
  } finally {
    resetCounters();
    keepers.dispose();
    setScenePeopleWorkerOptions(scene, undefined);
    vi.useRealTimers();
    engine.dispose();
  }
});

it("does not thrash a prewarm while visible people load and puts a prewarm back at most once", async () => {
  resetCounters();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const lookPre = lookWithSkin("#3D281D");
  const lookV1 = lookWithSkin("#CF9782");
  const lookV2 = lookWithSkin("#8F5B41");
  const lookV3 = lookWithSkin("#A36E54");
  const applies = new Map<unknown, number>();
  onOutfitApply = (look) => applies.set(look, (applies.get(look) ?? 0) + 1);
  let slowV1 = 1;
  let slowPre = 1;
  pendingFor = (look) =>
    look === lookV1 ? slowV1 : look === lookPre ? slowPre : 0;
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
    const preP = keepers.prewarm(lookPre, undefined, 100);
    await step(2);
    expect(applies.get(lookPre)).toBe(1);

    // Two visible people arrive (v1 has a slow file); prewarm yields once and MUST NOT rebuild during v1's file wait.
    const v1P = keepers.pose("v1", lookV1, undefined, false, { priority: 1 });
    const v2P = keepers.pose("v2", lookV2, undefined, false, { priority: 2 });
    await step(6);
    expect(applies.get(lookPre)).toBe(1);
    slowV1 = 0;
    await step(16);
    expect((await v1P)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect((await v2P)?.getChildMeshes()[0]?.isEnabled()).toBe(true);

    // Prewarm resumes once (2nd start); a 3rd visible person interrupts it -> dropped (requeued at most once).
    await step(2);
    expect(applies.get(lookPre)).toBe(2);
    const v3P = keepers.pose("v3", lookV3, undefined, false, { priority: 1 });
    slowPre = 0;
    await step(16);
    expect((await v3P)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    await preP;
    expect(applies.get(lookPre)).toBe(2);
    expect(liveRigs).toBe(0);
  } finally {
    resetCounters();
    keepers.dispose();
    vi.useRealTimers();
    engine.dispose();
  }
});

it("keeps at most one live rig and one worker job at once, dropping the rig before worker wait with seated hair preserved", async () => {
  await loadSimplifier();
  resetCounters();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  let inFlightWorker = 0;
  let maxInFlightWorker = 0;
  let rigCountAtWorkerPost = -1;
  setScenePeopleWorkerOptions(scene, {
    createWorker: () => {
      const w = {
        onmessage: null as ((e: MessageEvent) => void) | null,
        onerror: null as ((e: ErrorEvent) => void) | null,
        onmessageerror: null as ((e: MessageEvent) => void) | null,
        postMessage(msg: { id: number }) {
          inFlightWorker++;
          if (inFlightWorker > maxInFlightWorker)
            maxInFlightWorker = inFlightWorker;
          rigCountAtWorkerPost = liveRigs;
          setTimeout(() => {
            inFlightWorker--;
            w.onmessage?.({
              data: { id: msg.id, kind: "error", message: "retry" },
            } as MessageEvent);
          }, 25);
        },
        terminate() {},
      };
      return w as unknown as Worker;
    },
  });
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
  const skins = [
    "#CF9782",
    "#8F5B41",
    "#5C3A28",
    "#A36E54",
    "#E0B5A0",
    "#6B4431",
  ];
  vi.useFakeTimers();
  try {
    const seatedP = keepers.pose(
      "seated-0",
      lookWithSkin(skins[0]!),
      { kind: "bench", seatHeightM: 0.45 } as never,
      false,
    );
    const others = skins
      .slice(1)
      .map((s, i) => keepers.pose(`p-${i + 1}`, lookWithSkin(s)));
    for (let tick = 0; tick < 80; tick++) {
      frame++;
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
      await vi.advanceTimersByTimeAsync(15);
    }
    const seated = await seatedP;
    const built = await Promise.all(others);
    expect(maxLiveRigs).toBe(1);
    expect(maxInFlightWorker).toBe(1);
    expect(rigCountAtWorkerPost).toBe(0);
    expect(liveRigs).toBe(0);
    expect(seated?.getChildMeshes()[0]?.getTotalVertices()).toBe(48);
    for (const node of built) {
      expect(node?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    }
  } finally {
    resetCounters();
    keepers.dispose();
    setScenePeopleWorkerOptions(scene, undefined);
    vi.useRealTimers();
    engine.dispose();
  }
});

it("recovers from all worker failures one person after another within the per-frame budget", async () => {
  await loadSimplifier();
  type FailureMode = "postThrow" | "onerror" | "errorReply" | "timeout";
  const modes: FailureMode[] = [
    "postThrow",
    "onerror",
    "errorReply",
    "timeout",
  ];
  const skins = ["#CF9782", "#8F5B41", "#5C3A28", "#A36E54"];
  for (const mode of modes) {
    resetCounters();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    let frame = 1;
    vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
    let terminated = 0;
    setScenePeopleWorkerOptions(scene, {
      timeoutMs: 40,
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
    const completionFrames: number[] = [];
    vi.useFakeTimers();
    try {
      const promises = skins.map((skin, idx) =>
        keepers.pose(`p-${mode}-${idx}`, lookWithSkin(skin)).then((node) => {
          completionFrames.push(frame);
          // Spend the current frame's budget so the next person must wait for a later frame.
          chargePeopleBudget(scene, 0, 4);
          return node;
        }),
      );
      for (let tick = 0; tick < 80; tick++) {
        frame++;
        scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
        scene.onAfterRenderObservable.notifyObservers(scene);
        await vi.advanceTimersByTimeAsync(15);
      }
      const nodes = await Promise.all(promises);
      expect(maxLiveRigs).toBe(1);
      for (const node of nodes) {
        expect(node?.getChildMeshes()[0]?.isEnabled()).toBe(true);
      }
      // Strictly one person per frame (never all fallbacks stampeding in one frame).
      expect(new Set(completionFrames).size).toBe(skins.length);
      if (mode !== "errorReply") expect(terminated).toBeGreaterThanOrEqual(1);
    } finally {
      resetCounters();
      keepers.dispose();
      setScenePeopleWorkerOptions(scene, undefined);
      vi.useRealTimers();
      engine.dispose();
    }
  }
});

it("gives both displays of one mannequin a far version after the worker has failed", async () => {
  await loadSimplifier();
  resetCounters();
  onCreateVisual = (scene, root) => {
    CreateSphere("coat", { segments: 40 }, scene).parent = root;
  };
  const engine = new NullEngine(),
    scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  setScenePeopleWorkerOptions(scene, {
    createWorker: () => {
      throw new Error("refused");
    },
  });
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  vi.useFakeTimers();
  try {
    // The worker fails with this one, while the figures wait for their turn.
    const keeper = keepers.pose("keeper", baseLook());
    const figure = { ...baseLook(), figure: true as const },
      both = Promise.all([
        keepers.pose("left", figure),
        keepers.pose("right", figure),
      ]);
    for (let tick = 0; tick < 40; tick++) {
      frame++;
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
      await vi.advanceTimersByTimeAsync(15);
    }
    expect(await keeper).toBeDefined();
    const nodes = await both;
    // One rig for the two of them.
    expect(visualCalls).toBe(2);
    expect(
      nodes.map((node) =>
        node!.getChildMeshes<Mesh>().some((mesh) => !!farOfJoined(mesh)),
      ),
    ).toEqual([true, true]);
  } finally {
    resetCounters();
    keepers.dispose();
    setScenePeopleWorkerOptions(scene, undefined);
    vi.useRealTimers();
    engine.dispose();
  }
});

it("disposes everything when the tab hides mid-build, leaves nothing alive while hidden, and dresses everyone after return", async () => {
  await loadSimplifier();
  resetCounters();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);

  const prevDoc = globalThis.document;
  const visListeners = new Set<() => void>();
  const fakeDoc = {
    hidden: false,
    addEventListener: (ev: string, fn: () => void) => {
      if (ev === "visibilitychange") visListeners.add(fn);
    },
    removeEventListener: (ev: string, fn: () => void) => {
      if (ev === "visibilitychange") visListeners.delete(fn);
    },
  };
  (globalThis as { document?: unknown }).document = fakeDoc;
  const setHidden = (hidden: boolean) => {
    fakeDoc.hidden = hidden;
    for (const fn of [...visListeners]) fn();
  };

  let workerPending = 0;
  setScenePeopleWorkerOptions(scene, {
    createWorker: () => {
      const w = {
        onmessage: null as ((e: MessageEvent) => void) | null,
        onerror: null as ((e: ErrorEvent) => void) | null,
        onmessageerror: null as ((e: MessageEvent) => void) | null,
        postMessage(msg: { id: number }) {
          workerPending++;
          setTimeout(() => {
            workerPending--;
            w.onmessage?.({
              data: { id: msg.id, kind: "error", message: "fallback" },
            } as MessageEvent);
          }, 50);
        },
        terminate() {},
      };
      return w as unknown as Worker;
    },
  });

  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  const step = async (n = 6) => {
    for (let i = 0; i < n; i++) {
      frame++;
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
      await vi.advanceTimersByTimeAsync(15);
    }
  };
  vi.useFakeTimers();
  try {
    pending = 1;
    let keepP2 = true;
    const p1 = keepers.pose("p1", lookWithSkin("#CF9782"), undefined, false, {
      priority: 1,
    });
    const p2 = keepers.pose("p2", lookWithSkin("#8F5B41"), undefined, false, {
      priority: 2,
      wanted: () => keepP2,
    });
    const p3 = keepers.pose("p3", lookWithSkin("#5C3A28"), undefined, false, {
      priority: 3,
    });
    await step(2);
    expect(liveRigs).toBe(1);

    // Tab hides mid-build: active rig must dispose at once and stay at 0 while hidden.
    setHidden(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(liveRigs).toBe(0);
    expect(scene.getMeshByName("fitting")).toBeNull();
    // p2 leaves while hidden; must not be built when the tab returns.
    keepP2 = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(liveRigs).toBe(0);
    expect(workerPending).toBe(0);

    // Return to tab: p1 and p3 appear dressed, p2 resolves undefined.
    pending = 0;
    setHidden(false);
    await step(40);
    expect((await p1)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect(await p2).toBeUndefined();
    expect((await p3)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect(liveRigs).toBe(0);

    // Also verify awake() frees fitted rig in catch when livingBodyAsync throws.
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const beforeOutfit = outfitDisposeCalls;
    const beforeCrew = crewDisposeCalls;
    const wakeP = keepers.wake(lookWithSkin("#A36E54"), () => true);
    await step(10);
    expect(await wakeP).toBeUndefined();
    expect(outfitDisposeCalls).toBe(beforeOutfit + 1);
    expect(crewDisposeCalls).toBe(beforeCrew + 1);
    expect(liveRigs).toBe(0);
    warnSpy.mockRestore();

    keepers.dispose();
    expect(visListeners.size).toBe(0);
    expect(outfitCacheFor(scene)?.stats().bytes ?? 0).toBe(0);
  } finally {
    resetCounters();
    (globalThis as { document?: unknown }).document = prevDoc;
    keepers.dispose();
    setScenePeopleWorkerOptions(scene, undefined);
    vi.useRealTimers();
    engine.dispose();
  }
});

it("leaves no observers, cache entries or live workers behind after 3 station visits on one scene", async () => {
  await loadSimplifier();
  resetCounters();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const look = baseLook();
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
    resetCounters();
    lit.dispose();
    glow.dispose();
    setScenePeopleWorkerOptions(scene, undefined);
    vi.useRealTimers();
    engine.dispose();
  }
});

it("requeues when a visible caller leaves and another rejoins before the microtask", async () => {
  resetCounters();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const look = baseLook();
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  vi.useFakeTimers();
  try {
    pending = 1;
    let keepFirst = true;
    const firstP = keepers.pose("first", look, undefined, false, {
      priority: 1,
      wanted: () => keepFirst,
    });
    await vi.advanceTimersByTimeAsync(0);
    scene.onAfterRenderObservable.notifyObservers(scene);
    expect(liveRigs).toBe(1);

    // First caller leaves -> dressed() stops synchronously on the render tick;
    // before the microtask settles fit(), a second visible caller joins the same tracker.
    keepFirst = false;
    scene.onAfterRenderObservable.notifyObservers(scene);
    const secondP = keepers.pose("second", look, undefined, false, {
      priority: 1,
    });
    pending = 0;
    for (let i = 0; i < 12; i++) {
      frame++;
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(await firstP).toBeUndefined();
    expect((await secondP)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect(liveRigs).toBe(0);
  } finally {
    resetCounters();
    keepers.dispose();
    vi.useRealTimers();
    engine.dispose();
  }
});

it("requeues when a yielding prewarm becomes visible before the microtask", async () => {
  resetCounters();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const lookA = lookWithSkin("#CF9782");
  const lookB = lookWithSkin("#8F5B41");
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  vi.useFakeTimers();
  try {
    pending = 1;
    const preB = keepers.prewarm(lookB, undefined, 100);
    await vi.advanceTimersByTimeAsync(0);
    scene.onAfterRenderObservable.notifyObservers(scene);
    expect(liveRigs).toBe(1);

    // A becomes visible -> render tick makes prewarm(B) yield synchronously in dressed();
    // before the microtask settles fit(), B itself becomes visible too.
    const poseA = keepers.pose("A", lookA, undefined, false, { priority: 1 });
    scene.onAfterRenderObservable.notifyObservers(scene);
    const poseB = keepers.pose("B", lookB, undefined, false, { priority: 1 });
    pending = 0;
    for (let i = 0; i < 20; i++) {
      frame++;
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
      await vi.advanceTimersByTimeAsync(10);
    }
    await preB;
    expect((await poseA)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect((await poseB)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    expect(liveRigs).toBe(0);
  } finally {
    resetCounters();
    keepers.dispose();
    vi.useRealTimers();
    engine.dispose();
  }
});

it("times out a hanging file inside the slot so the next person still stands", async () => {
  resetCounters();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  let frame = 1;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const lookStuck = lookWithSkin("#CF9782");
  const lookNext = lookWithSkin("#8F5B41");
  const keepers = createShopKeepers(scene, {
    lit: new PBRMaterial("lit", scene),
    glow: new PBRMaterial("glow", scene),
  });
  vi.useFakeTimers();
  try {
    // 1. Base crew file never answers for the first attempt; after 10 s timeout it
    //    requeues to the back once and the next person stands immediately.
    let blockCalls = 0;
    blockVisual = () => {
      blockCalls++;
      if (blockCalls === 1 || blockCalls === 3) {
        return new Promise<void>(() => {});
      }
      return undefined;
    };
    const stuckP = keepers.pose("stuck-crew", lookStuck, undefined, false, {
      priority: 1,
    });
    const nextP = keepers.pose("next-person", lookNext, undefined, false, {
      priority: 2,
    });
    await vi.advanceTimersByTimeAsync(10_050);
    for (let i = 0; i < 10; i++) {
      frame++;
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
      await vi.advanceTimersByTimeAsync(10);
    }
    // Second person stands even while first person's file never answered.
    expect((await nextP)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    // First person retries once and drops after its second 10 s timeout.
    await vi.advanceTimersByTimeAsync(10_050);
    expect(await stuckP).toBeUndefined();
    expect(liveRigs).toBe(0);

    // 2. Outfit file never answers (`pending = 1` forever): next person still stands.
    blockVisual = undefined;
    const lookStuckOutfit = lookWithSkin("#5C3A28");
    const lookOkOutfit = lookWithSkin("#A36E54");
    pendingFor = (look) => (look === lookStuckOutfit ? 1 : 0);
    const stuckOutfitP = keepers.pose(
      "stuck-outfit",
      lookStuckOutfit,
      undefined,
      false,
      { priority: 1 },
    );
    const okOutfitP = keepers.pose(
      "ok-outfit",
      lookOkOutfit,
      undefined,
      false,
      { priority: 2 },
    );
    await vi.advanceTimersByTimeAsync(10_050);
    for (let i = 0; i < 10; i++) {
      frame++;
      scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
      scene.onAfterRenderObservable.notifyObservers(scene);
      await vi.advanceTimersByTimeAsync(10);
    }
    expect((await okOutfitP)?.getChildMeshes()[0]?.isEnabled()).toBe(true);
    await vi.advanceTimersByTimeAsync(10_050);
    expect(await stuckOutfitP).toBeUndefined();
    expect(liveRigs).toBe(0);
  } finally {
    resetCounters();
    keepers.dispose();
    vi.useRealTimers();
    engine.dispose();
  }
});
