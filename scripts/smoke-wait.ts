/** Waits until something has arrived, or fails with what was missing. */
export async function waitUntil(
  predicate: () => boolean,
  message: string,
  timeout = 20000,
) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw Error("Timeout: " + message);
}
