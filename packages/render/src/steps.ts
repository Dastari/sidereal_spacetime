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

// ---- The same with generators: each step ends at a `yield`.

/** All of it at once. */
export function finishSteps<T>(work: Generator<unknown, T>): T {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}
/** Goes on until it is done or the time is up, at least one step. Undefined:
 * not done yet. */
export function stepUntil<T>(work: Generator<unknown, T>, until: number) {
  do {
    const step = work.next();
    if (step.done) return step;
  } while (performance.now() < until);
  return undefined;
}
/** The steps of a part, which hand out what the caller hands out at each pause. */
export function* pausing<P, T>(
  pause: P,
  work: Generator<unknown, T>,
): Generator<P, T> {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    yield pause;
  }
}
