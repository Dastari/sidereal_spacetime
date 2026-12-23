/** So long the picture waits for its place after the connection is back. */
export const RESUME_MS = 6_000;

/**
 * Keeps what the picture shows while the connection is gone. When it is back,
 * the server first has to let the character in again, and until then its rows
 * say that nobody is aboard. The hold ends when the place is there again, or
 * after a while when it is another one now.
 */
export function createSceneHold<T>() {
  let shown: { key: string; scene: T } | undefined,
    held = false,
    backSince: number | undefined;
  return (
    live: { key: string; scene: T },
    /** `started`: the world has been shown to this account. */
    state: { started: boolean; ready: boolean; now: number },
  ): { key: string; scene: T; held: boolean } => {
    if (!state.started) held = false;
    else if (!state.ready) {
      held = true;
      backSince = undefined;
    } else if (held) {
      backSince ??= state.now;
      if (live.key === shown?.key || state.now - backSince >= RESUME_MS)
        held = false;
    }
    if (!held || !shown) shown = live;
    return { ...shown, held };
  };
}
