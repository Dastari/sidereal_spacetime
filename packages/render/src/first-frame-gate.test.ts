import { expect, it, vi } from "vitest";
import {
  createEntryGate,
  createFirstFrameDrain,
  createFirstFrameGate,
  createFirstViewPipelineLatch,
  FIRST_FRAME_PATIENCE_MS,
  pausePartialDraws,
  shouldRearmEntryGate,
  stepPrepareEva,
  unreadyParts,
} from "./first-frame-gate";

/** Calls the gate ten times a second; the time at which it opens. */
function run(
  gate: ReturnType<typeof createFirstFrameGate>,
  from: number,
  to: number,
) {
  for (let t = from; t <= to; t += 100) if (gate.open(t)) return t;
}

it("opens at once when everything is ready", () => {
  const gate = createFirstFrameGate({ isReady: () => true });
  expect(gate.open(0)).toBe(true);
});

it("waits for a part, but not for ever, and names it", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const gate = createFirstFrameGate({ isReady: () => false }, 1000, () => [
    "arena-board",
  ]);
  expect(run(gate, 50_000, 50_900)).toBeUndefined();
  expect(warn).not.toHaveBeenCalled();
  expect(gate.open(51_000)).toBe(true);
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/: arena-board$/));
  warn.mockRestore();
});

it("is patient as long as parts get ready, and tells how many are", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  let left = 5;
  const gate = createFirstFrameGate({ isReady: () => false }, 1000, () =>
    Array.from({ length: left }, (_, i) => `part-${i}`),
  );
  expect(gate.waiting(0)).toMatchObject({ part: 0 });
  for (let t = 0; t < 3000; t += 100) {
    if (t % 600 === 0 && t) left--;
    expect(gate.open(t)).toBe(false);
  }
  expect(gate.waiting(3000)).toEqual({ parts: ["part-0"], part: 0.8 });
  expect(run(gate, 3000, 9000)).toBeLessThan(4000);
  warn.mockRestore();
});

it("does not blame a part for one long frame, but still opens at the absolute 20 s limit", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const gate = createFirstFrameGate({ isReady: () => false }, 5000, () => [
    "hull",
  ]);
  expect(gate.open(0)).toBe(false);
  // One 10 s shader-compile frame exceeds 5 s patience but stays under the 20 s absolute cap.
  expect(gate.open(10_000)).toBe(false);
  expect(warn).not.toHaveBeenCalled();
  // By 20 s of wall clock from the first drawable moment, the gate opens unconditionally.
  expect(gate.open(20_000)).toBe(true);
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/: hull$/));
  warn.mockRestore();
});

it("enforces the absolute 20 s wall-clock limit even when parts make progress or frames take 2 s", () => {
  for (const stepMs of [100, 2000]) {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let stationPending = true;
    const gate = createFirstFrameGate({ isReady: () => false }, 20_000, () =>
      stationPending ? ["crew", "station"] : ["crew"],
    );
    let openedAt: number | undefined;
    for (let t = 0; t <= 30_000; t += stepMs) {
      if (t >= 18_000) stationPending = false;
      if (gate.open(t)) {
        openedAt = t;
        break;
      }
    }
    expect(openedAt).toBe(20_000);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/: crew$/));
    warn.mockRestore();
  }
});

it("names files and shaders when no mesh waits", () => {
  const mesh = (name: string, ready: boolean) => ({
    name,
    subMeshes: [{}],
    isReady: () => ready,
  });
  const scene = {
    meshes: [mesh("hull", true), mesh("sign", false), mesh("sign", false)],
    getWaitingItemsCount: () => 2,
    getEngine: () => ({ areAllEffectsReady: () => false }),
  };
  expect(unreadyParts(scene as never)).toEqual(["sign", "files", "shaders"]);
});

it("draws through a stalled file and immediately after the last upload", () => {
  const pause = pausePartialDraws();
  expect(pause(500, true)).toBe(true);
  expect(pause(650, true)).toBe(true);
  expect(pause(700, true)).toBe(false);
  expect(pause(716, true)).toBe(true);
  expect(pause(732, false)).toBe(false);
  expect(pause(750, false)).toBe(false);
});

it("waits for extra readiness (such as WebGPU pipelines) with honest progress and patience fallback", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  let pipelinesReady = false;
  let remaining = ["hull", "crew"];
  const gate = createFirstFrameGate(
    { isReady: () => true },
    1000,
    () => remaining,
    () => pipelinesReady,
  );
  expect(gate.open(0)).toBe(false);
  expect(gate.waiting(0)).toEqual({ parts: ["hull", "crew"], part: 0 });
  remaining = ["crew"];
  expect(gate.open(600)).toBe(false);
  expect(gate.waiting(600)).toEqual({ parts: ["crew"], part: 0.5 });
  pipelinesReady = true;
  expect(gate.open(700)).toBe(true);
  expect(warn).not.toHaveBeenCalled();

  const stuck = createFirstFrameGate(
    { isReady: () => true },
    1000,
    () => ["pipelines"],
    () => false,
  );
  expect(run(stuck, 10_000, 10_900)).toBeUndefined();
  expect(stuck.open(11_000)).toBe(true);
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/: pipelines$/));
  warn.mockRestore();
});

it("invalidates the first-view pipeline latch on target revision change, unready target, or pending AA", () => {
  const latch = createFirstViewPipelineLatch();

  // Latch ready on target revision 1, with next-view pipelines still pending.
  expect(
    latch.update({
      pendingAA: false,
      targetReady: true,
      targetRevision: 1,
      enqueued: true,
      sceneReady: true,
      firstViewPending: 0,
    }),
  ).toBe(true);
  // Starts the 2500 ms next-view window at t=1000.
  expect(
    latch.canOpen({
      nowMs: 1000,
      pendingAA: false,
      targetReady: true,
      targetRevision: 1,
      firstViewPending: 0,
      nextViewPending: 4,
      nextViewBudgetMs: 2500,
    }),
  ).toBe(false);

  // Target invalidates (revision 1 -> 2) during the next-view window: must refuse to open
  // even past the original 2500 ms budget until re-prepared on revision 2.
  expect(
    latch.canOpen({
      nowMs: 4000,
      pendingAA: false,
      targetReady: true,
      targetRevision: 2,
      firstViewPending: 0,
      nextViewPending: 0,
      nextViewBudgetMs: 2500,
    }),
  ).toBe(false);
  expect(latch.isReady(2, false, true)).toBe(false);

  // Re-prepare on revision 2; pending AA must invalidate immediately.
  expect(
    latch.update({
      pendingAA: false,
      targetReady: true,
      targetRevision: 2,
      enqueued: true,
      sceneReady: true,
      firstViewPending: 0,
    }),
  ).toBe(true);
  expect(
    latch.canOpen({
      nowMs: 4100,
      pendingAA: true,
      targetReady: true,
      targetRevision: 2,
      firstViewPending: 0,
      nextViewPending: 0,
      nextViewBudgetMs: 2500,
    }),
  ).toBe(false);
  // Once invalidated by pending AA, even after AA settles, must wait for update() on current target.
  expect(
    latch.canOpen({
      nowMs: 4200,
      pendingAA: false,
      targetReady: true,
      targetRevision: 2,
      firstViewPending: 0,
      nextViewPending: 0,
      nextViewBudgetMs: 2500,
    }),
  ).toBe(false);

  // Target ready and updated on revision 2 -> opens cleanly when next-view finishes or budget elapses.
  expect(
    latch.update({
      pendingAA: false,
      targetReady: true,
      targetRevision: 2,
      enqueued: true,
      sceneReady: true,
      firstViewPending: 0,
    }),
  ).toBe(true);
  expect(
    latch.canOpen({
      nowMs: 4300,
      pendingAA: false,
      targetReady: true,
      targetRevision: 2,
      firstViewPending: 0,
      nextViewPending: 2,
      nextViewBudgetMs: 2500,
    }),
  ).toBe(false);
  expect(
    latch.canOpen({
      nowMs: 6800,
      pendingAA: false,
      targetReady: true,
      targetRevision: 2,
      firstViewPending: 0,
      nextViewPending: 2,
      nextViewBudgetMs: 2500,
    }),
  ).toBe(true);
});

it("waits 60 s on the character roster without patience, warnings, or first-view tags, then prepares and opens once at ENTER", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  let suspended = true;
  let vesselRequested = false;
  let vesselPresented = false;
  let awaitingInterior = false;
  let firstViewPending = 0;
  let enqueuedTags = 0;
  let openedCount = 0;
  const targetRev = 1;

  const entry = createEntryGate({
    scene: { isReady: () => true },
    patienceMs: 20_000,
    unready: () => {
      const parts: string[] = [];
      if (awaitingInterior || (vesselRequested && !vesselPresented))
        parts.push("vessel");
      if (firstViewPending > 0) parts.push("deck-mesh");
      else if (!entry.latch.isReady(targetRev, false, true))
        parts.push("pipelines");
      return parts;
    },
    extraReady: (nowMs) => {
      if (awaitingInterior || (vesselRequested && !vesselPresented))
        return false;
      return entry.latch.canOpen({
        nowMs,
        pendingAA: false,
        targetReady: true,
        targetRevision: targetRev,
        firstViewPending,
        nextViewPending: 0,
        nextViewBudgetMs: 2500,
      });
    },
  });

  const stepTick = (nowMs: number) => {
    if (!entry.armed) return false;
    if (suspended) {
      entry.suspend();
      return false;
    }
    entry.begin(nowMs);
    const viewReady =
      !awaitingInterior && (!vesselRequested || vesselPresented);
    if (viewReady) {
      enqueuedTags++;
      entry.markEnqueued();
      entry.latch.update({
        pendingAA: false,
        targetReady: true,
        targetRevision: targetRev,
        enqueued: entry.enqueued,
        sceneReady: true,
        firstViewPending,
      });
    } else {
      entry.latch.invalidate();
    }
    if (entry.open(nowMs)) {
      openedCount++;
      return true;
    }
    return false;
  };

  // Sit on the character roster for 60 full seconds (3x patience).
  for (let t = 0; t < 60_000; t += 100) {
    expect(stepTick(t)).toBe(false);
  }
  expect(entry.armed).toBe(true);
  expect(entry.enteredAt()).toBeUndefined();
  expect(enqueuedTags).toBe(0);
  expect(openedCount).toBe(0);
  expect(warn).not.toHaveBeenCalled();

  // Press ENTER at 60 s: ship is requested via setVessel, initially still loading.
  suspended = false;
  vesselRequested = true;
  awaitingInterior = true;
  expect(stepTick(60_000)).toBe(false);
  expect(entry.enteredAt()).toBe(60_000);
  expect(enqueuedTags).toBe(0);

  // Vessel installs and presents at 61 s; first-view pipelines enqueue and compile until 62 s.
  awaitingInterior = false;
  vesselPresented = true;
  firstViewPending = 3;
  expect(stepTick(61_000)).toBe(false);
  expect(enqueuedTags).toBe(1);
  expect(openedCount).toBe(0);

  firstViewPending = 0;
  expect(stepTick(62_000)).toBe(true);
  expect(openedCount).toBe(1);
  expect(entry.armed).toBe(false);
  // Subsequent ticks do not re-open.
  expect(stepTick(62_100)).toBe(false);
  expect(openedCount).toBe(1);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});

it("handles immediate ENTER, second character re-arm, world without a ship (suit/station/hangar), and post-ENTER patience", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  let vesselRequested = false;
  let vesselPresented = false;
  let stationSettled = true;
  let stationsReady = true;
  let firstViewPending = 0;
  const targetRev = 1;

  const entry = createEntryGate({
    scene: { isReady: () => true },
    patienceMs: 2_000,
    unready: () => {
      const parts: string[] = [];
      if (vesselRequested && !vesselPresented) parts.push("vessel");
      if (!stationSettled || !stationsReady) parts.push("station");
      if (firstViewPending > 0) parts.push("pipelines");
      return parts;
    },
    extraReady: (nowMs) =>
      (!vesselRequested || vesselPresented) &&
      stationSettled &&
      stationsReady &&
      entry.latch.canOpen({
        nowMs,
        pendingAA: false,
        targetReady: true,
        targetRevision: targetRev,
        firstViewPending,
        nextViewPending: 0,
        nextViewBudgetMs: 2500,
      }),
  });

  const latchAndOpen = (nowMs: number) => {
    entry.begin(nowMs);
    if (
      (!vesselRequested || vesselPresented) &&
      stationSettled &&
      stationsReady
    ) {
      entry.markEnqueued();
      entry.latch.update({
        pendingAA: false,
        targetReady: true,
        targetRevision: targetRev,
        enqueued: entry.enqueued,
        sceneReady: true,
        firstViewPending,
      });
    } else {
      entry.latch.invalidate();
    }
    return entry.open(nowMs);
  };

  // 1. Immediate ENTER in a suit (no ship, no station): opens immediately once pipelines finish.
  expect(latchAndOpen(100)).toBe(true);
  expect(entry.armed).toBe(false);

  // 2. Second character enters onto a station behind cover: re-arm waits for station + pipelines.
  entry.rearm();
  expect(entry.armed).toBe(true);
  expect(entry.enteredAt()).toBeUndefined();
  vesselRequested = true;
  vesselPresented = false;
  stationSettled = false;
  stationsReady = false;
  expect(latchAndOpen(5_000)).toBe(false);
  expect(entry.enteredAt()).toBe(5_000);
  vesselPresented = true;
  stationSettled = true;
  expect(latchAndOpen(5_200)).toBe(false); // still waiting on parallel stationsReady
  stationsReady = true;
  expect(latchAndOpen(5_400)).toBe(true);
  expect(warn).not.toHaveBeenCalled();

  // 3. New vessel in a hangar stalls after ENTER: patience still starts at ENTER and opens the gate.
  entry.rearm();
  vesselRequested = true;
  vesselPresented = false;
  firstViewPending = 1;
  // Roster wait before ENTER does not consume patience.
  entry.suspend();
  expect(entry.enteredAt()).toBeUndefined();
  for (let t = 10_000; t < 11_900; t += 100) {
    expect(latchAndOpen(t)).toBe(false);
  }
  expect(warn).not.toHaveBeenCalled();
  expect(latchAndOpen(12_000)).toBe(true);
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
});

it("never re-arms first-frame loading during live play place changes without a cover, and preserves live draws and onDeckShown", () => {
  const midPlayScenarios = [
    {
      name: "docked ship to station through lock (no old picture)",
      fromAhead: false,
      cachedEvaReturn: false,
      sameVesselRebuild: false,
      nextDeck: "station-1",
    },
    {
      name: "docked station back to ship through lock",
      fromAhead: true,
      cachedEvaReturn: false,
      sameVesselRebuild: false,
      nextDeck: "ship-1",
    },
    {
      name: "stepping out of an airlock into EVA",
      fromAhead: false,
      cachedEvaReturn: false,
      sameVesselRebuild: false,
      nextDeck: undefined,
    },
    {
      name: "returning from EVA without the parked copy",
      fromAhead: false,
      cachedEvaReturn: false,
      sameVesselRebuild: false,
      nextDeck: "ship-1",
    },
    {
      name: "waking up in the clinic after death",
      fromAhead: false,
      cachedEvaReturn: false,
      sameVesselRebuild: false,
      nextDeck: "station-clinic",
    },
    {
      name: "taking the lift to a landing pad or hangar",
      fromAhead: false,
      cachedEvaReturn: false,
      sameVesselRebuild: false,
      nextDeck: "hangar-1",
    },
    {
      name: "arriving by jump",
      fromAhead: false,
      cachedEvaReturn: false,
      sameVesselRebuild: false,
      nextDeck: "ship-1",
    },
  ];

  for (const scenario of midPlayScenarios) {
    let firstFrame = false;
    let heldDraws = 0;
    let sceneDraws = 0;
    const shownDecks: string[] = [];

    if (
      shouldRearmEntryGate({
        firstFrame,
        coverShown: false,
        sameVesselRebuild: scenario.sameVesselRebuild,
        fromAhead: scenario.fromAhead,
        cachedEvaReturn: scenario.cachedEvaReturn,
      })
    ) {
      firstFrame = true;
    }

    // Simulate the very next render tick after vessel installation.
    const holdFirstWebGPUDraw = firstFrame;
    if (holdFirstWebGPUDraw) heldDraws++;
    else sceneDraws++;
    if (!firstFrame && scenario.nextDeck) shownDecks.push(scenario.nextDeck);

    expect(firstFrame, scenario.name).toBe(false);
    expect(heldDraws, scenario.name).toBe(0);
    expect(sceneDraws, scenario.name).toBe(1);
    expect(shownDecks, scenario.name).toEqual(
      scenario.nextDeck ? [scenario.nextDeck] : [],
    );
  }

  // Only an explicit App cover (character roster / switch or loading cover) re-arms,
  // and still skips same-vessel rebuilds, cached EVA returns, and preloaded hatch swaps.
  expect(
    shouldRearmEntryGate({
      firstFrame: false,
      coverShown: true,
      sameVesselRebuild: false,
      fromAhead: false,
      cachedEvaReturn: false,
    }),
  ).toBe(true);
  expect(
    shouldRearmEntryGate({
      firstFrame: false,
      coverShown: true,
      sameVesselRebuild: true,
      fromAhead: false,
      cachedEvaReturn: false,
    }),
  ).toBe(false);
  expect(
    shouldRearmEntryGate({
      firstFrame: false,
      coverShown: true,
      sameVesselRebuild: false,
      fromAhead: true,
      cachedEvaReturn: false,
    }),
  ).toBe(false);
  expect(
    shouldRearmEntryGate({
      firstFrame: false,
      coverShown: true,
      sameVesselRebuild: false,
      fromAhead: false,
      cachedEvaReturn: true,
    }),
  ).toBe(false);
});

it("bounds interior suit preparation under the shared 2.5 s next-view limit and skips it outside", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const scene = { isReady: () => true };
  let prepareEva = true;
  let interior = true;
  const entry = createEntryGate({
    scene,
    patienceMs: 20_000,
    unready: () => (prepareEva && interior ? ["suit"] : []),
    extraReady: (nowMs) =>
      entry.latch.canOpen({
        nowMs,
        pendingAA: false,
        targetReady: true,
        targetRevision: 1,
        firstViewPending: 0,
        nextViewPending: prepareEva && interior ? 1 : 0,
        nextViewBudgetMs: 2500,
      }),
  });

  entry.begin(1000);
  entry.markEnqueued();
  entry.latch.update({
    pendingAA: false,
    targetReady: true,
    targetRevision: 1,
    enqueued: true,
    sceneReady: true,
    firstViewPending: 0,
  });

  // Inside with slow/failing suit prep: waits while within 2.5 s next-view budget,
  // then opens at +2500 ms without tripping the 20 s patience warning.
  expect(entry.open(1000)).toBe(false);
  expect(entry.open(3499)).toBe(false);
  expect(entry.open(3500)).toBe(true);
  expect(warn).not.toHaveBeenCalled();

  // Outside (!interior): prepareEva does not hold the gate at all.
  entry.rearm();
  interior = false;
  entry.begin(5000);
  entry.markEnqueued();
  entry.latch.update({
    pendingAA: false,
    targetReady: true,
    targetRevision: 1,
    enqueued: true,
    sceneReady: true,
    firstViewPending: 0,
  });
  expect(entry.open(5000)).toBe(true);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});

it("clears prepareEva on suit/space entry and after cover open so roof lamps strip back on deck", () => {
  const suitUp = vi.fn(() => false);

  // Entering in EVA or space (!interior) clears prepareEva without waiting for suitUp.
  expect(
    stepPrepareEva({
      prepareEva: true,
      firstFrame: true,
      interior: false,
      initialStateApplied: true,
      crewPending: false,
      viewReady: true,
      webgpuPrewarm: true,
      hasSuitMeshes: true,
      suitUp,
    }),
  ).toBe(false);
  expect(suitUp).not.toHaveBeenCalled();

  // Entering indoors runs suitUp until it reports done.
  expect(
    stepPrepareEva({
      prepareEva: true,
      firstFrame: true,
      interior: true,
      initialStateApplied: true,
      crewPending: false,
      viewReady: true,
      webgpuPrewarm: true,
      hasSuitMeshes: true,
      suitUp,
    }),
  ).toBe(true);
  expect(suitUp).toHaveBeenCalledTimes(1);

  suitUp.mockReturnValueOnce(true);
  expect(
    stepPrepareEva({
      prepareEva: true,
      firstFrame: true,
      interior: true,
      initialStateApplied: true,
      crewPending: false,
      viewReady: true,
      webgpuPrewarm: true,
      hasSuitMeshes: true,
      suitUp,
    }),
  ).toBe(false);

  // Once the first frame opens (even via timeout), prepareEva is always false.
  expect(
    stepPrepareEva({
      prepareEva: true,
      firstFrame: false,
      interior: true,
      initialStateApplied: true,
      crewPending: true,
      viewReady: false,
      webgpuPrewarm: true,
      hasSuitMeshes: true,
      suitUp,
    }),
  ).toBe(false);
});

it("keeps the cover until frame-1 GPU work drains and the first full CanvasUI upload completes (order)", async () => {
  // WebGPU: onSubmittedWorkDone must finish AND first full interface upload must complete
  // before ready() releases the cover (and flushInterface runs only after GPU drain).
  const events: string[] = [];
  let resolveGpu!: () => void;
  let fullUploaded = false;
  const webgpuDrain = createFirstFrameDrain({
    engine: {
      isWebGPU: true,
      _device: {
        queue: {
          onSubmittedWorkDone: () =>
            new Promise<void>((resolve) => {
              resolveGpu = () => {
                events.push("gpu-done");
                resolve();
              };
            }),
        },
      },
    },
    interfaceReady: () => fullUploaded,
    flushInterface: () => {
      events.push("canvas-ui-send");
      fullUploaded = true;
    },
  });

  webgpuDrain.begin(1000, 1000);
  expect(webgpuDrain.active).toBe(true);
  expect(webgpuDrain.ready(1016)).toBe(false);
  expect(events).toEqual([]);

  resolveGpu();
  await Promise.resolve();
  await Promise.resolve();

  expect(webgpuDrain.ready(1032)).toBe(true);
  events.push("onReady");
  expect(events).toEqual(["gpu-done", "canvas-ui-send", "onReady"]);
  expect(webgpuDrain.active).toBe(false);
  webgpuDrain.dispose();

  // WebGL2: fenceSync + flush + non-blocking clientWaitSync holds until signaled
  // even if the interface already uploaded during frame 1, and deletes the sync object.
  const syncToken = {} as WebGLSync;
  let glStatus = 0x911d; // TIMEOUT_EXPIRED
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    ALREADY_SIGNALED: 0x911a,
    CONDITION_SATISFIED: 0x911c,
    WAIT_FAILED: 0x911d + 1,
    fenceSync: vi.fn(() => syncToken),
    clientWaitSync: vi.fn(() => glStatus),
    deleteSync: vi.fn(),
    flush: vi.fn(),
    isContextLost: () => false,
  };
  let glUiUploaded = true;
  const webglDrain = createFirstFrameDrain({
    engine: { isWebGPU: false, _gl: gl },
    interfaceReady: () => glUiUploaded,
  });

  webglDrain.begin(2000, 2000);
  expect(gl.fenceSync).toHaveBeenCalledWith(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  expect(gl.flush).toHaveBeenCalledTimes(1);
  expect(webglDrain.ready(2016)).toBe(false);
  expect(gl.deleteSync).not.toHaveBeenCalled();

  glUiUploaded = false;
  glStatus = gl.CONDITION_SATISFIED;
  // GPU is now drained, but interface still not uploaded -> cover stays up.
  expect(webglDrain.ready(2032)).toBe(false);
  expect(gl.deleteSync).toHaveBeenCalledWith(syncToken);

  glUiUploaded = true;
  expect(webglDrain.ready(2048)).toBe(true);
  webglDrain.dispose();
});

it("enforces the shared 20 s opening limit and never blocks on lost device or hidden tab", async () => {
  // 1. Existing 20 s limit from enteredAt still wins when GPU work never resolves.
  const syncToken = {} as WebGLSync;
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    ALREADY_SIGNALED: 0x911a,
    CONDITION_SATISFIED: 0x911c,
    WAIT_FAILED: 0x911e,
    fenceSync: vi.fn(() => syncToken),
    clientWaitSync: vi.fn(() => 0x911d),
    deleteSync: vi.fn(),
    flush: vi.fn(),
    isContextLost: () => false,
  };
  const bounded = createFirstFrameDrain({
    engine: { isWebGPU: false, _gl: gl },
    interfaceReady: () => false,
  });
  // Suppose entryGate already spent 18 s before frame 1 was submitted.
  const enteredAt = 5000;
  bounded.begin(enteredAt + 18_000, enteredAt);
  expect(bounded.ready(enteredAt + FIRST_FRAME_PATIENCE_MS - 1)).toBe(false);
  expect(bounded.ready(enteredAt + FIRST_FRAME_PATIENCE_MS)).toBe(true);
  expect(gl.deleteSync).toHaveBeenCalledWith(syncToken);
  bounded.dispose();

  // 2. Lost WebGPU device releases immediately without hanging.
  let loseDevice!: () => void;
  const lostDrain = createFirstFrameDrain({
    engine: {
      isWebGPU: true,
      _device: {
        queue: { onSubmittedWorkDone: () => new Promise<void>(() => {}) },
        lost: new Promise<void>((resolve) => {
          loseDevice = resolve;
        }),
      },
    },
    interfaceReady: () => false,
  });
  lostDrain.begin(1000, 1000);
  expect(lostDrain.ready(1016)).toBe(false);
  loseDevice();
  await Promise.resolve();
  expect(lostDrain.ready(1032)).toBe(true);
  lostDrain.dispose();

  // 3. Hidden tab never blocks on throttled background frames.
  let hidden = false;
  const hiddenDrain = createFirstFrameDrain({
    engine: {
      isWebGPU: true,
      _device: {
        queue: { onSubmittedWorkDone: () => new Promise<void>(() => {}) },
      },
    },
    interfaceReady: () => false,
    isHidden: () => hidden,
  });
  hiddenDrain.begin(1000, 1000);
  expect(hiddenDrain.ready(1016)).toBe(false);
  hidden = true;
  expect(hiddenDrain.ready(1032)).toBe(true);
  hiddenDrain.dispose();
});
