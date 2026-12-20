import { drawTransferSlot, type SlotStack } from "./slot-grid";
import { drawGlassMedia, type GlassMediaSource } from "./glass-media";
import { drawHudIcon } from "./hud-icons";
import { drawManualProcessor } from "./manual-processor";
import type { Rect } from "./layout";
import { drawSampleChart } from "./telemetry";
import { drawGauge } from "./glass-controls";
import { productionLayout } from "./production-layout";
import { drawProductionFlow } from "./production-flow";
import { palette, type CanvasUI } from "./toolkit";

export type ProcessorArt = Readonly<Record<string, GlassMediaSource>>;
export interface ProductionPanel {
  title: string;
  /** Stable instance key and authoritative endpoints when embedded in a workspace. */
  transfers?: {
    id: string;
    load: (stack: SlotStack) => void;
    output?: SlotStack;
  };
  process: string;
  machine: string;
  limit: number;
  kw: number;
  recipes: readonly { id: string; label: string; compact: string }[];
  art: ProcessorArt;
  state: {
    id: string;
    source: string;
    input: string;
    output: string;
    loaded: number;
    done: number;
    cost: number;
    yieldCount: number;
    seconds: number;
    load: number;
    available: number;
    batches: number;
    remaining: number;
    paused: boolean;
    progress: number;
  };
  history: readonly { minuteOutput: number; power: number }[];
  carried: number;
  collected: number;
  choose: (index: number) => void;
  adjust: (by: 1 | -1) => void;
  load: () => void;
  collect: () => void;
  unload: () => void;
  start: () => void;
  pause: () => void;
}
/** One instance per window. The caller owns all quantities, timing and commands.
 * The panel remembers only which compact view the user selected. */
export function createProductionPanel(ui: CanvasUI, reduced: () => boolean) {
  let history = false,
    settings = false;
  return (rect: Rect, panel: ProductionPanel) => {
    const { art, limit, kw, state: s, recipes } = panel;
    const now = performance.now();
    const active = !!s.remaining,
      running = active && !s.paused;
    const status = s.paused
      ? "Standby"
      : active
        ? panel.process
        : s.done
          ? "Collect"
          : s.available
            ? "Ready"
            : "Load";
    const refresh = (fn: () => void) => () => {
      fn();
      ui.invalidate();
    };
    const start = panel.start;
    const inputSlot = {
      allow: [s.source],
      maxUnits: limit - s.loaded,
      receive: !active && s.loaded < limit ? panel.transfers?.load : undefined,
    };
    const outputSlot = {
      stack: panel.transfers?.output,
      draggable: !!panel.transfers?.output && s.done > 0,
    };
    const progress = s.progress;
    const description =
      s.cost +
      " × " +
      s.input +
      "   →   " +
      s.yieldCount +
      " × " +
      s.output +
      "   ·   " +
      s.seconds +
      " s";
    if (running) ui.invalidate();
    const { portrait, historyInline, compact, dashboard, graphs } =
      productionLayout(rect);
    const { x, y, w, h } = dashboard;
    if (rect.w < 218 || rect.h < 242) {
      if (rect.w >= 190 && rect.h >= 188)
        drawManualProcessor(ui, rect, {
          title: panel.title,
          instance: panel.transfers?.id,
          status,
          recipe: description,
          progress,
          input: {
            transfer: inputSlot,
            name: s.input,
            quantity: s.loaded,
            enabled: !active || s.paused,
            action: refresh(() => {
              if (s.paused) panel.pause();
              else {
                if (!s.available) panel.load();
                start();
              }
            }),
          },
          output: {
            transfer: outputSlot,
            name: s.output,
            quantity: s.done,
            enabled: !!s.done,
            action: refresh(panel.collect),
          },
        });
      return;
    }
    if (!historyInline) {
      const tabs = compact
        ? ["Stacks", "Batch", "History"]
        : ["Production", "History"];
      tabs.forEach((name, i) => {
        const width = (w + 5) / tabs.length;
        ui.button(
          "machine-tab-" + name,
          name,
          { x: x + i * width, y: rect.y, w: width - 5, h: 43 },
          refresh(() => {
            history = name === "History";
            settings = name === "Batch";
          }),
          {
            variant: "ghost",
            selected: history
              ? name === "History"
              : compact && settings
                ? name === "Batch"
                : i === 0,
          },
        );
      });
    }
    if (historyInline || history) {
      graphs.forEach((r, i) => {
        const power = i === 1;
        drawSampleChart(
          ui,
          r,
          {
            label: power ? "Power draw" : "Output / minute",
            color: power ? palette.gold : palette.blue,
            points: panel.history.map((v, j) => ({
              x: j + 1 - panel.history.length,
              y: power ? v.power : v.minuteOutput,
            })),
          },
          power ? "kW" : "units",
          power ? kw : Math.ceil(60 / s.seconds) * s.yieldCount,
        );
      });
      if (!historyInline) return;
    }
    const short = compact || h < 330;
    const showControls = !short || settings;
    const showStacks = !short || !settings;
    const controlH = portrait ? 96 : 44;
    const top = y + 74,
      bottom = y + h - (showControls ? controlH : 0);
    const height = bottom - top - 8;
    const pick = (w + 6) / recipes.length;
    if (recipes.length * 80 > w) {
      ui.select(
        "production-recipe",
        "Recipe",
        recipes.map((r) => r.id),
        s.id,
        { x, y, w, h: 44 },
        (id) => panel.choose(recipes.findIndex((r) => r.id === id)),
        {
          disabled: active,
          format: (id) => recipes.find((r) => r.id === id)?.label ?? id,
        },
      );
    } else
      recipes.forEach((m, i) =>
        ui.button(
          "recipe-" + i,
          w < 430 ? m.compact : m.label,
          { x: x + i * pick, y, w: pick - 6, h: 44 },
          refresh(() => panel.choose(i)),
          {
            variant: "ghost",
            disabled: active,
            selected: s.id === m.id,
            description:
              "Switch recipe and return inputs and finished goods to inventory",
          },
        ),
      );
    ui.text(description, x + 3, y + 50, 13, palette.text, w - 78);
    const c = ui.ctx;
    c.save();
    c.textAlign = "right";
    ui.text(
      status,
      x + w - 4,
      y + 49,
      14,
      running ? palette.green : palette.gold,
      72,
    );
    c.restore();
    const statsH = h >= 408 || (!showStacks && height >= 114) ? 46 : 0;
    const body = height - statsH;
    const tall = portrait && body >= 212;
    const side = portrait ? (w - 8) / 2 : Math.floor(w * 0.258);
    const cardH = tall ? Math.min(154, body - 92) : body;
    const cardY = top + body - cardH;
    function cycle(a: Rect) {
      const gauge = a.w > 190 && a.h >= 58;
      if (gauge) drawGauge(ui, { ...a, w: 58, h: 58 }, progress, 1);
      const px = a.x + (gauge ? 66 : 0),
        space = a.w - (px - a.x);
      ui.text(
        active
          ? "Cycle " + (s.batches - s.remaining + 1) + " / " + s.batches
          : "Cycle progress",
        px,
        a.y + 5,
        14,
        palette.text,
        space - (gauge ? 0 : 48),
      );
      if (!gauge) {
        c.save();
        c.textAlign = "right";
        ui.text(
          Math.floor(progress * 100) + "%",
          a.x + a.w,
          a.y + 5,
          14,
          palette.blue,
          46,
        );
        c.restore();
      }
      ui.bar({ x: px, y: a.y + 28, w: space, h: 10 }, progress, palette.blue);
    }
    if (showStacks) {
      const middle = w - side * 2;
      for (const input of [true, false]) {
        const id = input ? s.source : s.id,
          n = input ? s.loaded : s.done;
        const ax = input ? x : x + w - side;
        const pad = side < 150 ? 6 : 10;
        const area = side - 2 * pad;
        const title = input ? "Input" : "Output";
        drawTransferSlot(
          ui,
          { x: ax, y: cardY, w: side, h: cardH },
          {
            id: (panel.transfers?.id ?? panel.machine) + "-" + title,
            label: title + " · " + (input ? s.input : s.output),
            ...(input ? inputSlot : outputSlot),
          },
        );
        const mediaH = cardH - 83;
        if (mediaH >= 60)
          ui.text(
            title.toUpperCase(),
            ax + pad,
            cardY + 7,
            13,
            palette.blue,
            area,
          );
        const hasPic = mediaH >= 53 && side >= 122;
        const width = hasPic ? Math.min(area * 0.47, mediaH) : 0;
        const center = cardY + (cardH - 74) / 2 + (mediaH >= 60 ? 8 : 4);
        if (hasPic) {
          const pic = {
            x: ax + pad,
            y: center - width / 2,
            w: width,
            h: width,
          };
          if (art[id]) drawGlassMedia(ui, pic, art[id]);
          else
            drawHudIcon(ui, pic, "cargo", {
              color: input ? palette.gold : palette.blue,
            });
        }
        const tx = ax + pad + width;
        if (cardH >= 117)
          ui.text(
            input ? s.input : s.output,
            tx,
            center - 20,
            side > 200 ? 17 : 13,
            palette.text,
            area - width,
          );
        ui.text(
          n + " / " + limit,
          tx,
          center - (cardH >= 117 ? 0 : 8),
          side > 200 ? 22 : 15,
          palette.text,
          area - width,
        );
        ui.bar(
          { x: ax + pad, y: cardY + cardH - 68, w: area, h: 9 },
          n / limit,
          palette.blue,
        );
        ui.button(
          input ? "processor-input" : "processor-output",
          (input ? "Load" : "Collect") +
            (side >= 140 ? " ×" + (input ? s.load : n) : ""),
          { x: ax + pad, y: cardY + cardH - 52, w: area, h: 44 },
          refresh(input ? panel.load : panel.collect),
          { variant: "secondary", disabled: input ? active || !s.load : !n },
        );
      }
      if (tall || !portrait) {
        const track = portrait
          ? { x, y: top, w, h: body - cardH - 6 }
          : { x: x + side + 6, y: top, w: middle - 12, h: body };
        const modelH = portrait ? track.h : track.h - (track.h > 190 ? 60 : 43);
        const size = Math.min(modelH, track.w * (portrait ? 0.39 : 0.69));
        const mx = portrait ? x + 4 : track.x + (track.w - size) / 2;
        const model = { x: mx, y: top + (modelH - size) / 2, w: size, h: size };
        if (art[panel.machine]) drawGlassMedia(ui, model, art[panel.machine]);
        else drawHudIcon(ui, model, "flame", { color: palette.gold });
        if (!portrait) {
          const fy = top + modelH / 2;
          for (const [a, b] of [
            [track.x, mx + 5],
            [mx + size - 5, track.x + track.w],
          ]) {
            drawProductionFlow(ui, {
              from: { x: a, y: fy },
              to: { x: b, y: fy },
              kind: "manual",
              state: running ? "running" : "idle",
              timeMs: now,
              reducedMotion: reduced(),
            });
          }
        }
        cycle(
          portrait
            ? {
                x: mx + size + 12,
                y: top + modelH / 2 - 23,
                w: w - size - 21,
                h: 46,
              }
            : {
                x: track.x + 7,
                y: top + modelH,
                w: track.w - 14,
                h: track.h - modelH,
              },
        );
      }
    }
    if (!showStacks && height >= 39)
      cycle({ x, y: top, w, h: Math.min(58, height) });
    if (statsH) {
      const stats = [
        ["Power", (running ? kw : 0) + " kW"],
        ["Max / min", String(+((60 * s.yieldCount) / s.seconds).toFixed(1))],
        ["Carried", String(panel.carried)],
        ["Collected", String(panel.collected)],
      ];
      stats.forEach(([name, value], i) => {
        const a = x + (i * w) / 4;
        ui.text(name, a + 3, top + body + 7, 12, palette.blue, w / 4 - 5);
        ui.text(value, a + 3, top + body + 23, 16, palette.text, w / 4 - 5);
      });
    }
    if (!showControls) return;
    const by = y + h - controlH;
    const available = w - (portrait ? 0 : 142);
    for (const [i, sign] of ([-1, 1] as const).entries()) {
      ui.button(
        i ? "batch-plus" : "batch-minus",
        i ? "+" : "−",
        { x: x + i * 87, y: by, w: 44, h: 44 },
        refresh(() => panel.adjust(sign)),
        {
          disabled: active || (i ? s.batches >= s.available : s.batches <= 1),
          variant: "ghost",
        },
      );
    }
    ui.text("× " + s.batches, x + 53, by + 12, 16, palette.text, 34);
    const bw = portrait ? (available - 6) / 2 : (available - 12) / 3;
    const slot = (i: number) =>
      portrait && i === 0
        ? { x: x + 138, y: by, w: w - 138, h: 44 }
        : {
            x: x + (portrait ? 0 : 142) + (i - (portrait ? 1 : 0)) * (bw + 6),
            y: by + (portrait ? 52 : 0),
            w: bw,
            h: 44,
          };
    ui.button(
      "batch-start",
      w < 265 ? "Start" : "Start batch",
      slot(0),
      refresh(start),
      { disabled: active || s.available < s.batches, variant: "success" },
    );
    ui.button(
      "batch-hold",
      s.paused ? "Resume" : "Standby",
      slot(1),
      refresh(panel.pause),
      { disabled: !active, variant: "secondary" },
    );
    ui.button(
      "batch-cancel",
      active ? "Cancel" : "Unload",
      slot(2),
      refresh(panel.unload),
      { disabled: !s.loaded && !active, variant: "danger" },
    );
  };
}
