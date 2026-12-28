import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { gateLists, type GatePoints } from "./far-lists";

self.onmessage = async ({ data }: MessageEvent<GatePoints>) => {
  try {
    await MeshoptSimplifier.ready;
    const result = await gateLists(MeshoptSimplifier, data);
    self.postMessage(result, { transfer: result ? [result.all.buffer] : [] });
  } catch {
    self.postMessage(null);
  }
};
