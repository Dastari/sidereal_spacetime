import { expect, it } from "vitest";
import type { DownloadState } from "@sidereal/render/asset-downloads";
import { createLoadProgress } from "@sidereal/render/load-progress";
import {
  amountText,
  createEntryProgress,
  failureText,
  QUIET_S,
  STUCK_S,
} from "./entry-progress";

function setup(saved?: string) {
  let now = 0;
  const store = new Map<string, string>(
    saved ? [["sidereal.entry.seconds.v1", saved]] : [],
  );
  const load = createLoadProgress(() => now);
  let files: DownloadState = { bytes: 0, waiting: [] };
  const progress = createEntryProgress({
    load,
    downloads: () => files,
    now: () => now,
    store: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => void store.set(key, value),
    },
  });
  return {
    load,
    progress,
    store,
    set files(next: DownloadState) {
      files = next;
    },
    /** Lets time pass as frames do and returns every picture of the bar. */
    run(seconds: number) {
      const seen = [];
      for (const end = now + seconds * 1000; now < end; now += 50)
        seen.push(progress.read());
      return seen;
    },
  };
}

it("one bar over the whole way: it never goes back, never stands still and never says 100 early", () => {
  const f = setup();
  const seen: number[] = [];
  const run = (seconds: number) =>
    seen.push(...f.run(seconds).map(({ fraction }) => fraction));
  f.load.begin("program");
  f.files = {
    bytes: 1e6,
    total: 2e6,
    rate: 1e6,
    waiting: ["/assets/App-12345678.js"],
  };
  run(2);
  f.load.end("program");
  f.load.begin("connect");
  // More files turn up: the total grows, the bar must not fall.
  f.files = {
    bytes: 2e6,
    total: 9e6,
    rate: 1e6,
    waiting: ["/assets/station/kit-r001/hull.glb"],
  };
  run(3);
  f.load.end("connect");
  f.load.begin("join");
  f.load.end("join");
  f.load.begin("place");
  f.load.begin("finish");
  f.files = { bytes: 9e6, total: 9e6, waiting: [] };
  run(20);
  expect(seen.every((v, i) => !i || v >= seen[i - 1]!)).toBe(true);
  for (let i = 20; i < seen.length; i += 20)
    expect(seen[i]).toBeGreaterThan(seen[i - 20]!);
  expect(Math.max(...seen)).toBeLessThan(1);
  expect(seen.at(-1)).toBeGreaterThan(0.6);
});

it("says in plain words what happens, with amounts only while bytes come in", () => {
  const f = setup();
  f.load.begin("program");
  expect(f.run(1).at(-1)!.label).toBe("Starting the game");
  f.load.end("program");
  f.load.begin("place");
  f.files = {
    bytes: 12.4e6,
    total: 38e6,
    rate: 6.4e6,
    waiting: ["/assets/station/kit-r001/hull.glb"],
  };
  f.run(1);
  expect(f.run(3).at(-1)).toMatchObject({
    label: "Downloading station parts",
    detail: "12.4 of 38.0 MB · 6.4 MB/s · 4 s left",
  });
  f.files = { bytes: 38e6, total: 38e6, waiting: [] };
  f.load.advance("place", 0.5, "Market Row");
  const last = f.run(1).at(-1)!;
  expect(last.label).toBe("Building Market Row");
  expect(last.detail).toBeUndefined();
});

it("leaves out what it does not know", () => {
  const known = { bytes: 4e5, waiting: [] };
  expect(amountText(known, true)).toBe("0.4 MB");
  expect(amountText({ ...known, rate: 34_000 }, true)).toBe("0.4 MB · 34 kB/s");
  expect(amountText({ ...known, total: 9e6, rate: 1e5 }, false)).toBe(
    "0.4 of 9.0 MB · 0.1 MB/s",
  );
});

it("names what it waits for after a while and then offers to start again", () => {
  const f = setup();
  f.load.begin("connect");
  expect(f.run(QUIET_S - 1).at(-1)!.detail).toBeUndefined();
  expect(f.run(2).at(-1)!.detail).toMatch(/server has not answered/);
  expect(f.run(STUCK_S - QUIET_S).at(-1)!.stuck).toBe(true);
  f.load.end("connect");
  expect(f.run(1).at(-1)!.stuck).toBe(false);
  f.load.begin("finish");
  f.load.advance("finish", 0.2, undefined, ["station-sign:3", "crew-hair"]);
  expect(f.run(QUIET_S + 1).at(-1)!.detail).toMatch(
    /^Still waiting for signs and screens and characters · \d+ s$/,
  );
});

it("says at once that a file is asked for again, or that the line is gone", () => {
  let offline = false;
  const progress = createEntryProgress({
    load: { steps: () => [], quiet: () => 0 },
    downloads: () => ({ bytes: 0, waiting: [], again: true }),
    offline: () => offline,
  });
  expect(progress.read().detail).toMatch(/did not arrive. Trying again/);
  offline = true;
  expect(progress.read().detail).toMatch(/offline/);
});

it("starts at the true place when it comes back on screen", () => {
  const f = setup();
  for (const step of ["program", "connect", "join", "space"] as const) {
    f.load.begin(step);
    f.load.end(step);
  }
  f.progress.restart();
  expect(f.progress.read().fraction).toBeGreaterThan(0.3);
});

it("measures a deck change without counting sign-in and the previous world", () => {
  const f = setup();
  for (const step of [
    "program",
    "connect",
    "join",
    "space",
    "crew",
    "finish",
  ] as const) {
    f.load.begin(step);
    f.load.end(step);
  }
  f.load.begin("place");
  f.progress.restart(true);
  expect(f.progress.read().fraction).toBe(0);
  expect(f.run(1).at(-1)!.fraction).toBeGreaterThan(0);
});

it("weighs the steps by the times of the last entry on this computer", () => {
  const f = setup();
  f.load.begin("finish");
  f.run(30);
  f.load.end("finish");
  f.progress.finish();
  const saved = [...f.store.values()][0]!;
  expect(JSON.parse(saved).finish).toBeGreaterThan(18);
  const next = setup(saved);
  next.load.begin("program");
  next.load.end("program");
  expect(next.progress.read().fraction).toBeLessThan(0.1);
  expect(setup("not json").progress.read().fraction).toBeLessThan(0.1);
});

it("names the file that failed, and keeps other reasons readable", () => {
  expect(
    failureText(
      "Ship model could not load: Error: HTTP 404",
      "/assets/station/kit-r001/hull.glb",
    ),
  ).toBe(
    "The file hull.glb (station parts) did not arrive. Check your connection and try again.",
  );
  for (const words of [
    "Failed to fetch dynamically imported module: https://game/assets/src-x1.js",
    "error loading dynamically imported module: https://game/assets/src-x1.js",
  ])
    expect(failureText(words)).toMatch(/^The file src-x1.js \(the game\) did/);
  expect(
    failureText(
      "Failed to fetch",
      `/assets/ship/${"0123456789abcdef".repeat(4)}.bin`,
    ),
  ).toMatch(/^The file 01234567….bin \(ship parts\) did/);
  for (const words of ["Failed to fetch", "Importing a module script failed."])
    expect(failureText(words)).toMatch(/^A part of the game did not arrive/);
  expect(
    failureText(
      "Ship model could not load: Unable to load from /assets/crew/body.glb?v=1: Error status: 0",
    ),
  ).toMatch(/^The file body.glb \(characters and clothing\) did not arrive/);
  expect(failureText("Error: Station plan k@2 cannot be drawn")).toBe(
    "Station plan k@2 cannot be drawn",
  );
});
