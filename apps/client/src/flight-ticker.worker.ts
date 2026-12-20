/** Browsers slow page timers in a background tab to one per second, and later to
 * one per minute. A worker timer keeps an engaged flight's input lease fresh. */
setInterval(() => postMessage(0), 50);
