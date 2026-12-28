/** Normal entry releases both Babylon owners. Forcing WebGL context loss on
 * the detached canvas also synchronizes the GPU queue of the new world. Leave
 * that context to the browser, and only force loss on a cancelled screen. */
export function releaseStage(
  gl: WebGLRenderingContext,
  scene: () => void,
  engine: () => void,
  moving?: () => boolean,
) {
  if (!moving) {
    scene();
    engine();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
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
    later(engine);
  });
}
