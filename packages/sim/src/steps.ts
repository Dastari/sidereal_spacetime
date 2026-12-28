/** Work cut in small steps: each ends at a `yield`, so that the caller can go on later. */

/** All of it at once. */
export function finishSteps<T>(work: Generator<unknown, T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
