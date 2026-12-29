import { buffersOf, runRockJob, type RockJob } from "./job";

const HEARTBEAT_MS = 1_000;

/** Pictures only. What a rock is and what is left of it comes from the server. */
self.onmessage = ({ data }: MessageEvent<{ id: number; job: RockJob }>) => {
  const from = performance.now();
  let lastPulse = from;
  const pulse = () => {
    const now = performance.now();
    if (now - lastPulse >= HEARTBEAT_MS) {
      lastPulse = now;
      self.postMessage({ id: data.id, alive: true });
    }
  };
  try {
    const rocks = runRockJob(data.job, pulse);
    self.postMessage(
      { id: data.id, rocks, ms: performance.now() - from },
      { transfer: buffersOf(rocks) },
    );
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error) });
  }
};
