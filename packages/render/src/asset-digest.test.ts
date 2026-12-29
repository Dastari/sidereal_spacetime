import { expect, test, vi } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  allOrDispose,
  assetSha256,
  isVerifiedImmutableAsset,
  mapWithConcurrency,
  verifyImmutableAssetSha256,
} from "./asset-digest";

test("assetSha256 matches @noble/hashes on full buffers and subarrays without reading outside byteOffset/byteLength", async () => {
  const full = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const slice = full.subarray(2, 7);
  expect(await assetSha256(full)).toBe(bytesToHex(sha256(full)));
  expect(await assetSha256(slice)).toBe(bytesToHex(sha256(slice)));
  expect(await assetSha256(slice)).not.toBe(await assetSha256(full));
});

test("assetSha256 falls back to @noble/hashes when subtle.digest throws NotSupportedError", async () => {
  const bytes = new Uint8Array([11, 22, 33, 44]);
  const expected = bytesToHex(sha256(bytes));
  const spy = vi
    .spyOn(globalThis.crypto.subtle, "digest")
    .mockRejectedValueOnce(
      new DOMException("unsupported", "NotSupportedError"),
    );
  try {
    expect(await assetSha256(bytes)).toBe(expected);
  } finally {
    spy.mockRestore();
  }
});

test("assetSha256 rethrows unexpected subtle errors instead of hiding them", async () => {
  const bytes = new Uint8Array([5, 6, 7]);
  const spy = vi
    .spyOn(globalThis.crypto.subtle, "digest")
    .mockRejectedValueOnce(new Error("boom"));
  try {
    await expect(assetSha256(bytes)).rejects.toThrow("boom");
  } finally {
    spy.mockRestore();
  }
});

test("mapWithConcurrency enforces concurrency limit and preserves deterministic output order", async () => {
  let active = 0;
  let peak = 0;
  const delays = [30, 5, 25, 1, 20, 2, 15, 3];
  const results = await mapWithConcurrency(delays, 3, async (ms, index) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, ms));
    active--;
    return index * 10;
  });
  expect(peak).toBeLessThanOrEqual(3);
  expect(results).toEqual([0, 10, 20, 30, 40, 50, 60, 70]);
});

test("mapWithConcurrency stops scheduling after first error and invokes cleanup on settled results", async () => {
  const started: number[] = [];
  const cleaned: number[] = [];
  await expect(
    mapWithConcurrency(
      [0, 1, 2, 3, 4, 5],
      2,
      async (item) => {
        started.push(item);
        await new Promise((resolve) =>
          setTimeout(resolve, item === 1 ? 5 : 15),
        );
        if (item === 1) throw new Error("bad-item");
        return item;
      },
      {
        onSettledAfterError: (value) => cleaned.push(value),
      },
    ),
  ).rejects.toThrow("bad-item");
  expect(started).toEqual([0, 1]);
  expect(cleaned).toEqual([0]);
});

test("mapWithConcurrency rejects with cancelError and cleans up settled items when cancelled", async () => {
  let cancelled = false;
  const cleaned: number[] = [];
  await expect(
    mapWithConcurrency(
      [0, 1, 2, 3],
      2,
      async (item) => {
        await new Promise((resolve) =>
          setTimeout(resolve, item === 0 ? 5 : 15),
        );
        if (item === 0) cancelled = true;
        return item;
      },
      {
        cancelled: () => cancelled,
        cancelError: () => new DOMException("aborted", "AbortError"),
        onSettledAfterError: (value) => cleaned.push(value),
      },
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(cleaned.sort()).toEqual([0, 1]);
});

test("verifyImmutableAssetSha256 marks only verified buffers and rejects mismatches", async () => {
  const bytes = new Uint8Array([9, 8, 7, 6, 5, 4]);
  const copy = new Uint8Array(bytes);
  const expected = bytesToHex(sha256(bytes));
  expect(isVerifiedImmutableAsset(bytes, expected)).toBe(false);
  const bad = await verifyImmutableAssetSha256(bytes, "0".repeat(64));
  expect(bad.ok).toBe(false);
  expect(bad.actual).toBe(expected);
  expect(isVerifiedImmutableAsset(bytes, expected)).toBe(false);
  const good = await verifyImmutableAssetSha256(bytes, expected);
  expect(good).toEqual({ ok: true, actual: expected });
  expect(isVerifiedImmutableAsset(bytes, expected)).toBe(true);
  expect(isVerifiedImmutableAsset(bytes, "0".repeat(64))).toBe(false);
  expect(isVerifiedImmutableAsset(bytes, "not-hex")).toBe(false);
  expect(isVerifiedImmutableAsset(copy, expected)).toBe(false);
});

test("allOrDispose returns fulfilled tuple without disposing on success", async () => {
  const disposed: string[] = [];
  const [a, b] = await allOrDispose([
    { promise: Promise.resolve("first"), dispose: (v) => disposed.push(v) },
    { promise: Promise.resolve(42), dispose: (v) => disposed.push(String(v)) },
  ]);
  expect(a).toBe("first");
  expect(b).toBe(42);
  expect(disposed).toEqual([]);
});

test("allOrDispose waits for late siblings and disposes every fulfilled sibling when one fails", async () => {
  const disposed: string[] = [];
  let resolveLate!: (value: string) => void;
  const late = new Promise<string>((resolve) => {
    resolveLate = resolve;
  });
  const pending = allOrDispose([
    { promise: Promise.resolve("early"), dispose: (v) => disposed.push(v) },
    {
      promise: Promise.reject(new Error("sister-failed")),
      dispose: () => disposed.push("never"),
    },
    { promise: late, dispose: (v) => disposed.push(v) },
  ]);
  // Resolve the slower sibling after the failure has already rejected.
  setTimeout(() => resolveLate("late"), 10);
  await expect(pending).rejects.toThrow("sister-failed");
  expect(disposed).toEqual(["late", "early"]);
});

test("allOrDispose still disposes remaining siblings if a cleanup throws and reports first rejection", async () => {
  const disposed: string[] = [];
  await expect(
    allOrDispose([
      { promise: Promise.resolve("a"), dispose: (v) => disposed.push(v) },
      {
        promise: Promise.resolve("b"),
        dispose: () => {
          disposed.push("b");
          throw new Error("dispose-boom");
        },
      },
      { promise: Promise.reject(new Error("first-err")) },
      { promise: Promise.reject(new Error("second-err")) },
    ]),
  ).rejects.toThrow("first-err");
  expect(disposed).toEqual(["b", "a"]);
});
