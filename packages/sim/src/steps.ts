/** Work cut in small steps: each ends at a `yield`, so that the caller can go on later. */

/** All of it at once. */
export function finishSteps<T>(work: Generator<unknown, T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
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
