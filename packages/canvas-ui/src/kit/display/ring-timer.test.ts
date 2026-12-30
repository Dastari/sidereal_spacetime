import { hotbarPath } from "./hotbar-path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  drawShipActions,
  shipActionRects,
  type ShipHudState,
} from "../../ship-hud";
import type { Rect } from "../../layout";
import { CanvasUI, type CanvasSurface } from "../../toolkit";
import { inkContext as context } from "../test-context";
import {
  evaluateRingTimer,
  formatReadyIn,
  formatTimerSeconds,
  RING_TIMER_FLASH_MS,
  RING_TIMER_STEP_MS,
  sampleRingTimer,
} from "./ring-timer";

let now = 1000;
beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("document", {
    fonts: { ready: Promise.resolve() },
    addEventListener() {},
    removeEventListener() {},
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function surfaceHarness(w = 2752, h = 991) {
  const uploads: (Rect | undefined)[] = [];
  const ctx = context();
  const surface = (() => ({
    layer: { isEnabled: true, dispose() {} },
    texture: {
      hasAlpha: true,
      getContext: () => ctx,
      scaleTo() {},
      send: (part?: Rect) => void uploads.push(part),
      dispose() {},
    },
    stop() {},
  })) as unknown as CanvasSurface;
  const ui = new CanvasUI(
    {
      style: {},
      clientWidth: w,
      clientHeight: h,
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
    } as unknown as HTMLCanvasElement,
    surface,
  );
  const frame = (stepMs = 16) => {
    now += stepMs;
    uploads.length = 0;
    ui.paint();
    return [...uploads];
  };
  return { ui, frame };
}

test("formats whole seconds at >= 3 s and calm tenths below 3 s, with READY IN tooltip", () => {
  expect(formatTimerSeconds(12)).toBe("12");
  expect(formatTimerSeconds(11.1)).toBe("12");
  expect(formatTimerSeconds(3.01)).toBe("4");
  expect(formatTimerSeconds(3.0)).toBe("3");
  expect(formatTimerSeconds(2.95)).toBe("3");
  expect(formatTimerSeconds(2.84)).toBe("2.9");
  expect(formatTimerSeconds(0.05)).toBe("0.1");
  expect(formatTimerSeconds(0)).toBe("");
  expect(formatReadyIn(11.4)).toBe("READY IN 12 S");
  expect(formatReadyIn(1.32)).toBe("READY IN 1.4 S");
});

test("no ring when ready, clockwise progress while waiting, soft flash honoured by reducedFlash", () => {
  const timer = { startedAt: 1000, readyAt: 13_000 };
  const start = evaluateRingTimer(timer, 1000);
  expect(start.phase).toBe("waiting");
  if (start.phase === "waiting") {
    expect(start.progress).toBe(0);
    expect(start.text).toBe("12");
    expect(start.readyIn).toBe("READY IN 12 S");
  }
  const mid = evaluateRingTimer(timer, 7000);
  expect(mid.phase).toBe("waiting");
  if (mid.phase === "waiting") {
    expect(mid.progress).toBeCloseTo(0.5, 2);
    expect(mid.text).toBe("6");
  }
  const done = evaluateRingTimer(timer, 13_050, { reducedFlash: false });
  expect(done.phase).toBe("done");
  if (done.phase === "done") expect(done.flash).toBeGreaterThan(0);

  // Reduced-flash suppresses the completion brightening completely.
  expect(evaluateRingTimer(timer, 13_050, { reducedFlash: true }).phase).toBe(
    "idle",
  );
  // After the short flash window, completely idle.
  expect(
    evaluateRingTimer(timer, 13_000 + RING_TIMER_FLASH_MS + 10).phase,
  ).toBe("idle");
});

test("plays one soft completion brightening even when the server clears the timer row right at readyAt", () => {
  const { ui } = surfaceHarness(1280, 720);
  ui.reducedFlash = () => false;
  // Seen actively waiting before completion.
  now = 10_000;
  ui.draw = () => {};
  ui.paint();
  expect(
    sampleRingTimer(ui, "ship-ping", { startedAt: 1000, readyAt: 13_000 })
      .phase,
  ).toBe("waiting");
  // Server deletes the ping row right at readyAt (timer becomes undefined).
  now = 13_020;
  ui.paint();
  const a = sampleRingTimer(ui, "ship-ping", undefined);
  const b = sampleRingTimer(ui, "ship-ping", undefined);
  // Idempotent on same ui.now (required for ink.again dry/verify).
  expect(a).toEqual(b);
  expect(a.phase).toBe("done");
  // Stops cleanly after flash window.
  now = 13_020 + RING_TIMER_FLASH_MS + 5;
  ui.paint();
  expect(sampleRingTimer(ui, "ship-ping", undefined).phase).toBe("idle");
});

test("four firing weapon groups repaint only their own cells at <= 15 Hz and zero when idle", () => {
  const { ui, frame } = surfaceHarness(2752, 991);
  const rect = shipActionRects(2752, 991, false, true).weapons;
  const state: ShipHudState = {
    flight: "Core powered",
    cruiseAvailable: true,
    cruiseActive: false,
    ping: {
      reason: "",
      startMicros: 1_000_000n,
      readyMicros: 13_000_000n,
      timer: { startedAt: now, readyAt: now + 1800 },
    },
    fire: {
      number: 1,
      active: { count: 2 },
      groups: [
        {
          number: 1,
          guns: 2,
          missiles: 0,
          badge: { text: "120", tone: "normal" },
          timer: { startedAt: now, readyAt: now + 1200 },
          detail: "2 guns\n120 / 300 loaded · 600 aboard",
        },
        {
          number: 2,
          guns: 0,
          missiles: 1,
          badge: { text: "2/4", tone: "low" },
          timer: { startedAt: now, readyAt: now + 1600 },
          detail: "1 launcher\n2 / 4 tubes · 8 aboard",
        },
        {
          number: 3,
          guns: 1,
          missiles: 0,
          badge: { text: "78%", tone: "normal" },
          timer: { startedAt: now, readyAt: now + 1400 },
          detail: "1 gun\nCapacitors 78% · ∞ rounds",
        },
        {
          number: 4,
          guns: 1,
          missiles: 0,
          badge: { text: "3", tone: "low" },
          timer: { startedAt: now, readyAt: now + 1500 },
          detail: "1 gun\n3 / 12 loaded · 12 aboard",
        },
      ],
    },
  };
  ui.draw = () => {
    // Static HUD element elsewhere on screen must never be repainted for bar timers.
    ui.ctx.fillStyle = "#112233";
    ui.ctx.fillRect(20, 20, 220, 60);
    drawShipActions(
      ui,
      rect,
      state,
      { selectGroup: () => {}, ping: () => {}, aim: "Tracking" },
      { strength: 1, skills: [] },
    );
  };
  // Initial full paint.
  frame(0);
  const initial = ui.paintMetrics();
  expect(initial.repaints).toBe(1);
  expect(initial.fullTextureUploads).toBe(1);

  // Step 60 Hz for 1 second while all 4 weapon groups + ping recharge.
  let cellUploads = 0;
  let uploadedArea = 0;
  for (let i = 0; i < 60; i++) {
    const sent = frame(16);
    for (const part of sent) {
      expect(part).toBeDefined();
      cellUploads++;
      uploadedArea += part!.w * part!.h;
      // Each uploaded dirty rect is just a single cell (< 2% of 2752x991 display).
      expect(part!.w * part!.h).toBeLessThan(2752 * 991 * 0.02);
    }
  }
  const active = ui.paintMetrics();
  // ZERO full-screen repaints during 1 second of 5 simultaneous rings!
  expect([...(active.causes?.entries() ?? [])]).not.toEqual(
    expect.arrayContaining([
      [expect.stringContaining("beside"), expect.any(Number)],
    ]),
  );
  expect(active.repaints).toBe(1);
  expect(active.fullTextureUploads).toBe(1);
  expect(active.pieces).toBeGreaterThan(0);
  // Every cause is a single cell painted alone; never fell back to full repaint.
  for (const cause of active.causes?.keys() ?? []) {
    expect(cause).not.toContain("beside something else");
  }
  // At most ~15 repaints/sec per active cell (5 cells * 16 max = 80).
  const expectedMaxPerCell = Math.ceil(1000 / RING_TIMER_STEP_MS) + 1;
  expect(active.pieces!).toBeLessThanOrEqual(5 * expectedMaxPerCell);
  expect(cellUploads).toBeGreaterThan(0);
  // Huge savings vs full 2752x991 upload each tick.
  expect(uploadedArea).toBeLessThan(2752 * 991 * 0.5);

  // Advance past all timers + completion flash window, then verify 0 work when idle.
  for (let i = 0; i < 90; i++) frame(16);
  const settled = ui.paintMetrics();
  for (let i = 0; i < 60; i++) {
    expect(frame(16)).toEqual([]);
  }
  const afterIdle = ui.paintMetrics();
  expect(afterIdle.repaints).toBe(settled.repaints);
  expect(afterIdle.pieces).toBe(settled.pieces);
  expect(afterIdle.textureUploads).toBe(settled.textureUploads);
});

test("hotbar progress crosses the four clipped corners at constant perimeter speed", () => {
  const pen = {
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
  };
  for (const [progress, x, y] of [
    [0, 50, 14],
    [0.25, 76, 40],
    [0.5, 50, 66],
    [0.75, 24, 40],
    [1, 50, 14],
  ]) {
    const tip = hotbarPath(pen, 50, 40, 26, progress);
    expect(tip.x).toBeCloseTo(x);
    expect(tip.y).toBeCloseTo(y);
  }
  expect(pen.closePath).toHaveBeenCalledOnce();
  expect(pen.moveTo).toHaveBeenCalledWith(50, 14);
  const corner = hotbarPath(pen, 50, 40, 26, 0.125);
  expect(corner.x).toBeGreaterThan(69);
  expect(corner.x).toBeLessThan(76);
  expect(76 - corner.x).toBeCloseTo(corner.y - 14);
});
