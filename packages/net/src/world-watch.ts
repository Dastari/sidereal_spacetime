/** How long a connection may call itself ready while its shared world is not. */
export const WORLD_STUCK_MS = 10_000;

/** A connection whose account rows are back but whose world never arrives looks
 * alive and answers nothing: no movement, no other ships. That must count as a
 * lost connection, so that the session opens a new one and the player sees why. */
export function createWorldWatch(options: {
  ready(): boolean;
  onStuck(): void;
  limitMs?: number;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  return {
    start() {
      stop();
      if (options.ready()) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (!options.ready()) options.onStuck();
      }, options.limitMs ?? WORLD_STUCK_MS);
    },
    stop,
  };
}
