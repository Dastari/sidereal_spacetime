/**
 * Tells an open tab that a newer release is live. The names of the program files
 * change with every release, so the page itself says which one it belongs to.
 */
const CHECK_MS = 5 * 60_000,
  /** Coming back to the tab again and again asks no more often than this. */
  REST_MS = 60_000,
  /** Nothing else has to happen for this long before the message shows. */
  CALM_MS = 3_000,
  LATER_MS = 30 * 60_000,
  LOOK_MS = 500;

/** The program files that a page names, or nothing for any other page. */
export const programOf = (page: string) =>
  [...page.matchAll(/<script\b[^>]*?\ssrc="(\/assets\/[^"]+\.js)"/g)]
    .map(([, name]) => name)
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
  show: (later: () => void) => { dispose: () => void };
  now?: () => number;
};
export function createReleaseWatch(options: ReleaseWatchOptions) {
  const own = programOf(options.page),
    now = options.now ?? (() => performance.now());
  let asked = now(),
    asking = false,
    newer = false,
    disposed = false;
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
    if (!newer || options.busy()) {
      calmSince = undefined;
      return hide();
    }
    calmSince ??= now();
    if (shown || now() - calmSince < CALM_MS || now() < quietUntil) return;
    shown = options.show(later);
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
    page: [...document.querySelectorAll("script[src]")]
      .map((script) => `<script src="${script.getAttribute("src")}"></script>`)
      .join(""),
    read: async () => {
      const answer = await fetch("/", { cache: "no-cache" });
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
  return () => {
    window.removeEventListener("focus", back);
    document.removeEventListener("visibilitychange", back);
    window.removeEventListener("vite:preloadError", missing);
    clearInterval(checking);
    clearInterval(looking);
    watch.dispose();
  };
}
