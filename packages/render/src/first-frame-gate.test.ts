import { expect, it, vi } from "vitest";
import {
  createFirstFrameGate,
  createFirstViewPipelineLatch,
  pausePartialDraws,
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

it("does not blame a part for one long frame", () => {
  const gate = createFirstFrameGate({ isReady: () => false }, 5000, () => [
    "hull",
  ]);
  expect(gate.open(0)).toBe(false);
  // A shader compiler held the page for twenty seconds.
  expect(gate.open(20_000)).toBe(false);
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
