// Isolated developer specimen. Never reads or writes a character inventory.
import { FACTORY_PROFILES, refineryRuns } from "@sidereal/content/factory";
import { FACILITIES, type Product } from "@sidereal/content/industry-core";
import { stepFactory, type Plant } from "@sidereal/sim/factory";
import { drawGlassMedia, type GlassMediaSource } from "./glass-media";
import { drawHudIcon } from "./hud-icons";
import { drawManualProcessor } from "./manual-processor";
import type { Rect } from "./layout";
import { drawTraces } from "./telemetry";
import { palette, type CanvasUI } from "./toolkit";

const metals = [
  ["iron-ore", "Iron ore", "iron-ingot", "Iron ingot"],
  ["nickel-ore", "Nickel ore", "nickel-ingot", "Nickel ingot"],
  ["copper-ore", "Copper ore", "copper-cathode", "Copper cathode"],
] as const;
const { heatKw, fuelKw, bufferUnits: limit } = FACTORY_PROFILES.smelter;
const [kw] = FACILITIES.smelter;
const catalog = new Map<string, Product>();
for (const [input, , id, name] of metals) {
  const [n, output, seconds] = refineryRuns[id];
  catalog.set(id, {
    id,
    name,
    model: id,
    massKg: 1,
    costCredits: 0,
    tier: 1,
    recipe: {
      id: "make:" + id,
      inputs: { [input]: n },
      facility: "smelter",
      seconds,
      energyKj: seconds * kw,
      output,
    },
  });
}

export function createSmelterSample() {
  const plant: Plant = {
    facility: "smelter",
    size: "sm",
    target: metals[0][2],
    input: {},
    output: {},
  };
  const bag: Record<string, number> = {};
  for (const [source, , id] of metals) {
    bag[source] = 120;
    bag[id] = 0;
  }
  let index = 0,
    batches = 1,
    remaining = 0,
    paused = false;
  const history: { produced: number; power: number }[] = [];
  function state() {
    const [source, input, id, output] = metals[index];
    const [cost, yieldCount, seconds] = refineryRuns[id];
    const loaded = plant.input[source] ?? 0,
      done = plant.output[id] ?? 0;
    const load = Math.min(limit - loaded, bag[source]);
    const available = Math.min(
      Math.floor(loaded / cost),
      Math.floor((limit - done) / yieldCount),
    );
    return {
      source,
      input,
      id,
      output,
      cost,
      yieldCount,
      seconds,
      loaded,
      done,
      load,
      available,
      batches,
      remaining,
      paused,
      progress: plant.job
        ? 1 - plant.job.remainingMs / (seconds * 1000)
        : done && !remaining
          ? 1
          : 0,
    };
  }
  const reset = () => {
    remaining = 0;
    paused = false;
    batches = 1;
  };
  function unload() {
    if (plant.job) {
      const { source } = state();
      bag[source] += plant.job.escrow[source];
      delete plant.job;
    }
    const { source, loaded } = state();
    bag[source] += loaded;
    plant.input = {};
    reset();
  }
  return {
    state,
    history,
    bag,
    unload,
    choose(next: number) {
      if (remaining || !metals[next] || next === index) return;
      unload();
      const { id, done } = state();
      bag[id] += done;
      plant.output = {};
      index = next;
      plant.target = metals[next][2];
      history.length = 0;
    },
    load() {
      const { source, loaded, load } = state();
      if (!load || remaining) return;
      bag[source] -= load;
      plant.input[source] = loaded + load;
    },
    collect() {
      const { id, done } = state();
      bag[id] += done;
      plant.output = {};
    },
    adjust(diff: 1 | -1) {
      if (!remaining)
        batches = Math.max(1, Math.min(state().available, batches + diff));
    },
    start() {
      if (!remaining && batches <= state().available) remaining = batches;
    },
    pause() {
      if (remaining) paused = !paused;
    },
    tick() {
      let power = 0,
        produced = 0;
      if (remaining && !paused) {
        const result = stepFactory(catalog, { plant }, [], {
          plant: { powerKj: kw, coolingKj: heatKw, fuelKj: fuelKw },
        }).plant;
        if (result === "working" || result === "completed") power = kw;
        if (result === "completed") {
          produced = state().yieldCount;
          if (!--remaining) reset();
        }
      }
      history.push({ power, produced });
      if (history.length > 60) history.shift();
    },
  };
}

/** Optional approved media supplied by the host. Draft renders stay outside the client bundle. */
export type ProcessorArt = Readonly<Record<string, GlassMediaSource>>;
export function smelterGallery(ui: CanvasUI, art: ProcessorArt = {}) {
  const sample = createSmelterSample();
  let last = 0;
  return (rect: Rect) => {
    const now = performance.now();
    if (!last) last = now;
    if (now - last > 60000) last = now - 60000;
    while (now - last >= 1000) {
      sample.tick();
      last += 1000;
    }
    const s = sample.state(),
      active = !!s.remaining;
    const status = s.paused
      ? "Standby"
      : active
        ? "Casting"
        : s.done
          ? "Ready to collect"
          : s.available
            ? "Ready"
            : "Load ore";
    const description =
      s.cost +
      " " +
      s.input.toLowerCase() +
      "  →  " +
      s.yieldCount +
      " " +
      s.output.toLowerCase() +
      "  ·  " +
      s.seconds +
      " s";
    const redraw = (fn: () => void) => () => {
      fn();
      ui.invalidate();
    };
    const start = () => {
      sample.start();
      last = performance.now();
    };
    if (active && !s.paused) ui.invalidate();
    const { x, y, w, h } = rect;
    if (w < 560 || h < 340) {
      if (w < 190 || h < 188) {
        ui.text(
          "Enlarge the gallery to see the smelter.",
          x,
          y,
          13,
          palette.muted,
          w,
        );
        return;
      }
      drawManualProcessor(
        ui,
        { ...rect, h: 188 },
        {
          title: "Small smelter",
          status,
          recipe: description,
          progress: s.progress,
          input: {
            name: s.input,
            quantity: s.loaded,
            enabled: !active || s.paused,
            action: redraw(() => {
              if (s.paused) sample.pause();
              else {
                if (!s.available) sample.load();
                start();
              }
            }),
          },
          output: {
            name: s.output,
            quantity: s.done,
            enabled: s.done > 0,
            action: redraw(sample.collect),
          },
        },
      );
      return;
    }
    const wide = w >= 780;
    const showHistory = h >= 510;
    const body = Math.min(288, h - (showHistory ? 306 : 202));
    const top = y + 94,
      side = Math.floor(w * 0.275),
      middle = w - 2 * side;
    ui.panel({ x, y, w, h: 43 }, true);
    drawHudIcon(ui, { x: x + 12, y: y + 9, w: 25, h: 25 }, "flame", {
      color: palette.gold,
    });
    ui.text("Small smelter", x + 48, y + 9, 20, palette.text, 155);
    ui.text("SM-01   /   MANUAL", x + 202, y + 13, 13, palette.blue, w - 380);
    ui.text(
      status,
      x + w - 154,
      y + 11,
      16,
      active && !s.paused ? palette.green : palette.gold,
      144,
    );
    const pickWidth = Math.min(155, (w - 12) / 4.8);
    metals.forEach((m, i) =>
      ui.button(
        "metal-" + i,
        m[3],
        { x: x + i * (pickWidth + 4), y: y + 49, w: pickWidth, h: 34 },
        redraw(() => sample.choose(i)),
        {
          variant: "ghost",
          disabled: active,
          selected: s.id === m[2],
          description:
            "Switch recipe and return unsmelted ore and finished goods to inventory",
        },
      ),
    );
    ui.text(
      description,
      x + 3 * (pickWidth + 4) + 10,
      y + 57,
      14,
      palette.text,
      w - 3 * (pickWidth + 4) - 14,
    );
    for (const input of [true, false]) {
      const id = input ? s.source : s.id,
        n = input ? s.loaded : s.done;
      const a = input ? x : x + w - side;
      ui.panel({ x: a, y: top, w: side, h: body });
      ui.text(
        input ? "INPUT MATERIAL" : "OUTPUT PRODUCT",
        a + 12,
        top + 10,
        14,
        palette.blue,
        side - 24,
      );
      const pic = { x: a + 10, y: top + 33, w: side * 0.4, h: body - 100 };
      if (art[id]) drawGlassMedia(ui, pic, art[id]);
      else
        drawHudIcon(ui, pic, "cargo", {
          color: input ? palette.gold : palette.blue,
        });
      const b = a + side * 0.46;
      ui.text(
        input ? s.input : s.output,
        b,
        top + body * 0.32 - 5,
        wide ? 16 : 13,
        palette.text,
        side * 0.52,
      );
      ui.text(
        n + " / " + limit,
        b,
        top + body * 0.32 + 17,
        wide ? 21 : 15,
        palette.text,
        side * 0.52,
      );
      ui.bar({ x: a + 12, y: top + body - 59, w: side - 24, h: 11 }, n / limit);
      ui.button(
        input ? "processor-input" : "processor-output",
        input ? "Load  ×" + s.load : "Collect  ×" + n,
        { x: a + 12, y: top + body - 41, w: side - 24, h: 31 },
        redraw(input ? sample.load : sample.collect),
        { variant: "secondary", disabled: input ? !s.load || active : !n },
      );
    }
    const machine = { x: x + side + 35, y: top, w: middle - 70, h: body - 51 };
    if (art.smelter) drawGlassMedia(ui, machine, art.smelter);
    else drawHudIcon(ui, machine, "flame", { color: palette.gold });
    for (const dx of [side + 8, w - side - 31])
      ui.text("››", x + dx, top + body * 0.36, 26, palette.gold, 25);
    ui.text(
      active
        ? "Cycle  " + (s.batches - s.remaining + 1) + " / " + s.batches
        : "Cycle progress",
      x + side + 16,
      top + body - 43,
      14,
      palette.text,
      middle - 88,
    );
    ui.text(
      Math.round(s.progress * 100) + "%",
      x + w - side - 60,
      top + body - 43,
      14,
      palette.blue,
      48,
    );
    ui.bar(
      { x: x + side + 16, y: top + body - 20, w: middle - 32, h: 12 },
      s.progress,
      palette.gold,
    );
    const row = top + body + 9;
    const stats = [
      ["Power", (active && !s.paused ? kw : 0) + " kW"],
      ["Max output", +((60 * s.yieldCount) / s.seconds).toFixed(1) + " / min"],
      ["Cycle", s.seconds + " s"],
      ["Ore carried", sample.bag[s.source] + ""],
      ["Collected", sample.bag[s.id] + ""],
    ];
    stats.forEach(([name, value], i) => {
      const a = x + (i * w) / 5;
      ui.text(name, a + 6, row, 12, palette.blue, w / 5 - 10);
      ui.text(value, a + 6, row + 16, 16, palette.text, w / 5 - 10);
    });
    const by = row + 42;
    ui.button(
      "batch-minus",
      "−",
      { x, y: by, w: 36, h: 36 },
      redraw(() => sample.adjust(-1)),
      { disabled: active || s.batches <= 1, variant: "ghost" },
    );
    ui.text("× " + s.batches, x + 48, by + 8, 16, palette.text, 45);
    ui.button(
      "batch-plus",
      "+",
      { x: x + 92, y: by, w: 36, h: 36 },
      redraw(() => sample.adjust(1)),
      { disabled: active || s.batches >= s.available, variant: "ghost" },
    );
    const bw = (w - 152) / 3;
    const slot = (i: number) => ({
      x: x + 140 + i * (bw + 6),
      y: by,
      w: bw,
      h: 36,
    });
    ui.button("batch-start", "Start batch", slot(0), redraw(start), {
      disabled: active || s.available < s.batches,
      variant: "success",
    });
    ui.button(
      "batch-cancel",
      active ? "Cancel" : "Unload",
      slot(1),
      redraw(sample.unload),
      { disabled: !s.loaded && !active, variant: "danger" },
    );
    ui.button(
      "batch-hold",
      s.paused ? "Resume" : "Standby",
      slot(2),
      redraw(() => {
        sample.pause();
        last = performance.now();
      }),
      { disabled: !active, variant: "secondary" },
    );
    if (showHistory) {
      const gy = by + 50;
      for (const power of [false, true]) {
        const width = (w - 18) / 2;
        drawTraces(
          ui,
          {
            x: power ? x + width + 18 : x,
            y: gy,
            w: width,
            h: Math.min(174, y + h - gy),
          },
          [
            {
              label: power ? "Power draw" : "Output per second",
              color: power ? palette.gold : palette.blue,
              points: sample.history.map((v, i) => ({
                x: i + 1 - sample.history.length,
                y: power ? v.power : v.produced,
              })),
            },
          ],
          {
            start: -60,
            end: 0,
            unit: power ? "kW" : "units",
            ceiling: power ? kw : s.yieldCount,
          },
        );
      }
    }
  };
}
