import { afterEach, expect, it, vi } from "vitest";
import type { RenderDiagnostics } from "@sidereal/render/diagnostics";
import type { GameUIState } from "./index";
import { kitFixture } from "./kit/test-fixture";
import {
  createNetworkDiagnostics,
  type NetworkReading,
} from "./network-diagnostics";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function fixture(size: [number, number] = [1200, 830]) {
  let time = 100;
  const f = kitFixture(...size);
  vi.spyOn(performance, "now").mockImplementation(() => time);
  const text = vi.spyOn(f.ui, "text");
  const renderer = vi.fn((enabled: boolean) =>
    enabled
      ? ({ frameCpuMs: 8, updateCpuMs: 2, renderCpuMs: 6 } as RenderDiagnostics)
      : undefined,
  );
  const panel = createNetworkDiagnostics(f.ui, renderer);
  // The first paint gives the interface its size.
  f.ui.paint();
  f.ui.draw = () => void panel.draw();
  const reading: NetworkReading = {
    id: 1,
    source: "ship",
    slotMs: 50,
    ack: 27,
    ackAge: 10,
    pending: 2,
    accepted: 31,
    rejected: 0,
    interval: 54,
    ticks: 1,
    age: 2,
    gaps: 3,
    stalls: 1,
    regressions: 0,
    p95: 85,
    jitter: 6,
    hz: 19,
    server: {
      tickHz: 19.8,
      physicsHz: 18.8,
      meanMs: 50.5,
      peakMs: 85,
      missedTicks: 1,
      overloadedSteps: 1,
      bodies: 8,
      impacts: 2,
    },
  };
  const state = {
    networkTelemetry: () => reading,
    hasActor: true,
    connected: true,
    status: "ready",
  } as GameUIState;
  /** Paint, and every text of the last frame. */
  const words = () => {
    for (let i = 0; i < 3; i++) {
      time += 34;
      text.mockClear();
      f.ui.invalidate();
      f.ui.paint();
    }
    return text.mock.calls.map(([value]) => value.replace(/\u00a0/g, " "));
  };
  const press = (id: string) => f.find(id).action?.();
  return {
    f,
    words,
    press,
    renderer,
    panel,
    state,
    reading,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

it("samples at 4 Hz without changing closed HUD revisions or enabling expensive timers", () => {
  const { state, panel, advance, renderer } = fixture();
  expect(panel.revision(state)).toBe("");
  expect(renderer).not.toHaveBeenCalled();
  expect(panel.toggle(state)).toBe(true);
  const revision = panel.revision(state);
  advance(249);
  expect(panel.revision(state)).toBe(revision);
  advance(1);
  expect(panel.revision(state)).not.toBe(revision);
  expect(renderer).toHaveBeenCalledWith(true);
  state.connected = false;
  expect(panel.revision(state)).toBe("");
  expect(renderer).toHaveBeenLastCalledWith(false);
  expect(panel.open).toBe(false);
  expect(panel.toggle(state)).toBe(false);
});
it("shows measured client and authority timings, and a dash for the rest", () => {
  const { f, words, press, reading, panel, state, advance } = fixture();
  panel.toggle(state);
  for (let i = 0; i < 20; i++) {
    advance(16);
    panel.revision(state);
  }
  expect(words()).toEqual(
    expect.arrayContaining(["54.0 ms", "19.8 Hz", "27.0 ms", "63 FPS"]),
  );
  expect(f.ui.modal).toBe(true);
  for (const [tab, label] of [
    ["Motion", "Unseen slots"],
    ["Simulation", "85.0 ms"],
    ["Inputs", "Unavailable"],
    ["Frames", "8.0 ms"],
  ]) {
    press("network-tab-" + tab);
    expect(words()).toContain(label);
  }
  reading.server = undefined;
  reading.id++;
  advance(250);
  panel.revision(state);
  press("network-tab-Simulation");
  const shown = words();
  expect(shown).toContain("—");
  expect(shown).not.toContain("19.8 Hz");
  press("network-info-close");
  expect(panel.open).toBe(false);
  expect(panel.draw()).toBe(false);
});
it("fits a phone, where the cards scroll", () => {
  const { f, words, panel, state } = fixture([390, 700]);
  panel.toggle(state);
  words();
  for (const { id, rect } of f.ui.hits)
    if (rect.x < -0.5 || rect.x + rect.w > f.ui.width + 0.5)
      throw new Error(`${id} leaves the screen`);
});
