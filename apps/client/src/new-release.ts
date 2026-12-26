/**
 * Tells an open tab that a newer release is live. The names of the program files
 * change with every release, so the page itself says which one it belongs to.
 */
const RELOAD_KEY = "sidereal.entry.reloadedFrom";
const CHECK_MS = 5 * 60_000,
  /** Coming back to the tab again and again asks no more often than this. */
  REST_MS = 60_000,
  /** Nothing else has to happen for this long before the message shows. */
  CALM_MS = 3_000,
  LATER_MS = 30 * 60_000,
  LOOK_MS = 500,
  /** A lost connection is often a release. It asks this often then, */
  OUTAGE_MS = 10_000,
  /** and this long after, for a page that follows its world. */
  AFTER_MS = 2 * 60_000;

/**
 * The program files that a page names, or nothing for any other page. The parts
 * loaded later have their names in the import map alone, and a release may
 * change nothing but one of them.
 */
export const programOf = (page: string) =>
  [
    ...page.matchAll(
      /<script\b[^>]*?\ssrc="(\/assets\/[^"]+\.js)"|<script type="importmap">([^<]*)/g,
    ),
  ]
    .map(([, name, map]) => name ?? map)
    .sort()
    .join(" ");

export type ReleaseWatchOptions = {
  /** The page this tab was opened with. */
  page: string;
  /** Reads the page as it is on the server now. */
  read: () => Promise<string | undefined>;
  hidden: () => boolean;
  /** Flying, fighting, loading or in a window. */
  busy: () => boolean;
  /** `interrupted`: the connection had dropped, so the player has seen it happen. */
  show: (later: () => void, interrupted: boolean) => { dispose: () => void };
  now?: () => number;
};
export function createReleaseWatch(options: ReleaseWatchOptions) {
  const own = programOf(options.page),
    now = options.now ?? (() => performance.now());
  let asked = now(),
    asking = false,
    newer = false,
    disposed = false,
    lost = false,
    interrupted = false,
    alertUntil = -Infinity;
  let calmSince: number | undefined,
    quietUntil = -Infinity;
  let shown: { dispose: () => void } | undefined;
  const hide = () => {
    shown?.dispose();
    shown = undefined;
  };
  const later = () => {
    quietUntil = now() + LATER_MS;
    hide();
  };
  const look = () => {
    if (disposed) return;
    if (lost || now() < alertUntil) void check(OUTAGE_MS);
    // While it lasts, the outage has its own message. After it a helm or a
    // fight is no reason to wait: the old page may not fit the new world.
    if (!newer || lost || (options.busy() && !interrupted)) {
      calmSince = undefined;
      return hide();
    }
    calmSince ??= now();
    if (shown || now() - calmSince < CALM_MS || now() < quietUntil) return;
    shown = options.show(later, interrupted);
  };
  /** `rest` is how long ago the last question must be. */
  const check = async (rest = REST_MS) => {
    // The development server has no release.
    if (!own || disposed || asking || options.hidden() || now() - asked < rest)
      return;
    asking = true;
    asked = now();
    try {
      const live = programOf((await options.read()) ?? "");
      // Anything but the page of the game says nothing, such as an error page.
      if (live) newer = live !== own;
      if (newer && (lost || now() < alertUntil)) interrupted = true;
    } catch {
      // No connection. The next check asks again.
    } finally {
      asking = false;
    }
    look();
  };
  return {
    check,
    look,
    /** A stopped load is the only time the tab may update itself. Read the
     * page afresh, even if a previous check had found a newer release. */
    async recoverLoad(stillStopped: () => boolean) {
      if (!own || disposed) return;
      try {
        const live = programOf((await options.read()) ?? "");
        if (!live || live === own || disposed || !stillStopped()) return;
        // Keep the guard until a successful entry, even across a rollback.
        if (sessionStorage.getItem(RELOAD_KEY)) return;
        sessionStorage.setItem(RELOAD_KEY, own);
        if (sessionStorage.getItem(RELOAD_KEY) === own) location.reload();
      } catch {
        // Offline or storage blocked. Leave Try again to the player.
      }
    },
    enteredWorld() {
      try {
        sessionStorage.removeItem(RELOAD_KEY);
      } catch {
        // Storage is optional.
      }
    },
    get newer() {
      return newer;
    },
    /** The connection to the world dropped, or is back. */
    outage(on: boolean) {
      lost = on;
      alertUntil = on ? Infinity : now() + AFTER_MS;
      void check(0);
      look();
    },
    dispose() {
      disposed = true;
      hide();
    },
  };
}

/** Watches for the life of the page. */
export function watchForRelease(
  options: Pick<ReleaseWatchOptions, "busy" | "show">,
) {
  const watch = createReleaseWatch({
    ...options,
    page: [
      ...document.querySelectorAll('script[src], script[type="importmap"]'),
    ]
      .map((script) =>
        script.hasAttribute("src")
          ? `<script src="${script.getAttribute("src")}"></script>`
          : `<script type="importmap">${script.textContent}</script>`,
      )
      .join(""),
    read: async () => {
      const answer = await fetch("/", { cache: "no-store" });
      return answer.ok ? answer.text() : undefined;
    },
    hidden: () => document.hidden,
  });
  const back = () => void watch.check();
  // A part of the program that is gone from the server means a new release.
  const missing = () => void watch.check(0);
  window.addEventListener("focus", back);
  document.addEventListener("visibilitychange", back);
  window.addEventListener("vite:preloadError", missing);
  const checking = setInterval(() => void watch.check(CHECK_MS), REST_MS),
    looking = setInterval(watch.look, LOOK_MS);
  return {
    outage: watch.outage,
    recoverLoad: watch.recoverLoad,
    enteredWorld: watch.enteredWorld,
    get newer() {
      return watch.newer;
    },
    dispose() {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("vite:preloadError", missing);
      clearInterval(checking);
      clearInterval(looking);
      watch.dispose();
    },
  };
}
