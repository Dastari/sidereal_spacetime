import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

/** Compute a lowercase hexadecimal SHA-256 digest for render-side asset bytes.
 * Uses Web Crypto (`crypto.subtle.digest`) off the main JS thread without
 * copying the input view when available, falling back to synchronous
 * `@noble/hashes` when Web Crypto is absent or unsupported. */
export async function assetSha256(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  const buffer = bytes.buffer;
  if (subtle && buffer instanceof ArrayBuffer) {
    const view = new Uint8Array(buffer, bytes.byteOffset, bytes.byteLength);
    try {
      return bytesToHex(new Uint8Array(await subtle.digest("SHA-256", view)));
    } catch (error) {
      if (
        !(error instanceof TypeError) &&
        !(error instanceof Error && error.name === "NotSupportedError")
      ) {
        throw error;
      }
    }
  }
  return bytesToHex(sha256(bytes));
}

const SHA256_HEX = /^[a-f0-9]{64}$/;
const verifiedImmutableBytes = new WeakMap<Uint8Array, string>();

/** Verify an immutable, freshly fetched byte buffer off the main thread once and
 * remember its digest so downstream loaders do not re-hash or copy the same bytes.
 * Only call this on buffers owned by immutable read-only asset caches. */
export async function verifyImmutableAssetSha256(
  bytes: Uint8Array,
  expected: string,
): Promise<{ ok: boolean; actual: string }> {
  const actual = await assetSha256(bytes);
  const ok = SHA256_HEX.test(expected) && actual === expected;
  if (ok) verifiedImmutableBytes.set(bytes, expected);
  return { ok, actual };
}

/** True only when `bytes` is an immutable cached buffer already verified against
 * `expected` by `verifyImmutableAssetSha256` in this session. */
export function isVerifiedImmutableAsset(
  bytes: Uint8Array,
  expected: string,
): boolean {
  return (
    SHA256_HEX.test(expected) && verifiedImmutableBytes.get(bytes) === expected
  );
}

/** Run an async worker over `items` with bounded concurrency while returning
 * results in the exact original input order. Stops scheduling new items once
 * `signal?.() === true` or any worker rejects, and waits for in-flight workers
 * to settle before rethrowing the first failure so callers can clean up. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  options?: {
    cancelled?: () => boolean;
    cancelError?: () => unknown;
    onSettledAfterError?: (value: R, index: number) => void;
  },
): Promise<R[]> {
  const results = new Array<R>(items.length);
  if (!items.length) {
    if (options?.cancelled?.()) {
      throw options.cancelError?.() ?? new Error("Operation cancelled");
    }
    return results;
  }
  const limit = Math.max(1, Math.min(Math.floor(concurrency), items.length));
  let nextIndex = 0;
  let firstError: unknown;
  let hasError = false;
  let wasCancelled = false;
  const completed: Array<{ index: number; value: R }> = [];

  async function runWorker() {
    while (true) {
      if (hasError) return;
      if (options?.cancelled?.()) {
        wasCancelled = true;
        return;
      }
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        const value = await worker(items[index], index);
        if (hasError) {
          options?.onSettledAfterError?.(value, index);
          continue;
        }
        if (wasCancelled || options?.cancelled?.()) {
          wasCancelled = true;
          options?.onSettledAfterError?.(value, index);
          continue;
        }
        results[index] = value;
        completed.push({ index, value });
      } catch (error) {
        if (!hasError) {
          hasError = true;
          firstError = error;
        }
        return;
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  if (hasError || wasCancelled || options?.cancelled?.()) {
    if (options?.onSettledAfterError) {
      for (const entry of completed) {
        options.onSettledAfterError(entry.value, entry.index);
      }
    }
    if (hasError) throw firstError;
    throw options?.cancelError?.() ?? new Error("Operation cancelled");
  }
  return results;
}

export interface AllOrDisposeTask<T> {
  readonly promise: Promise<T>;
  readonly dispose?: (value: T) => void;
}

/** Await parallel tasks together; if any task rejects, wait for every sibling
 * to settle, dispose all fulfilled siblings that provide a `dispose` callback
 * (in reverse order), and rethrow the first rejection. */
export async function allOrDispose<
  const T extends readonly AllOrDisposeTask<any>[],
>(
  tasks: T,
): Promise<{
  -readonly [K in keyof T]: T[K] extends AllOrDisposeTask<infer V> ? V : never;
}> {
  const settled = await Promise.allSettled(tasks.map((task) => task.promise));
  let firstError: unknown;
  let failed = false;
  for (const outcome of settled) {
    if (outcome.status === "rejected" && !failed) {
      failed = true;
      firstError = outcome.reason;
    }
  }
  if (failed) {
    for (let i = settled.length - 1; i >= 0; i--) {
      const outcome = settled[i]!;
      if (outcome.status === "fulfilled") {
        try {
          tasks[i]!.dispose?.(outcome.value);
        } catch {
          /* Continue disposing remaining siblings before rethrowing firstError. */
        }
      }
    }
    throw firstError;
  }
  return settled.map(
    (outcome) => (outcome as PromiseFulfilledResult<unknown>).value,
  ) as {
    -readonly [K in keyof T]: T[K] extends AllOrDisposeTask<infer V>
      ? V
      : never;
  };
}
