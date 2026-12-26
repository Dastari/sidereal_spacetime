import type { Engine } from "@babylonjs/core/Engines/engine";
import "@babylonjs/core/Engines/AbstractEngine/abstractEngine.timeQuery";
import "@babylonjs/core/Engines/Extensions/engine.query";
import {
  PRESETS,
  QUALITY,
  recommendation,
  FIND_KEY,
  RECOMMENDATION_KEY,
  type Preset,
} from "./quality-presets";

export function median(samples: readonly number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length
    ? (sorted[mid]! + sorted[Math.floor((sorted.length - 1) / 2)]!) / 2
    : Infinity;
}
export interface Trial {
  frames: number[];
  gpu: number[];
  cpu: number[];
}
/** RAF includes the wait for refresh. Allow scheduling jitter but require
 * spare time in the actual submission and, when available, the GPU work. */
export function bestPreset(
  trials: Record<Preset, Trial>,
  refreshMs: number,
  modest: boolean,
): Preset {
  const budget = Math.max(1000 / 60, Math.min(1000 / 30, refreshMs));
  for (const name of [...PRESETS].reverse()) {
    if (modest && (name === "high" || name === "ultra")) continue;
    const { frames, cpu, gpu } = trials[name];
    if (frames.length < 8 || median(frames) > budget * 1.05) continue;
    if (
      median(cpu) > budget * 0.8 ||
      (gpu.length && median(gpu) > budget * 0.8)
    )
      continue;
    if (!gpu.length && name === "ultra" && median(cpu) > budget * 0.5) continue;
    return name;
  }
  return "low";
}

/** The already loaded hangar supplies fixed lighting, a mirror and the character
 * meshes. Never start another engine or hold up the player's entry. */
export function measureHangar(
  engine: Engine,
  storage: Storage | undefined,
  coarse: boolean,
) {
  if (!storage) return;
  try {
    if (recommendation(storage) && !storage.getItem(FIND_KEY)) return;
  } catch {
    return;
  }
  const renderer = engine.getGlInfo().renderer;
  const modest =
    coarse ||
    /intel|iris|uhd|apple|mali|adreno|radeon.*graphics|swiftshader/i.test(
      renderer,
    );
  try {
    storage.setItem("sidereal.graphics.modest", modest ? "yes" : "no");
  } catch {
    return;
  }
  const trial = (): Trial => ({ frames: [], gpu: [], cpu: [] });
  const trials = {
    low: trial(),
    medium: trial(),
    high: trial(),
    ultra: trial(),
  };
  const turns: number[] = [];
  let prior = 0,
    elapsed = 0,
    step = 0,
    done = false,
    lastQuery = -1,
    capturing = false;
  const stop = () => {
    if (capturing) engine.captureGPUFrameTime(false);
    capturing = false;
    prior = 0;
  };
  return {
    get active() {
      return !done;
    },
    get status() {
      return done
        ? "Recommended graphics · " + recommendation(storage)?.toUpperCase()
        : "Checking graphics · " +
            Math.ceil(10 - (step * 2500 + elapsed) / 1000) +
            " s left";
    },
    get preset() {
      return QUALITY[PRESETS[step]!];
    },
    stop,
    frame(now: number, cpu: number) {
      if (done) return;
      if (
        !prior &&
        engine.getCaps().timerQuery &&
        !/swiftshader/i.test(renderer)
      ) {
        engine.captureGPUFrameTime(true);
        capturing = true;
      }
      const dt = prior ? now - prior : 0;
      prior = now;
      if (dt <= 0) return;
      elapsed += dt;
      turns.push(dt);
      if (elapsed > 400) {
        const trial = trials[PRESETS[step]!];
        trial.frames.push(dt);
        trial.cpu.push(cpu);
        const counter = capturing ? engine.getGPUFrameTimeCounter() : undefined;
        // The GPU may report a result several frames later. Count it only once.
        if (counter && counter.count !== lastQuery && counter.current > 0) {
          lastQuery = counter.count;
          trial.gpu.push(counter.current / 1e6);
        }
      }
      if (elapsed < 2500) return;
      elapsed = 0;
      if (++step < PRESETS.length) return;
      done = true;
      stop();
      // Fastest sustained cadence is a lower bound on the panel's refresh.
      const refresh = turns.sort((a, b) => a - b)[
        Math.floor(turns.length * 0.1)
      ]!;
      const choice = bestPreset(trials, refresh, modest);
      try {
        storage!.setItem(RECOMMENDATION_KEY, choice);
        storage!.removeItem(FIND_KEY);
      } catch {
        /* Storage became unavailable. */
      }
    },
  };
}
