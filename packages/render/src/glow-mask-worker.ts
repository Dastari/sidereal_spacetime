import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { createMaskBuilder, type MaskJob } from "./glow-mask-geometry";

const build = createMaskBuilder(MeshoptSimplifier);
self.onmessage = async ({ data }: MessageEvent<MaskJob>) => {
  try {
    await MeshoptSimplifier.ready;
    const mask = build(data);
    self.postMessage(mask, {
      transfer: [mask.positions.buffer, mask.indices.buffer],
    });
  } catch {
    self.postMessage(null);
  }
};
