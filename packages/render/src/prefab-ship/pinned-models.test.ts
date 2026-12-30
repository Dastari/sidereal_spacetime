import { afterEach, expect, test, vi } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { pinnedModel } from "./pinned-models";

afterEach(() => vi.unstubAllGlobals());

test("pinnedModel caches by url and sha256 so a mismatched digest never reuses cached bytes", async () => {
  const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const goodHash = bytesToHex(sha256(payload));
  const wrongHash = "0".repeat(64);
  const url = "/assets/test-pinned-model-cache-key.glb";
  const fetchSpy = vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => payload.slice().buffer,
  }));
  vi.stubGlobal("fetch", fetchSpy);

  const first = await pinnedModel(url, goodHash);
  const second = await pinnedModel(url, goodHash);
  expect(first).toBe(second);
  expect(fetchSpy).toHaveBeenCalledTimes(1);

  await expect(pinnedModel(url, wrongHash)).rejects.toThrow(
    "Ship model digest mismatch",
  );
  expect(fetchSpy).toHaveBeenCalledTimes(2);

  // The failed lookup must not evict the verified entry for (url, goodHash).
  const third = await pinnedModel(url, goodHash);
  expect(third).toBe(first);
  expect(fetchSpy).toHaveBeenCalledTimes(2);
});
