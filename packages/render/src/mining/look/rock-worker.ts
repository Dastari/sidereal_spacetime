import { buffersOf, runRockJob, type RockJob } from "./job";

/** Pictures only. What a rock is and what is left of it comes from the server. */
self.onmessage = ({ data }: MessageEvent<{ id: number; job: RockJob }>) => {
  try {
    const rocks = runRockJob(data.job);
    self.postMessage({ id: data.id, rocks }, { transfer: buffersOf(rocks) });
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error) });
  }
};
