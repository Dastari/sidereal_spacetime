import { expect, it, vi } from "vitest";
import {
  createInFlightRequests,
  fetchAhead,
  createDownloads,
  type AssetList,
} from "./asset-downloads";

const list: AssetList = {
  "/assets/station": { "hull.glb": [1000, 4000, "0123456789ab"] },
  "/assets/crew/r1": { "body.glb": [2000, 2000] },
};
function setup(files: AssetList | undefined = list, others: string[] = []) {
  let now = 10_000;
  const downloads = createDownloads(
    () => files,
    () => now,
    () => others,
  );
  return { downloads, wait: (ms: number) => (now += ms), now: () => now };
}

it("puts the hash of a file into its address, once, and leaves the rest alone", () => {
  const { downloads } = setup();
  const url = downloads.address("/assets/station/hull.glb");
  expect(url).toBe("/assets/station/hull.glb?v=0123456789ab");
  expect(downloads.address(url)).toBe(url);
  for (const same of [
    "/assets/crew/r1/body.glb",
    "/assets/unknown.glb",
    "blob:x",
    "https://elsewhere/assets/station/hull.glb",
  ])
    expect(downloads.address(same)).toBe(same);
  expect(
    createDownloads(() => undefined).address("/assets/station/hull.glb"),
  ).toBe("/assets/station/hull.glb");
});

it("keeps fleet addresses and progress exact with short and full keys", () => {
  const fleet = "/assets/ship-components/fleet/plain";
  const prefix = "0123456789ab";
  const first = prefix + "0".repeat(52) + ".bin";
  const second = prefix + "1".repeat(52) + ".bin";
  const { downloads } = setup({
    [fleet]: {
      [prefix]: [100, 400, prefix],
      [second]: [200, 800, "fedcba987654"],
    },
  });
  const url = downloads.address(`${fleet}/${first}`);
  expect(url).toBe(`${fleet}/${first}?v=${prefix}`);
  expect(downloads.address(`${fleet}/${second}`)).toBe(
    `${fleet}/${second}?v=fedcba987654`,
  );
  downloads.begin(url);
  downloads.begin(`${fleet}/${second}`);
  downloads.progress(url, 200);
  expect(downloads.state()).toMatchObject({ bytes: 50, total: 300 });
});

it("counts packed bytes of files on their way, then what really came", () => {
  const { downloads, wait, now } = setup();
  downloads.begin("/assets/station/hull.glb?v=0123456789ab");
  downloads.begin("/assets/crew/r1/body.glb");
  wait(600);
  downloads.progress("/assets/station/hull.glb?v=0123456789ab", 2000);
  expect(downloads.state()).toMatchObject({
    bytes: 500,
    total: 3000,
    waiting: ["/assets/station/hull.glb", "/assets/crew/r1/body.glb"],
  });
  downloads.end("/assets/station/hull.glb", 1100, 1000, now() - 600, now());
  wait(600);
  const { bytes, total, rate } = downloads.state();
  expect([bytes, total]).toEqual([1100, 3100]);
  expect(rate).toBeGreaterThan(500);
  wait(10_000);
  expect(downloads.state().rate).toBeUndefined();
});

it("shows no amount and no speed for files out of the browser's cache", () => {
  const { downloads, wait } = setup();
  for (const url of ["/assets/station/hull.glb", "/assets/crew/r1/body.glb"])
    downloads.begin(url);
  wait(50);
  downloads.end("/assets/station/hull.glb", 0, 1000);
  // Asked again and still good: an answer without the file.
  downloads.end("/assets/crew/r1/body.glb", 300, 2000);
  wait(700);
  expect(downloads.state()).toEqual({
    again: false,
    bytes: 0,
    total: undefined,
    rate: undefined,
    waiting: [],
    failed: undefined,
  });
});

it("knows the parts of the program that the browser loads, and names a failed file", () => {
  const { downloads } = setup(list, ["https://x/assets/crew/r1/body.glb"]);
  downloads.begin("/assets/station/hull.glb");
  downloads.fail("/assets/station/hull.glb");
  expect(downloads.state()).toMatchObject({
    waiting: ["/assets/crew/r1/body.glb"],
    failed: "/assets/station/hull.glb",
  });
  downloads.end("https://x/assets/crew/r1/body.glb", 2100, 2000);
  downloads.end("/assets/station/hull.glb", 1100, 1000);
  expect(downloads.state()).toMatchObject({ waiting: [], failed: undefined });
});

it("a roster switch drops the old requests and immediately reclaims shared files", async () => {
  const requests: AbortSignal[] = [];
  vi.stubGlobal("siderealAssets", list);
  vi.stubGlobal(
    "fetch",
    (_url: string, { signal }: { signal: AbortSignal }) => {
      requests.push(signal);
      return new Promise<Response>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    },
  );
  try {
    const release = fetchAhead(["old", "common"]);
    release();
    expect(requests.every((s) => s.aborted)).toBe(true);
    const next = fetchAhead(["common", "new"]);
    expect(requests).toHaveLength(4);
    await new Promise((resolve) => setTimeout(resolve, 0));
    fetchAhead(["common"])();
    expect(requests).toHaveLength(4);
    expect(requests[2]!.aborted).toBe(false);
    next();
    expect(requests.every((s) => s.aborted)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("shares concurrent in-flight requests and retains nothing after settlement", async () => {
  const inflight = createInFlightRequests<Uint8Array>();
  let release!: (bytes: Uint8Array) => void;
  const loader = vi.fn(
    () =>
      new Promise<Uint8Array>((resolve) => {
        release = resolve;
      }),
  );

  const a = inflight.run("/assets/a.glb", loader);
  const b = inflight.run("/assets/a.glb", loader);
  expect(loader).toHaveBeenCalledTimes(1);
  expect(inflight.size()).toBe(1);

  const bytes = new Uint8Array([1, 2, 3, 4]);
  release(bytes);
  const [ra, rb] = await Promise.all([a, b]);
  expect(ra.value).toBe(bytes);
  expect(rb.value).toBe(bytes);
  expect(ra.shared).toBe(true);
  expect(rb.shared).toBe(true);
  // Zero retained bytes / entries after completion.
  expect(inflight.size()).toBe(0);

  // Subsequent sequential request runs fresh (no JS byte cache; browser HTTP cache serves it).
  const single = await inflight.run("/assets/a.glb", async () => bytes);
  expect(single.shared).toBe(false);
  expect(inflight.size()).toBe(0);
});

it("isolates waiter aborts and retries cleanly after abort or error", async () => {
  const inflight = createInFlightRequests<string>();
  const signals: AbortSignal[] = [];
  const resolvers: Array<{
    resolve: (v: string) => void;
    reject: (e: unknown) => void;
  }> = [];
  const load = vi.fn((signal: AbortSignal) => {
    signals.push(signal);
    return new Promise<string>((resolve, reject) => {
      resolvers.push({ resolve, reject });
    });
  });

  // Waiter 1 aborts while waiter 2 stays alive: shared load continues for waiter 2.
  const c1 = new AbortController();
  const c2 = new AbortController();
  const w1 = inflight.run("/assets/hull.glb", load, c1.signal);
  const w2 = inflight.run("/assets/hull.glb", load, c2.signal);
  expect(load).toHaveBeenCalledTimes(1);
  c1.abort();
  await expect(w1).rejects.toMatchObject({ name: "AbortError" });
  expect(signals[0]!.aborted).toBe(false);
  resolvers[0]!.resolve("ok-1");
  expect((await w2).value).toBe("ok-1");
  expect(inflight.size()).toBe(0);

  // All waiters abort: underlying request aborts and immediate retry starts fresh.
  const c3 = new AbortController();
  const w3 = inflight.run("/assets/hull.glb", load, c3.signal);
  c3.abort();
  await expect(w3).rejects.toMatchObject({ name: "AbortError" });
  expect(signals[1]!.aborted).toBe(true);
  expect(inflight.size()).toBe(0);

  const w4 = inflight.run("/assets/hull.glb", load);
  expect(load).toHaveBeenCalledTimes(3);
  resolvers[2]!.resolve("ok-after-abort");
  expect((await w4).value).toBe("ok-after-abort");

  // Error: entry clears and subsequent retry starts fresh and succeeds.
  const w5 = inflight.run("/assets/hull.glb", load);
  resolvers[3]!.reject(new TypeError("network down"));
  await expect(w5).rejects.toThrow("network down");
  expect(inflight.size()).toBe(0);

  const w6 = inflight.run("/assets/hull.glb", load);
  expect(load).toHaveBeenCalledTimes(5);
  resolvers[4]!.resolve("ok-after-error");
  expect((await w6).value).toBe("ok-after-error");
});
