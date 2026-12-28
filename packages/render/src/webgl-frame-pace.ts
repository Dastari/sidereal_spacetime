import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Engine } from "@babylonjs/core/Engines/engine";

/** On a synchronous driver a link-status query can drain several expensive
 * pictures before it answers. After an actual stall, give the previous draw
 * a chance to finish between animation frames. The rest of the page, including
 * input, keeps running. Babylon still measures time between actual pictures. */
export function paceSlowLinks(engine: AbstractEngine) {
  if (
    engine.isWebGPU ||
    engine.customAnimationFrameRequester ||
    engine.getCaps().parallelShaderCompile
  )
    return;
  const gl = (engine as Engine)._gl as WebGL2RenderingContext;
  if (!gl?.fenceSync) return;
  const STALL_MS = 100,
    RECOVERY_MS = 10_000,
    MAX_WAIT_MS = 1000;
  let start = 0,
    until = 0,
    sent = 0,
    request = 0;
  let previous: WebGLSync | null = null;
  const release = () => {
    if (previous) gl.deleteSync(previous);
    previous = null;
  };
  engine.onBeforeShaderCompilationObservable.add(() => {
    start = performance.now();
  });
  engine.onAfterShaderCompilationObservable.add(() => {
    const now = performance.now();
    if (now - start >= STALL_MS) until = now + RECOVERY_MS;
  });
  const slow = (now: number) => now < until;
  engine.onEndFrameObservable.add(() => {
    if (engine.isDisposed || !slow(performance.now()) || gl.isContextLost())
      return;
    release();
    previous = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    sent = performance.now();
  });
  engine.onContextLostObservable.add(() => {
    previous = null;
  });
  const cancel = () => {
    cancelAnimationFrame(request);
    release();
  };
  engine.onDisposeObservable.addOnce(cancel);
  engine.customAnimationFrameRequester = {
    requestAnimationFrame(frame: FrameRequestCallback) {
      const poll = (time: number) => {
        // No blocking wait, and never rely on a fence for forward progress.
        const now = performance.now();
        if (
          previous &&
          now - sent < MAX_WAIT_MS &&
          gl.clientWaitSync(previous, 0, 0) === gl.TIMEOUT_EXPIRED
        ) {
          // A long queue would block the next synchronous link again.
          if (now - sent >= STALL_MS) until = now + RECOVERY_MS;
          request = requestAnimationFrame(poll);
          return;
        }
        release();
        frame(time);
      };
      request = requestAnimationFrame(poll);
      return request;
    },
    cancelAnimationFrame: cancel,
  };
  return slow;
}
