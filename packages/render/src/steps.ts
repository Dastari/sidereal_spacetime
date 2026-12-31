/** Long work on the main thread, cut so that frames are drawn in between. */
export type Pause = (() => Promise<void>) & { readonly stepMs?: number };
const STEP_MS = 8;

/** `if (step.due()) await step.rest();` inside a loop. Without a pause it is never due. */
export function steps(pause?: Pause) {
  let since = performance.now();
  const rest: Pause = async () => {
    await pause?.();
    since = performance.now();
  };
  if (pause) {
    Object.defineProperty(rest, "stepMs", {
      get: () => pause.stepMs,
      enumerable: true,
    });
  }
  return {
    due: () =>
      !!pause && performance.now() - since >= (pause.stepMs ?? STEP_MS),
    rest,
  };
}

// ---- The same with generators: each step ends at a `yield`.

export { finishSteps, stepUntil } from "@sidereal/sim/steps";
/** The steps of a part, which hand out what the caller hands out at each pause.
 * When the caller is given up, so is the part. */
export function* pausing<P, T>(
  pause: P,
  work: Generator<unknown, T>,
): Generator<P, T> {
  try {
    for (;;) {
      const step = work.next();
      if (step.done) return step.value;
      yield pause;
    }
  } finally {
    work.return(undefined as T);
  }
}
