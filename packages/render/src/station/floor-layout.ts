import { stepUntil } from "../steps";

/** A station waits for its lettering before opening. Let the browser work on
 * layout between pictures, even when the last picture took hundreds of ms. */
export function scheduleFloorLayout(
  work: Generator<void, unknown>,
  ready: () => void,
  failed: (error: unknown) => void,
) {
  const run = () => {
    try {
      if (stepUntil(work, performance.now() + 3)) ready();
      else timer = setTimeout(run);
    } catch (error) {
      failed(error);
    }
  };
  let timer = setTimeout(run);
  return () => clearTimeout(timer);
}
