import { afterEach, expect, it, vi } from "vitest";
import { createPlanetBuildScheduler } from "./planet-build-scheduler";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("admits one upload continuation per frame across competing bodies and releases cancellation", async () => {
  const callbacks: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    callbacks.push(cb);
    return callbacks.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const scheduler = createPlanetBuildScheduler(),
    done: number[] = [];
  const a = scheduler.next().then(() => done.push(1)),
    b = scheduler.next().then(() => done.push(2));
  expect(callbacks.length).toBe(1);
  callbacks.shift()!(0);
  await a;
  expect(done).toEqual([1]);
  expect(callbacks.length).toBe(1);
  callbacks.shift()!(16);
  await b;
  expect(done).toEqual([1, 2]);
  const c = scheduler.next();
  scheduler.dispose();
  await c;
  vi.unstubAllGlobals();
});

it("runs higher-priority continuations first with FIFO ordering within equal priority", async () => {
  const callbacks: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    callbacks.push(cb);
    return callbacks.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const scheduler = createPlanetBuildScheduler();
  const order: string[] = [];

  const low1 = scheduler.next({ priority: 1 }).then(() => order.push("low1"));
  const low2 = scheduler.next({ priority: 1 }).then(() => order.push("low2"));
  const high1 = scheduler
    .next({ priority: 10 })
    .then(() => order.push("high1"));
  const high2 = scheduler
    .next({ priority: 10 })
    .then(() => order.push("high2"));
  const mid = scheduler.next({ priority: 5 }).then(() => order.push("mid"));

  for (let i = 0; i < 5; i++) {
    callbacks.shift()!(i * 16);
    await Promise.resolve();
  }
  await Promise.all([low1, low2, high1, high2, mid]);
  expect(order).toEqual(["high1", "high2", "mid", "low1", "low2"]);
  scheduler.dispose();
});

it("evicts cancelled continuations immediately via AbortSignal or cancel handle without burning frames", async () => {
  const callbacks: FrameRequestCallback[] = [];
  const cancelRaf = vi.fn();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    callbacks.push(cb);
    return callbacks.length;
  });
  vi.stubGlobal("cancelAnimationFrame", cancelRaf);
  const scheduler = createPlanetBuildScheduler();
  const ran: string[] = [];

  // Pre-aborted signal never enqueues or schedules rAF.
  const preAborted = new AbortController();
  preAborted.abort();
  await scheduler.next({ signal: preAborted.signal });
  expect(callbacks.length).toBe(0);
  expect(scheduler.pending()).toBe(0);

  // Cancel the sole queued item -> cancels pending rAF immediately.
  const only = scheduler.schedule(() => ran.push("only"));
  expect(callbacks.length).toBe(1);
  expect(scheduler.pending()).toBe(1);
  expect(only.cancel()).toBe(true);
  expect(only.cancel()).toBe(false);
  expect(scheduler.pending()).toBe(0);
  expect(cancelRaf).toHaveBeenCalledTimes(1);
  await only.promise;
  expect(ran).toEqual([]);
  callbacks.length = 0;

  // Abort a higher-priority continuation while a lower-priority one waits:
  // the next single frame runs the live lower-priority continuation directly!
  const abortHigh = new AbortController();
  const high = scheduler.next({ priority: 10, signal: abortHigh.signal });
  const live = scheduler.next({ priority: 1 }).then(() => ran.push("live"));
  expect(scheduler.pending()).toBe(2);
  abortHigh.abort();
  await high;
  expect(scheduler.pending()).toBe(1);

  callbacks.shift()!(16);
  await live;
  expect(ran).toEqual(["live"]);
  expect(scheduler.pending()).toBe(0);
  scheduler.dispose();
});

it("executes multiple fast scheduled continuations within frameBudgetMs while always running at least one per frame", async () => {
  const callbacks: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    callbacks.push(cb);
    return callbacks.length;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());

  let clock = 0;
  const scheduler = createPlanetBuildScheduler({
    frameBudgetMs: 4,
    now: () => clock,
  });
  const ran: string[] = [];

  // 3 fast tasks (1.5ms each): first two fit within 4ms (0ms -> 1.5ms -> 3.0ms),
  // third starts at 3.0ms -> 4.5ms (so 3 run in frame 1: wait - 0 -> 1.5 < 4, 1.5 -> 3.0 < 4, 3.0 -> 4.5 >= 4).
  // Fourth task waits for frame 2; fifth is a heavy 10ms task that runs alone on frame 3.
  const t1 = scheduler.schedule(
    () => {
      clock += 1.5;
      ran.push("fast1");
      return 1;
    },
    { priority: 5 },
  );
  const t2 = scheduler.schedule(
    () => {
      clock += 1.5;
      ran.push("fast2");
      return 2;
    },
    { priority: 5 },
  );
  const t3 = scheduler.schedule(
    () => {
      clock += 1.5;
      ran.push("fast3");
      return 3;
    },
    { priority: 5 },
  );
  const t4 = scheduler.schedule(
    () => {
      clock += 10;
      ran.push("heavy");
      return 4;
    },
    { priority: 3 },
  );
  const t5 = scheduler.schedule(
    () => {
      clock += 0.5;
      ran.push("afterHeavy");
      return 5;
    },
    { priority: 1 },
  );

  // Frame 1: runs fast1 (elapsed 1.5 < 4), fast2 (elapsed 3.0 < 4), fast3 (elapsed 4.5 >= 4 -> stops).
  callbacks.shift()!(0);
  expect(ran).toEqual(["fast1", "fast2", "fast3"]);
  expect(scheduler.pending()).toBe(2);

  // Frame 2: runs heavy (elapsed 10 >= 4 -> always runs at least 1 step, then stops before afterHeavy).
  callbacks.shift()!(16);
  expect(ran).toEqual(["fast1", "fast2", "fast3", "heavy"]);
  expect(scheduler.pending()).toBe(1);

  // Frame 3: runs afterHeavy.
  callbacks.shift()!(32);
  expect(ran).toEqual(["fast1", "fast2", "fast3", "heavy", "afterHeavy"]);
  expect(scheduler.pending()).toBe(0);
  expect(
    await Promise.all([
      t1.promise,
      t2.promise,
      t3.promise,
      t4.promise,
      t5.promise,
    ]),
  ).toEqual([1, 2, 3, 4, 5]);
  scheduler.dispose();
});
