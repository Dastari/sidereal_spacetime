/** Long work on the main thread, cut so that frames are drawn in between. */
export type Pause = () => Promise<void>;
const STEP_MS = 8;

/** `if (step.due()) await step.rest();` inside a loop. Without a pause it is never due. */
export function steps(pause?: Pause) {
  let since = performance.now();
  return {
    due: () => !!pause && performance.now() - since >= STEP_MS,
    async rest() {
      await pause?.();
      since = performance.now();
    },
  };
}
