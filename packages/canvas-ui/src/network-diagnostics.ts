import type { RenderDiagnostics } from "@sidereal/render/diagnostics";
import { drawGlassTabBar } from "./glass-controls";
import type { GameUIState } from "./index";
import { clampWindow, type Rect } from "./layout";
import { drawMetrics, drawTraces } from "./telemetry";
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
const buttons = tabs.map((id, i) => ({
  id,
  label: id.toUpperCase(),
  compactLabel: ["All", "Feed", "Sim", "Input", "FPS"][i],
}));
const format = (v?: number, unit = "", digits = 1) =>
  v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(digits) + unit;
const ms = (n?: number) => format(n, " ms");
const hz = (n?: number) => format(n, " Hz");
const count = (n?: number) => format(n, "", 0);
type Row = [string, string, string?];
type Series = [string, (d: Sample) => number | undefined, string];

function charts(d: Sample) {
  const sim = d.server;
  const expected = 1000 / d.slotMs;
  const warn = (n = 0) => (n ? p.gold : p.text);
  const frame = d.renderer;
  const sample = (
    title: string,
    unit: string,
    rows: Row[],
    series: Series[],
  ) => ({ title, unit, rows, series });
  const delivery = sample(
    "MOTION DELIVERY",
    "ms",
    [
      ["Latest interval", ms(d.interval), p.blue],
      ["Expected per tick", ms(d.slotMs), p.green],
      ["95th percentile", ms(d.p95), p.gold],
      ["Mean timing error", ms(d.jitter)],
      ["Last motion age", ms(d.age), (d.age ?? 0) >= 250 ? p.gold : p.text],
    ],
    [
      [
        "Delivery",
        (s) => ((s.age ?? Infinity) < 250 ? s.interval : undefined),
        p.blue,
      ],
      ["95th pct.", (s) => s.p95, p.gold],
      ["Expected", (s) => s.slotMs, p.green],
    ],
  );
  const ticks = sample(
    "SERVER STAMPS",
    "ticks",
    [
      ["Delivered", hz(d.hz)],
      ["Latest tick delta", count(d.ticks), p.blue],
      ["Unseen slots", count(d.gaps), warn(d.gaps)],
      ["Pauses ≥ 250 ms", count(d.stalls), warn(d.stalls)],
      ["Older stamps · session", count(d.regressions)],
    ],
    [
      [
        "Tick delta",
        (s) => ((s.age ?? Infinity) < 250 ? s.ticks : undefined),
        p.blue,
      ],
      ["Unseen · 10 s", (s) => s.gaps, p.gold],
    ],
  );
  const server = sample(
    "SIMULATION RATE",
    "Hz",
    [
      ["Server ticks", hz(sim?.tickHz), p.blue],
      ["Physics steps", hz(sim?.physicsHz), p.gold],
      ["Expected", hz(expected), p.green],
      ["Bodies", count(sim?.bodies)],
      ["Impacts", count(sim?.impacts)],
    ],
    [
      ["Expected", (s) => 1000 / s.slotMs, p.green],
      ["Ticks", (s) => s.server?.tickHz, p.blue],
      ["Physics", (s) => s.server?.physicsHz, p.gold],
    ],
  );
  const scheduler = sample(
    "SERVER SCHEDULER",
    "ms",
    [
      ["Mean interval", ms(sim?.meanMs), p.blue],
      ["Peak interval", ms(sim?.peakMs), p.gold],
      ["Missed ticks", count(sim?.missedTicks), warn(sim?.missedTicks)],
      [
        "Overloaded steps",
        count(sim?.overloadedSteps),
        warn(sim?.overloadedSteps),
      ],
      ["Report age", ms(d.reportAge)],
    ],
    [
      ["Mean", (s) => s.server?.meanMs, p.blue],
      ["Peak", (s) => s.server?.peakMs, p.gold],
      ["Expected", (s) => s.slotMs, p.green],
    ],
  );
  const ack = sample(
    "INPUT ROUND TRIP",
    "ms",
    [
      ["Latest reply", ms(d.ack), p.blue],
      ["95th percentile", ms(d.ack95), p.gold],
      ["In flight", count(d.pending)],
      ["Oldest pending", ms(d.oldest)],
      ["Transport ping", "Unavailable", p.muted],
    ],
    [
      [
        "Reply",
        (s) => ((s.ackAge ?? Infinity) < 250 ? s.ack : undefined),
        p.blue,
      ],
      ["95th pct.", (s) => s.ack95, p.gold],
      ["Oldest", (s) => s.oldest, p.green],
    ],
  );
  const queue = sample(
    "MOVEMENT REQUESTS",
    "calls",
    [
      ["Pending", count(d.pending), p.blue],
      ["Accepted · 10 s", count(d.accepted)],
      ["Failed · 10 s", count(d.rejected), warn(d.rejected)],
    ],
    [
      ["Pending", (s) => s.pending, p.blue],
      ["Failed · 10 s", (s) => s.rejected, p.gold],
    ],
  );
  const frames = sample(
    "CLIENT FRAMES",
    "ms",
    [
      ["Frame rate", format(d.meanFrame && 1000 / d.meanFrame, " FPS", 0)],
      ["Mean interval", ms(d.meanFrame), p.blue],
      ["Longest interval", ms(d.peakFrame), p.gold],
    ],
    [
      ["Mean", (s) => s.meanFrame, p.blue],
      ["Longest", (s) => s.peakFrame, p.gold],
    ],
  );
  const rendering = sample(
    "RENDER TIMING",
    "ms",
    [
      ["Frame CPU", ms(frame?.frameCpuMs)],
      ["Client update", ms(frame?.updateCpuMs), p.blue],
      ["Scene CPU", ms(frame?.renderCpuMs), p.gold],
      ["GPU", ms(frame?.gpuFrameMs), p.green],
    ],
    [
      ["Update", (s) => s.renderer?.updateCpuMs, p.blue],
      ["Render", (s) => s.renderer?.renderCpuMs, p.gold],
      ["GPU", (s) => s.renderer?.gpuFrameMs, p.green],
    ],
  );
  return {
    Overview: [delivery, server, ack, frames],
    Motion: [delivery, ticks],
    Simulation: [server, scheduler],
    Inputs: [ack, queue],
    Frames: [frames, rendering],
  };
}
const notes = {
  Overview:
    "60 s history  /  Percentiles cover 10 s. A dash means the measurement is unavailable.",
  Motion:
    "Unseen slots may reflect batched updates or idle motion. Timing error compares delivery with elapsed server slots.",
  Simulation:
    "Each report covers 20 scheduled updates. Physics counts completed steps. Intervals include waiting.",
  Inputs:
    "Round trip includes server processing and client scheduling. The SDK does not report transport ping.",
  Frames:
    "Frame intervals include waiting. CPU and GPU counters are collected while diagnostics are open.",
};
const compactNotes = {
  Overview: "60 s history  /  — unavailable",
  Motion: "Unseen slots include batched updates.",
  Simulation: "Rates over 20 scheduled updates.",
  Inputs: "Replies include processing time.",
  Frames: "Intervals include waiting.",
};

function drawChart(
  ui: CanvasUI,
  r: Rect,
  card: ReturnType<typeof charts>["Overview"][number],
  history: Sample[],
  overview: boolean,
) {
  ui.panel(r);
  ui.ctx.fillStyle = p.blue;
  ui.ctx.fillRect(r.x + 8, r.y + 9, 2, 14);
  ui.text(card.title, r.x + 16, r.y + 7, 15, p.text, r.w - 22);
  const body = { x: r.x + 10, y: r.y + 30, w: r.w - 20, h: r.h - 40 };
  const rows = overview ? card.rows.slice(0, 3) : card.rows;
  const height = Math.min(rows.length * 32, body.h * 0.44);
  if (body.h < 97) {
    drawMetrics(ui, body, rows);
    return;
  }
  drawMetrics(ui, { ...body, h: height }, rows);
  const now = history.at(-1)!.time;
  drawTraces(
    ui,
    { ...body, y: body.y + height + 6, h: body.h - height - 6 },
    card.series.map(([label, value, color]) => ({
      label,
      color,
      points: history.map((s) => ({
        x: (s.time - now) / 1000,
        y: value(s) ?? NaN,
      })),
    })),
    { start: -60, end: 0, unit: card.unit, gap: 0.75 },
  );
}

export function createNetworkDiagnostics(
  ui: CanvasUI,
  renderer: (enabled: boolean) => RenderDiagnostics | undefined,
) {
  let open = false,
    tab: Tab = "Overview",
    position: Rect | undefined;
  const history: Sample[] = [];
  let lastFrame = 0,
    peak = 0,
    sum = 0,
    frames = 0;
  function close() {
    if (!open) return;
    open = false;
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
      const w = Math.min(1390, ui.width - 16),
        h = Math.min(900, ui.height - 16);
      const r = clampWindow(
        {
          x: position?.x ?? (ui.width - w) / 2,
          y: position?.y ?? (ui.height - h) / 2,
          w,
          h,
        },
        ui.width,
        ui.height,
      );
      const source =
        latest.source === "eva"
          ? "EVA"
          : latest.source === "passenger"
            ? "PASSENGER"
            : "SHIP";
      ui.windowFrame(
        "network-info",
        w < 570
          ? "NETWORK   /   " + source
          : "NETWORK DIAGNOSTICS   /   " + source,
        r,
        true,
        (dx, dy) => {
          position = clampWindow(
            { ...r, x: r.x + dx, y: r.y + dy },
            ui.width,
            ui.height,
          );
          ui.invalidate();
        },
        close,
      );
      drawGlassTabBar(
        ui,
        "network-tab",
        { x: r.x + 12, y: r.y + 51, w: Math.min(875, w - 24), h: 29 },
        buttons,
        tab,
        (next) => {
          tab = next;
          ui.invalidate();
        },
      );
      if (w >= 1110) {
        const quiet = (latest.age ?? Infinity) >= 250;
        const label =
          latest.age === undefined
            ? "Awaiting motion"
            : quiet
              ? "Quiet · " + ms(latest.age)
              : "Receiving · " + hz(latest.hz);
        ui.text(
          label,
          r.x + 908,
          r.y + 57,
          15,
          quiet ? p.gold : p.green,
          w - 924,
        );
      }
      const area = { x: r.x + 12, y: r.y + 89, w: w - 24, h: h - 124 };
      const cards = charts(latest)[tab];
      const columns = area.w < 590 && cards.length === 2 ? 1 : 2;
      const width = (area.w + 9) / columns - 9,
        height = (area.h + 9) / (cards.length / columns) - 9;
      if (height < 112 || width < 138)
        ui.text(
          "Increase window size or reduce UI scale",
          area.x,
          area.y,
          14,
          p.gold,
          area.w,
        );
      else
        cards.forEach((card, i) =>
          drawChart(
            ui,
            {
              x: area.x + (i % columns) * (width + 9),
              y: area.y + Math.floor(i / columns) * (height + 9),
              w: width,
              h: height,
            },
            card,
            history,
            tab === "Overview",
          ),
        );
      ui.text(
        (w < 836 ? compactNotes : notes)[tab],
        r.x + 15,
        r.y + h - 24,
        13,
        p.muted,
        w - 118,
      );
      ui.text("F4   Close", r.x + w - 84, r.y + h - 24, 14, p.blue);
      return true;
    },
  };
}
