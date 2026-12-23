import type { RenderDiagnostics } from "@sidereal/render/diagnostics";
import type { GameUIState } from "./index";
import {
  createInstrumentWindow,
  minute,
  reading,
  type Instrument,
} from "./instruments";
import type { Fact } from "./kit/data/facts";
import { type CanvasUI, palette as p } from "./toolkit";

export type SimulationStats = {
  tickHz: number;
  meanMs: number;
  peakMs: number;
  missedTicks: number;
  overloadedSteps: number;
  bodies: number;
  impacts: number;
  physicsHz: number;
};
export type NetworkReading = {
  id: number;
  source: "ship" | "passenger" | "eva";
  slotMs: number;
  server?: SimulationStats;
  reportAge?: number;
  age?: number;
  hz?: number;
  interval?: number;
  ticks?: number;
  p95?: number;
  jitter?: number;
  gaps: number;
  stalls: number;
  regressions: number;
  pending: number;
  oldest?: number;
  ack?: number;
  ackAge?: number;
  ack95?: number;
  accepted: number;
  rejected: number;
};
type Sample = NetworkReading & {
  time: number;
  meanFrame?: number;
  peakFrame?: number;
  renderer?: Pick<
    RenderDiagnostics,
    "renderCpuMs" | "frameCpuMs" | "updateCpuMs" | "gpuFrameMs"
  >;
};
const tabs = ["Overview", "Motion", "Simulation", "Inputs", "Frames"] as const;
type Tab = (typeof tabs)[number];
const ms = (n?: number) => reading(n, "ms");
const hz = (n?: number) => reading(n, "Hz");
const count = (n?: number) => reading(n, "", 0);
type Series = [string, (d: Sample) => number | undefined, string];
/** A line breaks where samples are further apart than this. */
const GAP = 750;
const sources = { ship: "Ship", passenger: "Passenger", eva: "EVA" };

/** The colour of a value is the colour of its line. */
function cards(
  d: Sample,
  history: readonly Sample[],
  tab: Tab,
): readonly (readonly Instrument[])[] {
  const sim = d.server;
  const frame = d.renderer;
  const warn = (n = 0) => (n ? "warning" : undefined);
  const quiet = (d.age ?? 0) >= 250;
  const card = (
    title: string,
    unit: string,
    facts: readonly Fact[],
    series: Series[],
  ): Instrument => ({
    id: title.toLowerCase().replace(/ /g, "-"),
    title,
    facts: tab === "Overview" ? facts.slice(0, 3) : facts,
    chart: minute(
      history,
      title,
      unit,
      GAP,
      series.map(([label, value, color]) => ({ label, value, color })),
    ),
  });
  const delivery = () =>
    card(
      "Motion delivery",
      "ms",
      [
        { label: "Latest interval", value: ms(d.interval), tone: "primary" },
        { label: "Expected per tick", value: ms(d.slotMs), tone: "success" },
        { label: "95th percentile", value: ms(d.p95), tone: "warning" },
        { label: "Mean timing error", value: ms(d.jitter) },
        {
          label: "Last motion age",
          value: ms(d.age),
          tone: quiet ? "warning" : undefined,
        },
      ],
      [
        [
          "Delivery",
          (s) => ((s.age ?? Infinity) < 250 ? s.interval : undefined),
          p.blue,
        ],
        ["95th percentile", (s) => s.p95, p.gold],
        ["Expected", (s) => s.slotMs, p.green],
      ],
    );
  const ticks = () =>
    card(
      "Server stamps",
      "ticks",
      [
        { label: "Delivered", value: hz(d.hz) },
        { label: "Latest tick delta", value: count(d.ticks), tone: "primary" },
        { label: "Unseen slots", value: count(d.gaps), tone: warn(d.gaps) },
        {
          label: "Pauses of 250 ms or more",
          value: count(d.stalls),
          tone: warn(d.stalls),
        },
        { label: "Older stamps, session", value: count(d.regressions) },
      ],
      [
        [
          "Tick delta",
          (s) => ((s.age ?? Infinity) < 250 ? s.ticks : undefined),
          p.blue,
        ],
        ["Unseen, 10 s", (s) => s.gaps, p.gold],
      ],
    );
  const server = () =>
    card(
      "Simulation rate",
      "Hz",
      [
        { label: "Server ticks", value: hz(sim?.tickHz), tone: "primary" },
        { label: "Physics steps", value: hz(sim?.physicsHz), tone: "warning" },
        { label: "Expected", value: hz(1000 / d.slotMs), tone: "success" },
        { label: "Bodies", value: count(sim?.bodies) },
        { label: "Impacts", value: count(sim?.impacts) },
      ],
      [
        ["Ticks", (s) => s.server?.tickHz, p.blue],
        ["Physics", (s) => s.server?.physicsHz, p.gold],
        ["Expected", (s) => 1000 / s.slotMs, p.green],
      ],
    );
  const scheduler = () =>
    card(
      "Server scheduler",
      "ms",
      [
        { label: "Mean interval", value: ms(sim?.meanMs), tone: "primary" },
        { label: "Peak interval", value: ms(sim?.peakMs), tone: "warning" },
        {
          label: "Missed ticks",
          value: count(sim?.missedTicks),
          tone: warn(sim?.missedTicks),
        },
        {
          label: "Overloaded steps",
          value: count(sim?.overloadedSteps),
          tone: warn(sim?.overloadedSteps),
        },
        { label: "Report age", value: ms(d.reportAge) },
      ],
      [
        ["Mean", (s) => s.server?.meanMs, p.blue],
        ["Peak", (s) => s.server?.peakMs, p.gold],
        ["Expected", (s) => s.slotMs, p.green],
      ],
    );
  const ack = () =>
    card(
      "Input round trip",
      "ms",
      [
        { label: "Latest reply", value: ms(d.ack), tone: "primary" },
        { label: "95th percentile", value: ms(d.ack95), tone: "warning" },
        { label: "Oldest pending", value: ms(d.oldest), tone: "success" },
        { label: "In flight", value: count(d.pending) },
        { label: "Transport ping", value: "Unavailable" },
      ],
      [
        [
          "Reply",
          (s) => ((s.ackAge ?? Infinity) < 250 ? s.ack : undefined),
          p.blue,
        ],
        ["95th percentile", (s) => s.ack95, p.gold],
        ["Oldest", (s) => s.oldest, p.green],
      ],
    );
  const queue = () =>
    card(
      "Movement requests",
      "calls",
      [
        { label: "Pending", value: count(d.pending), tone: "primary" },
        { label: "Accepted, 10 s", value: count(d.accepted) },
        {
          label: "Failed, 10 s",
          value: count(d.rejected),
          tone: warn(d.rejected),
        },
      ],
      [
        ["Pending", (s) => s.pending, p.blue],
        ["Failed, 10 s", (s) => s.rejected, p.gold],
      ],
    );
  const frames = () =>
    card(
      "Client frames",
      "ms",
      [
        {
          label: "Frame rate",
          value: reading(d.meanFrame && 1000 / d.meanFrame, "FPS", 0),
        },
        { label: "Mean interval", value: ms(d.meanFrame), tone: "primary" },
        { label: "Longest interval", value: ms(d.peakFrame), tone: "warning" },
      ],
      [
        ["Mean", (s) => s.meanFrame, p.blue],
        ["Longest", (s) => s.peakFrame, p.gold],
      ],
    );
  const rendering = () =>
    card(
      "Render timing",
      "ms",
      [
        {
          label: "Client update",
          value: ms(frame?.updateCpuMs),
          tone: "primary",
        },
        { label: "Scene CPU", value: ms(frame?.renderCpuMs), tone: "warning" },
        { label: "GPU", value: ms(frame?.gpuFrameMs), tone: "success" },
        { label: "Frame CPU", value: ms(frame?.frameCpuMs) },
      ],
      [
        ["Update", (s) => s.renderer?.updateCpuMs, p.blue],
        ["Render", (s) => s.renderer?.renderCpuMs, p.gold],
        ["GPU", (s) => s.renderer?.gpuFrameMs, p.green],
      ],
    );
  return {
    Overview: () => [
      [delivery(), ack()],
      [server(), frames()],
    ],
    Motion: () => [[delivery()], [ticks()]],
    Simulation: () => [[server()], [scheduler()]],
    Inputs: () => [[ack()], [queue()]],
    Frames: () => [[frames()], [rendering()]],
  }[tab]();
}
const notes = {
  Overview:
    "Percentiles cover 10 s. A dash means the measurement is not available.",
  Motion:
    "Unseen slots can be batched updates or no motion. Timing error compares delivery with the server slots.",
  Simulation:
    "Each report covers 20 scheduled updates. Physics counts completed steps. Intervals include waiting.",
  Inputs:
    "Round trip includes server work and client scheduling. The network library reports no ping.",
  Frames:
    "Intervals include waiting. CPU and GPU times are only measured while this window is open.",
};

export function createNetworkDiagnostics(
  ui: CanvasUI,
  renderer: (enabled: boolean) => RenderDiagnostics | undefined,
) {
  let tab: Tab = "Overview";
  const panel = createInstrumentWindow(ui, "network-info", {
    w: 1390,
    h: 900,
    tabId: "network-tab",
    onClose: () => close(),
  });
  let open = false;
  /** The cards of the newest sample, so moving the pointer rebuilds nothing. */
  let built:
    { latest: Sample; tab: Tab; columns: ReturnType<typeof cards> } | undefined;
  const history: Sample[] = [];
  let lastFrame = 0,
    peak = 0,
    sum = 0,
    frames = 0;
  function close() {
    if (!open) return;
    open = false;
    panel.hide();
    renderer(false);
    ui.focus = "";
    ui.keyboard = false;
    ui.invalidate();
  }
  function sample(state: GameUIState, force = false) {
    if (
      !state.networkTelemetry ||
      !state.hasActor ||
      !state.connected ||
      state.status !== "ready"
    ) {
      history.length = 0;
      lastFrame = peak = sum = frames = 0;
      close();
      return;
    }
    const time = performance.now();
    if (lastFrame && time > lastFrame) {
      const interval = time - lastFrame;
      peak = Math.max(peak, interval);
      sum += interval;
      frames++;
    }
    lastFrame = time;
    const prior = history.at(-1);
    if (!force && prior && time - prior.time < 250) return;
    const next = state.networkTelemetry();
    if (!next || next.id !== prior?.id) {
      history.length = 0;
      peak = sum = frames = 0;
    }
    if (!next) {
      close();
      return;
    }
    const timing = open ? renderer(true) : undefined;
    history.push({
      ...next,
      time,
      meanFrame: frames ? sum / frames : undefined,
      peakFrame: peak || undefined,
      renderer: timing && {
        frameCpuMs: timing.frameCpuMs,
        renderCpuMs: timing.renderCpuMs,
        updateCpuMs: timing.updateCpuMs,
        gpuFrameMs: timing.gpuFrameMs,
      },
    });
    peak = sum = frames = 0;
    while (history.length > 241 || history[0].time < time - 60_000)
      history.shift();
  }
  return {
    get open() {
      return open;
    },
    toggle(state: GameUIState) {
      if (open) {
        close();
        return true;
      }
      sample(state, true);
      if (!history.length) return false;
      open = true;
      tab = "Overview";
      panel.show();
      ui.focus = "";
      ui.invalidate();
      return true;
    },
    close,
    revision(state: GameUIState) {
      sample(state);
      return open ? "network:" + history.at(-1)?.time : "";
    },
    draw() {
      const latest = history.at(-1);
      if (!open || !latest) return false;
      ui.modal = true;
      ui.setWorldCursor("default");
      const quiet = (latest.age ?? Infinity) >= 250;
      if (built?.latest !== latest || built.tab !== tab)
        built = { latest, tab, columns: cards(latest, history, tab) };
      panel.draw({
        title: "Network · " + sources[latest.source],
        icon: "network",
        tabs: tabs.map((id) => ({ id, label: id })),
        tab,
        change: (next) => {
          tab = next as Tab;
          ui.invalidate();
        },
        columns: built.columns,
        note: notes[tab],
        reading: {
          text:
            latest.age === undefined
              ? "Waiting for motion"
              : quiet
                ? "Quiet · " + ms(latest.age)
                : "Receiving · " + hz(latest.hz),
          color: quiet ? p.gold : p.green,
        },
      });
      return true;
    },
  };
}
