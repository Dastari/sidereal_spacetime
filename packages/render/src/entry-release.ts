/** The roster has its own GPU context. Looking up a WebGL extension at
 * disposal can wait for every queued draw, including the world's first frames.
 * Obtain it before drawing. Leave a full turn between scene and engine cleanup. */
export function stageRelease(gl: WebGLRenderingContext) {
  let context = gl.getExtension("WEBGL_lose_context");
  return {
    restored() {
      context = gl.getExtension("WEBGL_lose_context");
    },
    release(scene: () => void, engine: () => void, moving?: () => boolean) {
      const finish = () => {
        engine();
        context?.loseContext();
      };
      if (!moving) {
        scene();
        finish();
        return;
      }
      const later = (run: () => void) => {
        const check = () => {
          if (moving() && !document.hidden) setTimeout(schedule, 250);
          else run();
        };
        const schedule = () => {
          if (typeof requestIdleCallback === "function")
            requestIdleCallback(check, { timeout: 1000 });
          else check();
        };
        setTimeout(schedule, 50);
      };
      later(() => {
        scene();
        later(finish);
      });
    },
  };
}
