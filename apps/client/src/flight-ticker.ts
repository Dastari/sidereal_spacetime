type Ticker = {
  onmessage: ((event: MessageEvent) => void) | null;
  terminate(): void;
};
/** Run the helm step from a worker timer only while a flight continues behind a
 * hidden tab. It sends the same checked input as the visible page. */
export function createFlightTicker(
  step: () => void,
  start: () => Ticker = () =>
    new Worker(new URL("./flight-ticker.worker.ts", import.meta.url), {
      type: "module",
    }),
) {
  let worker: Ticker | undefined;
  return {
    get running() {
      return !!worker;
    },
    sync(needed: boolean) {
      if (needed === !!worker) return;
      if (!needed) {
        worker!.terminate();
        worker = undefined;
        return;
      }
      try {
        worker = start();
        worker.onmessage = step;
      } catch {
        // The page timer still runs, only slower.
        worker = undefined;
      }
    },
    dispose() {
      worker?.terminate();
      worker = undefined;
    },
  };
}
