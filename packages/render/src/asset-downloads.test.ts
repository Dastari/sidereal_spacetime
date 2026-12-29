import { expect, it, vi } from "vitest";
import {
  createAssetByteCache,
  createDownloads,
  fetchAhead,
  isCacheableGameFile,
  isSoundFile,
  responseFromAsset,
  type AssetList,
  type CachedAsset,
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

it("deduplicates concurrent asset fetches, preserves surviving waiters, and serves isolated copies from cache", async () => {
  const cache = createAssetByteCache(1024);
  const signals: AbortSignal[] = [];
  let resolveFetch!: (asset: CachedAsset) => void;
  const fetcher = vi.fn(
    (signal: AbortSignal) =>
      new Promise<CachedAsset>((resolve, reject) => {
        signals.push(signal);
        resolveFetch = resolve;
        signal.addEventListener("abort", () => reject(signal.reason));
      }),
  );
  const firstAbort = new AbortController();
  const secondAbort = new AbortController();
  const first = cache.load(
    "/assets/materials/frontier-workshop.hdr",
    fetcher,
    firstAbort.signal,
  );
  const second = cache.load(
    "/assets/materials/frontier-workshop.hdr",
    fetcher,
    secondAbort.signal,
  );
  expect(fetcher).toHaveBeenCalledTimes(1);

  // Aborting only the prefetch waiter keeps the shared request alive for the real consumer.
  firstAbort.abort(new Error("prefetch cancelled"));
  await expect(first).rejects.toThrow("prefetch cancelled");
  expect(signals[0]!.aborted).toBe(false);

  const payload = new TextEncoder().encode('{"ok":true}');
  resolveFetch({
    bytes: payload,
    contentType: "application/json",
    status: 200,
    statusText: "OK",
  });
  const asset = await second;
  expect(asset.bytes).toEqual(payload);

  // Subsequent reads hit memory with zero additional fetches and isolated buffers.
  const hit = await cache.load(
    "/assets/materials/frontier-workshop.hdr",
    fetcher,
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
  const r1 = responseFromAsset(hit);
  const r2 = responseFromAsset(hit);
  const b1 = new Uint8Array(await r1.arrayBuffer());
  b1[0] = 0;
  expect(await r2.json()).toEqual({ ok: true });

  // Evicts oldest entry when exceeding maxBytes; ignores oversized single assets.
  const make = (n: number): CachedAsset => ({
    bytes: new Uint8Array(n),
    contentType: "application/octet-stream",
    status: 200,
    statusText: "OK",
  });
  for (let i = 0; i < 6; i++)
    await cache.load(`/assets/chunk-${i}.bin`, async () => make(200));
  expect(cache.bytes).toBeLessThanOrEqual(1024);
  expect(cache.get("/assets/materials/frontier-workshop.hdr")).toBeUndefined();
});

it("classifies cacheable runtime files and sounds without counting JS bundles or sounds as game progress", () => {
  expect(isCacheableGameFile("/assets/materials/frontier-workshop.hdr")).toBe(
    true,
  );
  expect(isCacheableGameFile("/assets/crew/gait-r003/crew-gaits.bin")).toBe(
    true,
  );
  expect(isCacheableGameFile("/assets/index-Ab12Cd34.js")).toBe(false);
  expect(isCacheableGameFile("/assets/style-Ab12Cd34.css")).toBe(false);
  expect(isSoundFile("/audio/ship/r002/idle.opus")).toBe(true);
  expect(isSoundFile("/music/abc123.opus")).toBe(true);
  expect(isSoundFile("/assets/crew/body.glb")).toBe(false);
});
