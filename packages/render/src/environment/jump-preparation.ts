import type { Scene } from "@babylonjs/core/scene";
import { shaderBudget } from "../shader-budget";

/** The sky is visible at the start of charging. The wave comes later, and its
 * asynchronous pipeline may still be pending when the sky needs another turn.
 * `target`: both are prepared again when it is another one. */
export function createJumpPreparation(
  scene: Scene,
  sky: () => boolean,
  wave: () => boolean,
  target: () => unknown = () => 0,
) {
  let skyReady = false,
    waveReady = false,
    waveTurn = false,
    done: unknown;
  const ready = (off: boolean) => {
    const now = target();
    if (now !== done) skyReady = waveReady = false;
    done = now;
    return skyReady && (off || waveReady);
  };
  return {
    ready,
    step(urgent: boolean, off: boolean) {
      if (ready(off)) return;
      const budget = shaderBudget(scene);
      if (budget.due(urgent ? "next" : "background")) return;
      const start = performance.now();
      if (skyReady || (!off && !waveReady && waveTurn)) {
        waveReady = wave();
        waveTurn = false;
      } else {
        skyReady = sky();
        waveTurn = true;
      }
      budget.charge(start);
    },
  };
}
