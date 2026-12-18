import { afterEach, expect, it, vi } from "vitest";
import type { RenderDiagnostics } from "@sidereal/render/diagnostics";
import type { GameUIState } from "./index";
import type { CanvasUI } from "./toolkit";
import {
  createNetworkDiagnostics,
  type NetworkReading,
} from "./network-diagnostics";

afterEach(() => vi.restoreAllMocks());
function fixture() {
  let time = 100;
  vi.spyOn(performance, "now").mockImplementation(() => time);
  const labels: string[] = [];
  const buttons = new Map<string, () => void>();
  const ui = {
    width: 1200,
    height: 830,
    ctx: new Proxy({}, { get: () => () => {} }),
    button(id: string, _label: string, _r: unknown, select: () => void) {
      buttons.set(id, select);
    },
    text(label: string) {
      labels.push(label);
    },
    invalidate: vi.fn(),
    panel: vi.fn(),
    windowFrame: vi.fn(),
    setWorldCursor: vi.fn(),
  } as unknown as CanvasUI;
  const renderer = vi.fn((enabled: boolean) =>
    enabled
      ? ({ frameCpuMs: 8, updateCpuMs: 2, renderCpuMs: 6 } as RenderDiagnostics)
      : undefined,
  );
  const panel = createNetworkDiagnostics(ui, renderer);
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
  return {
    ui,
    labels,
    renderer,
    panel,
    state,
    buttons,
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
it("shows measured client and authority timings, unavailable ping and gaps across all five tabs", () => {
  const { ui, labels, buttons, reading, panel, state, advance } = fixture();
  panel.toggle(state);
  for (let i = 0; i < 20; i++) {
    advance(16);
    panel.revision(state);
  }
  expect(panel.draw()).toBe(true);
  expect(ui.modal).toBe(true);
  expect(labels).toEqual(
    expect.arrayContaining(["54.0 ms", "19.8 Hz", "27.0 ms", "63 FPS"]),
  );
  for (const [tab, label] of [
    ["Motion", "Unseen slots"],
    ["Simulation", "85.0 ms"],
    ["Inputs", "Unavailable"],
    ["Frames", "8.0 ms"],
  ]) {
    labels.length = 0;
    buttons.get("network-tab-" + tab)!();
    panel.draw();
    expect(labels).toContain(label);
  }
  reading.server = undefined;
  reading.id++;
  advance(250);
  panel.revision(state);
  buttons.get("network-tab-Simulation")!();
  labels.length = 0;
  panel.draw();
  expect(labels).toContain("—");
  expect(labels).not.toContain("19.8 Hz");
  expect(panel.toggle(state)).toBe(true);
  expect(panel.draw()).toBe(false);
});
