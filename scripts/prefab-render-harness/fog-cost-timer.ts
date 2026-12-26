/** Measure each submitted frame exactly once. Babylon's rolling counter can
 * still contain an earlier result, and skips frames while a read is pending.
 * Keep the engine's frame boundaries, but resolve a whole batch together. */
type Stamp = (encoder: GPUCommandEncoder) => void;
export interface TimerEngine {
  _gl?: WebGL2RenderingContext;
  _device?: GPUDevice;
  _timestampQuery?: {
    startFrame: Stamp;
    endFrame: Stamp;
    framesSuspended: boolean;
  };
}
export type Batch = (draw: () => void, frames: number) => Promise<number[]>;

export function cardTimer(
  engine: TimerEngine,
  expired: () => boolean,
): Batch | undefined {
  const { _device: device, _timestampQuery: hooks, _gl: gl } = engine;
  if (device && hooks && device.features.has("timestamp-query")) {
    return async (draw, frames) => {
      const count = frames * 2,
        size = count * 8,
        queries = device.createQuerySet({ type: "timestamp", count }),
        resolved = device.createBuffer({
          size,
          usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
        }),
        read = device.createBuffer({
          size,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
      const { startFrame, endFrame } = hooks;
      let i = 0;
      try {
        // These are the same empty timestamp passes Babylon records on its
        // upload and render encoders. A resize can insert an unmeasured frame.
        hooks.startFrame = (encoder) => {
          if (!hooks.framesSuspended)
            encoder
              .beginComputePass({
                timestampWrites: {
                  querySet: queries,
                  beginningOfPassWriteIndex: i++,
                },
              })
              .end();
        };
        hooks.endFrame = (encoder) => {
          if (!hooks.framesSuspended)
            encoder
              .beginComputePass({
                timestampWrites: {
                  querySet: queries,
                  endOfPassWriteIndex: i++,
                },
              })
              .end();
        };
        try {
          for (let n = 0; n < frames; n++) draw();
        } finally {
          Object.assign(hooks, { startFrame, endFrame });
        }
        if (i !== count) return [];
        const encoder = device.createCommandEncoder();
        encoder.resolveQuerySet(queries, 0, count, resolved, 0);
        encoder.copyBufferToBuffer(resolved, 0, read, 0, size);
        device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const ns = new BigUint64Array(read.getMappedRange());
        return Array.from(
          { length: frames },
          (_, j) => Number(ns[2 * j + 1]! - ns[2 * j]!) / 1e6,
        );
      } finally {
        read.destroy();
        resolved.destroy();
        queries.destroy();
      }
    };
  }
  const ext = gl?.getExtension("EXT_disjoint_timer_query_webgl2");
  if (!gl || !ext) return;
  return async (draw, frames) => {
    const queries: WebGLQuery[] = [];
    try {
      gl.getParameter(ext.GPU_DISJOINT_EXT);
      for (let i = 0; i < frames; i++) {
        const q = gl.createQuery();
        if (!q) return [];
        queries.push(q);
        gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
        try {
          draw();
        } finally {
          gl.endQuery(ext.TIME_ELAPSED_EXT);
        }
      }
      gl.flush();
      // WebGL only publishes availability after returning to the event loop.
      while (
        !gl.getQueryParameter(queries.at(-1)!, gl.QUERY_RESULT_AVAILABLE)
      ) {
        if (expired() || gl.isContextLost()) return [];
        await new Promise((done) => setTimeout(done, 1));
      }
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) return [];
      return queries.map((q) => gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
    } finally {
      for (const q of queries) gl.deleteQuery(q);
    }
  };
}
