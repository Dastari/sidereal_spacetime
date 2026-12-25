/** Waits for work on the knees (#1465). True when it is done, false when the server ended it before. */
export async function fieldWorkDone(
  ms: number,
  /** The server still shows it. */
  going: () => boolean,
  now = () => performance.now(),
) {
  const from = now();
  let seen = false;
  while (now() - from < ms) {
    await new Promise((next) => setTimeout(next, 200));
    if (going()) seen = true;
    // The first sign of it needs a moment to arrive.
    else if (seen || now() - from > 3_000) return false;
  }
  return true;
}
