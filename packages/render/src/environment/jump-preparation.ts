import type { Scene } from "@babylonjs/core/scene";
import { shaderBudget } from "../shader-budget";

/** The sky is visible at the start of charging. The wave comes later, and its
 * asynchronous pipeline may still be pending when the sky needs another turn. */
export function createJumpPreparation(
  scene: Scene,
  sky: () => boolean,
  wave: () => boolean,
) {
  let skyReady = false,
    waveReady = false,
    waveTurn = false;
  return {
    ready: (off: boolean) => skyReady && (off || waveReady),
    step(urgent: boolean, off: boolean) {
      if (skyReady && (off || waveReady)) return;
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
