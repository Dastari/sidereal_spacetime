import { expect, it, vi } from "vitest";
import {
  createFirstFrameGate,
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
