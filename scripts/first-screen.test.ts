import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { firstScreenCode, fontPreloads } from "./first-screen";

it("preloads only the initial canvas fonts at their emitted URLs", () => {
  const font = (source: string) => ({
    originalFileNames: [
      "../../packages/canvas-ui/src/fonts/" + source + ".woff2",
    ],
    fileName: "assets/" + source + "-12345678.woff2",
  });
  expect(
    fontPreloads([
      font("Rajdhani-Bold"),
      font("Rajdhani-Bold-more"),
      { ...font("Other"), originalFileNames: ["other/Other.woff2"] },
    ]),
  ).toEqual([
    expect.objectContaining({
      tag: "link",
      injectTo: "head",
      attrs: expect.objectContaining({
        rel: "preload",
        as: "font",
        crossorigin: true,
        fetchpriority: "low",
        href: "/assets/Rajdhani-Bold-12345678.woff2",
      }),
    }),
  ]);
});

/** Just enough of a browser: a page, a canvas and a server that answers or not. */
function browser({ importmap = true, answers = [] as number[], tries = 0 }) {
  const kept = new Map([["sidereal.first.tries", String(tries)]]),
    heard = new Map<string, (event: object) => void>(),
    shown: { said?: string; there: boolean } = { there: false },
    reload = vi.fn();
  const pen = new Proxy(
    {},
    { get: (_, key) => () => (key === "measureText" ? { width: 1 } : 0) },
  );
  const canvas = {
    style: {},
    getContext: () => pen,
    focus() {},
    setAttribute: (name: string, value: string) => {
      if (name === "aria-label") shown.said = value;
    },
    parentNode: { removeChild: () => (shown.there = false) },
  };
  const page = {
    style: {} as Record<string, string>,
    appendChild: () => (shown.there = true),
  };
  class XMLHttpRequest {
    status = 0;
    onload = () => {};
    onerror = () => {};
    open() {}
    send() {
      this.status = answers.shift() ?? 200;
      setTimeout(this.status ? this.onload : this.onerror);
    }
  }
  const scripts = { supports: () => importmap };
  const window: Record<string, unknown> = {
    innerWidth: 390,
    innerHeight: 844,
    HTMLScriptElement: scripts,
    addEventListener: (name: string, f: (event: object) => void) =>
      heard.set(name, f),
    removeEventListener: (name: string) => heard.delete(name),
  };
  const doc = {
    documentElement: page,
    createElement: () => canvas,
    cookie: "",
  };
  new Function(
    ..."window document sessionStorage location XMLHttpRequest HTMLScriptElement".split(
      " ",
    ),
    firstScreenCode(),
  )(
    window,
    doc,
    {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
    },
    { reload },
    XMLHttpRequest,
    scripts,
  );
  return {
    shown,
    page,
    reload,
    cookie: () => doc.cookie,
    tries: () => Number(kept.get("sidereal.first.tries")),
    lose: () =>
      heard.get("error")?.({ target: { tagName: "SCRIPT", type: "module" } }),
    start: () => (window.siderealStarted as () => void)(),
  };
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("says nothing on a good line, then speaks up, and goes when the game is here", () => {
  const b = browser({});
  expect(b.page.style.background).toBe("#02091b");
  vi.advanceTimersByTime(1900);
  expect(b.shown.there).toBe(false);
  vi.advanceTimersByTime(200);
  expect(b.shown.said).toContain("Loading the game");
  vi.advanceTimersByTime(18_000);
  expect(b.shown.said).toContain("Press Enter to load again");
  b.start();
  expect(b.shown.there).toBe(false);
  vi.advanceTimersByTime(60_000);
  expect(b.shown.there).toBe(false);
});

it("loads the page again when the program is lost, but only from a server that answers", () => {
  const b = browser({ answers: [0, 503, 200] });
  b.lose();
  expect(b.shown.said).toContain("Trying again");
  // The delivery then sends no differences to older files.
  expect(b.cookie()).toMatch(/^whole=1;/);
  vi.advanceTimersByTime(1100);
  expect(b.shown.said).toContain("No connection to the game");
  vi.advanceTimersByTime(4100);
  expect(b.reload).not.toHaveBeenCalled();
  vi.advanceTimersByTime(4100);
  expect(b.reload).toHaveBeenCalledOnce();
  expect(b.tries()).toBe(1);
  const next = browser({ tries: 1 });
  next.start();
  expect(next.tries()).toBe(0);
});

it("stops after three loads and leaves the next one to the player", () => {
  const b = browser({ tries: 3 });
  expect(b.shown.said).toContain("Trying again");
  b.lose();
  vi.advanceTimersByTime(60_000);
  expect(b.reload).not.toHaveBeenCalled();
  expect(b.shown.said).toContain("Press Enter to load again");
});

it("tells an old browser at once", () => {
  expect(browser({ importmap: false }).shown.said).toContain("too old");
});
