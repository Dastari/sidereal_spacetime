// Isolated developer specimen. Never reads or writes a character inventory.
import { FACTORY_PROFILES, refineryRuns } from "@sidereal/content/factory";
import { FACILITIES, type Product } from "@sidereal/content/industry-core";
import { stepFactory, type Plant } from "@sidereal/sim/factory";
import { createProductionPanel, type ProcessorArt } from "./production-panel";
import type { CanvasUI } from "./toolkit";
import type { Rect } from "./layout";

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

export const sampleIron = catalog.get("iron-ingot")!;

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
  const history: { produced: number; power: number; minuteOutput: number }[] =
    [];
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
      if (history.length >= 60) history.shift();
      const minuteOutput = history.reduce(
        (sum, sample) => sum + sample.produced,
        produced,
      );
      history.push({ power, produced, minuteOutput });
    },
  };
}

export function smelterGallery(
  ui: CanvasUI,
  art: ProcessorArt = {},
  reduced = () =>
    globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
    false,
) {
  const sample = createSmelterSample();
  const panel = createProductionPanel(ui, reduced);
  const recipes = metals.map((m, i) => ({
    id: m[2],
    label: m[3],
    compact: ["Iron", "Nickel", "Copper"][i],
  }));
  let last = 0;
  return (rect: Rect) => {
    const now = performance.now();
    if (!last) last = now;
    if (now - last > 60000) last = now - 60000;
    while (now - last >= 1000) {
      sample.tick();
      last += 1000;
    }
    const state = sample.state();
    if (state.remaining && !state.paused && !reduced())
      state.progress = Math.min(
        1,
        state.progress + (now - last) / (state.seconds * 1000),
      );
    panel(rect, {
      ...sample,
      art,
      recipes,
      state,
      kw,
      limit,
      title: "Small smelter",
      machine: "smelter",
      process: "Casting",
      carried: sample.bag[state.source],
      collected: sample.bag[state.id],
      start() {
        sample.start();
        last = performance.now();
      },
      pause() {
        sample.pause();
        last = performance.now();
      },
    });
  };
}
