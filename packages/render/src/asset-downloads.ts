/**
 * The one place all game files go through on their way in.
 *
 * - An address gets the first digits of the file's content hash (`?v=`), from a
 *   list the build makes. The server lets the browser keep such a file for good
 *   only while the hash fits the bytes, so a new release is never mixed with an
 *   old file.
 * - Bytes that really came over the network are counted, against the packed
 *   sizes of the same list. Files from the browser's cache do not count.
 *
 * Without a list (development) files load as before and no total is known.
 */

/** Folder → file → packed and unpacked size in bytes and, where the address has
 * to carry it, the hash. */
export type AssetList = Record<
  string,
  Record<string, [packed: number, raw: number, hash?: string]>
>;

const RATE_WINDOW_MS = 4000;
/** An answer of the server without the file itself: the cached copy is still good. */
const isTransfer = (sent: number, packed: number) => sent > packed / 2;

interface Pending {
  /** Unpacked bytes read so far, and the packed bytes they stand for. */
  read: number;
  counted: number;
}
export interface DownloadState {
  /** Packed bytes that came over the network. */
  bytes: number;
  /** The same plus what is still to come; undefined while a size is not known. */
  total?: number;
  /** Bytes a second over the last seconds; undefined while nothing comes in. */
  rate?: number;
  /** Files on their way now, the first one asked for first. */
  waiting: readonly string[];
  /** The file that failed last. */
  failed?: string;
}

export function createDownloads(
  list: () => AssetList | undefined,
  now: () => number = () => performance.now(),
  /** Files the browser loads by itself, finished or not. */
  others: () => readonly string[] = () => [],
) {
  const pending = new Map<string, Pending>(),
    ended = new Set<string>();
  let done = 0,
    failed: string | undefined,
    segments: { from: number; to: number; bytes: number }[] = [];
  const pathOf = (url: string) => {
    const path = url.split(/[?#]/)[0]!;
    const start = path.indexOf("://");
    return start < 0 ? path : path.slice(path.indexOf("/", start + 3));
  };
  const known = (path: string) => {
    const cut = path.lastIndexOf("/");
    return list()?.[path.slice(0, cut)]?.[path.slice(cut + 1)];
  };
  const add = (from: number, to: number, bytes: number) => {
    segments.push({ from, to: Math.max(to, from + 1), bytes });
  };
  const downloads = {
    /** The address with the hash of the file. Anything else is returned as it is. */
    address(url: string) {
      if (!url.startsWith("/") || /[?#]/.test(url)) return url;
      const hash = known(url)?.[2];
      return hash ? `${url}?v=${hash}` : url;
    },
    begin(url: string) {
      const path = pathOf(url);
      if (!pending.has(path)) pending.set(path, { read: 0, counted: 0 });
    },
    /** Unpacked bytes read so far. */
    progress(url: string, read: number) {
      const path = pathOf(url),
        file = pending.get(path),
        [packed, raw] = known(path) ?? [];
      if (!file || read <= file.read) return;
      file.read = read;
      if (!packed || !raw) return;
      const counted = Math.min(1, read / raw) * packed;
      add(now() - 100, now(), counted - file.counted);
      file.counted = counted;
    },
    fail(url: string) {
      const path = pathOf(url);
      if (pending.delete(path)) failed = path;
    },
    /** What the browser measured for a finished file: `sent` is 0 from its cache. */
    end(url: string, sent = 0, packed = 0, from = now(), to = now()) {
      const path = pathOf(url),
        file = pending.get(path);
      pending.delete(path);
      ended.add(path);
      if (failed === path) failed = undefined;
      if (!isTransfer(sent, packed) || !sent) return;
      done += sent;
      add(from, to, sent - (file?.counted ?? 0));
    },
    state(): DownloadState {
      const at = now();
      segments = segments.filter(({ to }) => to > at - RATE_WINDOW_MS);
      const waiting = [
        ...pending.keys(),
        ...others()
          .map(pathOf)
          .filter((path) => !ended.has(path) && !pending.has(path)),
      ];
      let bytes = done,
        left = 0;
      for (const path of waiting) {
        const counted = pending.get(path)?.counted ?? 0;
        bytes += counted;
        left += (known(path)?.[0] ?? 0) - counted;
      }
      const recent = segments.reduce((sum, { from, to, bytes }) => {
        const inside = to - Math.max(from, at - RATE_WINDOW_MS);
        return sum + (bytes * Math.max(0, inside)) / (to - from);
      }, 0);
      const since = Math.min(...segments.map(({ from }) => from));
      const span = Math.min(RATE_WINDOW_MS, at - since);
      return {
        bytes,
        total: list() && bytes > 0 ? bytes + Math.max(0, left) : undefined,
        rate: recent > 0 && span > 500 ? (recent / span) * 1000 : undefined,
        waiting,
        failed,
      };
    },
  };
  return downloads;
}
export type Downloads = ReturnType<typeof createDownloads>;

declare global {
  /** Written by the build in front of the program, see `scripts/asset_list.mjs`. */
  var siderealAssets: AssetList | undefined;
}
export const downloads = createDownloads(
  () => globalThis.siderealAssets,
  undefined,
  // Parts of the program itself, asked for by the build's own loader.
  () =>
    [
      ...document.querySelectorAll<HTMLLinkElement>("link[rel=modulepreload]"),
    ].map(({ href }) => href),
);

/** Reads an answer in parts, so a big file shows how far it is. */
function counted(url: string, response: Response) {
  if (!response.ok || !response.body) return response;
  const read = async () => {
    const reader = response.body!.getReader(),
      parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      downloads.progress(url, (size += value.length));
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const part of parts) {
      all.set(part, at);
      at += part.length;
    }
    return all;
  };
  const text = async () => new TextDecoder().decode(await read());
  return Object.assign(response, {
    arrayBuffer: async () => (await read()).buffer,
    blob: async () =>
      new Blob([await read()], {
        type: response.headers.get("content-type") ?? "",
      }),
    text,
    json: async () => JSON.parse(await text()) as unknown,
  });
}

/** Sounds are left out: nobody waits for them. */
export const isGameFile = (path: string) =>
  /^\/(?:assets|reviewed-planets|reviewed-stars)\//.test(path);
let installed = false;
/** Puts every file the page loads through `downloads`. Once, before the first one. */
export function installAssetDownloads() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const load = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (
      typeof input !== "string" ||
      !isGameFile(input) ||
      (init?.method ?? "GET") !== "GET"
    )
      return load(input, init);
    const url = downloads.address(input);
    downloads.begin(url);
    try {
      const response = await load(url, init);
      if (!response.ok) downloads.fail(url);
      return counted(url, response);
    } catch (error) {
      if (init?.signal?.aborted) downloads.end(url);
      else downloads.fail(url);
      throw error;
    }
  };
  if (typeof PerformanceObserver === "undefined") return;
  new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries() as PerformanceResourceTiming[]) {
      const at = new URL(entry.name, location.href);
      if (at.origin !== location.origin || !isGameFile(at.pathname)) continue;
      if (entry.responseStatus >= 400) continue;
      downloads.end(
        at.pathname,
        entry.transferSize,
        entry.encodedBodySize,
        entry.responseStart || entry.startTime,
        entry.responseEnd,
      );
    }
  }).observe({ type: "resource", buffered: true });
}

const ahead = new Set<string>();
/**
 * Brings files in before their use; the browser keeps them for the real request.
 * Quietly gives up on a file that fails: its real user reports that. Returns a
 * release: files that are still on their way and no longer wanted are dropped.
 */
export function fetchAhead(
  urls: readonly string[],
  priority: "high" | "auto" | "low" = "low",
): () => void {
  // Without a hash in the address the browser would ask for each file again.
  if (!globalThis.siderealAssets) return () => {};
  const stop = new AbortController();
  for (const url of urls) {
    if (ahead.has(url)) continue;
    ahead.add(url);
    void fetch(url, { priority, signal: stop.signal })
      .then((response) => response.arrayBuffer())
      .catch(() => ahead.delete(url));
  }
  return () => stop.abort();
}
