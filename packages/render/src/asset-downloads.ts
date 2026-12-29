/**
 * The one place all game files go through on their way in.
 *
 * - An address gets the first digits of the file's content hash (`?v=`), from a
 *   list the build makes. The server lets the browser keep such a file for good
 *   only while the hash fits the bytes, so a new release is never mixed with an
 *   old file.
 * - A file that does not arrive is asked for again a few times: one short gap in
 *   the line must not end the way into the game.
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
  /** Something did not arrive and is asked for again. */
  again?: boolean;
}

/** Waits before a file is asked for again, 15 s in all. A device that knows it is
 * offline waits for its line and not for these. */
export const AGAIN_MS: readonly number[] = [1000, 2000, 4000, 8000];
/** Answers of a server that is busy or just starts. Any other refusal is final. */
export const isPassing = (status: number) =>
  status === 408 || status === 429 || status >= 500;
export const offline = () => globalThis.navigator?.onLine === false;
/** Until the time is over, and with a line; at once when nobody wants the file any more. */
const pause = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((done) => {
    const over = () => {
        clearTimeout(timer);
        globalThis.removeEventListener?.("online", over);
        signal?.removeEventListener("abort", over);
        done();
      },
      wait = () => {
        timer = setTimeout(() => (offline() ? wait() : over()), ms);
      };
    let timer: ReturnType<typeof setTimeout>;
    wait();
    globalThis.addEventListener?.("online", over);
    signal?.addEventListener("abort", over);
  });

export function createDownloads(
  list: () => AssetList | undefined,
  now: () => number = () => performance.now(),
  /** Files the browser loads by itself, finished or not. */
  others: () => readonly string[] = () => [],
) {
  const pending = new Map<string, Pending>(),
    ended = new Set<string>(),
    again = new Map<string, number>();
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
    const folder = path.slice(0, cut);
    const files = list()?.[folder];
    const name = path.slice(cut + 1);
    // Full names win for older lists and colliding prefixes (asset_list.mjs).
    return (
      files?.[name] ??
      (folder.endsWith("/ship-components/fleet/plain") &&
      /^[a-f0-9]{64}\.bin$/.test(name)
        ? files?.[name.slice(0, 12)]
        : undefined)
    );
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
    /** It did not arrive and is asked for again after so long; 0: that is over. */
    again(url: string, ms: number) {
      if (ms) again.set(pathOf(url), now() + ms + 1000);
      else again.delete(pathOf(url));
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
        again: [...again.values()].some((until) => until > at),
      };
    },
  };
  return downloads;
}
export type Downloads = ReturnType<typeof createDownloads>;

declare global {
  /** Called for every part of the program that is loaded later, see `scripts/later-parts.ts`. */
  var siderealPart: (<T>(load: () => Promise<T>) => Promise<T>) | undefined;
  /** Written by the build in front of the program, see `scripts/asset_list.mjs`. */
  var siderealAssets: AssetList | undefined;
}
export const downloads = createDownloads(
  () => globalThis.siderealAssets,
  undefined,
  // Parts of the program itself, asked for by the build's own loader.
  () =>
    typeof document === "undefined"
      ? []
      : [
          ...document.querySelectorAll<HTMLLinkElement>(
            "link[rel=modulepreload]",
          ),
        ].map(({ href }) => href),
);

/** For files that nobody waits for yet: until no other game file is on its way for a moment, or
 * the patience is over. */
export async function lineFree(patienceMs: number, momentMs = 250) {
  for (
    let left = patienceMs, free = 0;
    left > 0 && free < momentMs;
    left -= 50
  ) {
    await new Promise((done) => setTimeout(done, 50));
    free = downloads.state().waiting.length ? 0 : free + 50;
  }
}

/** Does the work again while it fails for a reason that can pass. */
async function untilItArrives<T>(
  name: string,
  work: () => Promise<T>,
  passes: (error: unknown) => boolean,
  signal?: AbortSignal | null,
): Promise<T> {
  try {
    for (let i = 0; ; i++)
      try {
        return await work();
      } catch (error) {
        if (signal?.aborted || i >= AGAIN_MS.length || !passes(error))
          throw error;
        // In case a difference to an older file failed: whole files for ten minutes.
        if (/^part |^\/assets\/[^/]+\.(?:js|css)$/.test(name))
          document.cookie = "whole=1;path=/;max-age=600;samesite=strict";
        downloads.again(name, offline() ? Infinity : AGAIN_MS[i]!);
        await pause(AGAIN_MS[i]!, signal);
      }
  } finally {
    downloads.again(name, 0);
  }
}
/** An answer that says "not now". */
class NotNow extends Error {
  constructor(readonly response: Response) {
    super(`HTTP ${response.status}`);
  }
}
/** The browser reports a broken line as a TypeError. */
const lineBroke = (error: unknown) =>
  error instanceof TypeError || error instanceof NotNow;
/** A part of the program: the browsers have no kind of error for it, only words. */
const partLost = (error: unknown) =>
  error instanceof TypeError &&
  /dynamically imported module|module script failed/i.test(error.message);

/** Reads an answer in parts, so a big file shows how far it is. */
function counted(
  url: string,
  response: Response,
  ask: () => Promise<Response>,
  signal?: AbortSignal | null,
) {
  if (!response.ok || !response.body) return response;
  let next: Response | undefined = response;
  const once = async () => {
    const from = next ?? (await ask());
    next = undefined;
    if (!from.ok) throw new Error(`${url}: HTTP ${from.status}`);
    const reader = from.body!.getReader(),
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
  const read = async () => {
    try {
      return await untilItArrives(url, once, lineBroke, signal);
    } catch (error) {
      if (!signal?.aborted) downloads.fail(url);
      throw error;
    }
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
/** Runtime files whose bytes are reused across the character stage and the world.
 * Program bundles (.js/.css/.map) are left to the browser's module/HTTP cache. */
export const isCacheableGameFile = (path: string) =>
  isGameFile(path) && !/\.(?:js|mjs|css|map)$/i.test(path);
export const isSoundFile = (path: string) => /^\/(?:audio|music)\//.test(path);

export interface CachedAsset {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly status: number;
  readonly statusText: string;
  text?: string;
}

const DEFAULT_CACHE_BYTES = 64 * 1024 * 1024;
const SOUND_CACHE_BYTES = 32 * 1024 * 1024;

function abortError(reason?: unknown) {
  if (reason !== undefined) return reason;
  return typeof DOMException !== "undefined"
    ? new DOMException("Aborted", "AbortError")
    : new Error("Aborted");
}

function decodeText(asset: CachedAsset) {
  return (asset.text ??= new TextDecoder().decode(asset.bytes));
}

function hasHeader(headers: HeadersInit | undefined, name: string): boolean {
  if (!headers) return false;
  const target = name.toLowerCase();
  if (headers instanceof Headers) return headers.has(target);
  if (Array.isArray(headers))
    return headers.some(([k]) => k.toLowerCase() === target);
  return Object.keys(headers).some((k) => k.toLowerCase() === target);
}

/**
 * Bounded in-memory byte cache with in-flight request deduplication.
 * Shared across `fetchAhead`, `window.fetch`, and Babylon's `XMLHttpRequest`
 * so the character stage and the world fetch and decode shared files once.
 */
export function createAssetByteCache(maxBytes = DEFAULT_CACHE_BYTES) {
  const entries = new Map<string, CachedAsset>();
  const inFlight = new Map<
    string,
    {
      promise: Promise<CachedAsset>;
      waiters: number;
      abort: AbortController;
    }
  >();
  let totalBytes = 0;
  const maxEntryBytes = Math.floor(maxBytes / 4);

  const touch = (key: string, asset: CachedAsset) => {
    entries.delete(key);
    entries.set(key, asset);
  };
  const store = (key: string, asset: CachedAsset) => {
    const size = asset.bytes.byteLength;
    if (asset.status < 200 || asset.status >= 300 || size > maxEntryBytes)
      return;
    const prev = entries.get(key);
    if (prev) {
      totalBytes -= prev.bytes.byteLength;
      entries.delete(key);
    }
    while (totalBytes + size > maxBytes && entries.size > 0) {
      const oldest = entries.keys().next().value!;
      totalBytes -= entries.get(oldest)!.bytes.byteLength;
      entries.delete(oldest);
    }
    entries.set(key, asset);
    totalBytes += size;
  };

  return {
    get(key: string): CachedAsset | undefined {
      const hit = entries.get(key);
      if (hit) touch(key, hit);
      return hit;
    },
    get bytes() {
      return totalBytes;
    },
    get size() {
      return entries.size;
    },
    clear() {
      entries.clear();
      totalBytes = 0;
    },
    load(
      key: string,
      fetcher: (signal: AbortSignal) => Promise<CachedAsset>,
      signal?: AbortSignal | null,
    ): Promise<CachedAsset> {
      if (signal?.aborted) return Promise.reject(abortError(signal.reason));
      const hit = entries.get(key);
      if (hit) {
        touch(key, hit);
        return Promise.resolve(hit);
      }
      let pending = inFlight.get(key);
      if (!pending) {
        const abort = new AbortController();
        const entry = {
          waiters: 0,
          abort,
          promise: fetcher(abort.signal).then(
            (asset) => {
              if (inFlight.get(key) === entry) inFlight.delete(key);
              store(key, asset);
              return asset;
            },
            (error) => {
              if (inFlight.get(key) === entry) inFlight.delete(key);
              throw error;
            },
          ),
        };
        inFlight.set(key, entry);
        pending = entry;
      }
      pending.waiters++;
      const current = pending;
      if (!signal) {
        return current.promise.finally(() => {
          current.waiters = Math.max(0, current.waiters - 1);
        });
      }
      return new Promise<CachedAsset>((resolve, reject) => {
        let settled = false;
        const release = () => {
          signal.removeEventListener("abort", onAbort);
          current.waiters = Math.max(0, current.waiters - 1);
        };
        const onAbort = () => {
          if (settled) return;
          settled = true;
          release();
          if (current.waiters === 0 && inFlight.get(key) === current) {
            inFlight.delete(key);
            current.abort.abort(signal.reason);
          }
          reject(abortError(signal.reason));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        current.promise.then(
          (asset) => {
            if (settled) return;
            settled = true;
            release();
            resolve(asset);
          },
          (error) => {
            if (settled) return;
            settled = true;
            release();
            reject(error);
          },
        );
      });
    },
  };
}

export function responseFromAsset(asset: CachedAsset): Response {
  const headers = asset.contentType
    ? { "content-type": asset.contentType }
    : undefined;
  const copyBuffer = () => {
    const copy = new Uint8Array(asset.bytes.byteLength);
    copy.set(asset.bytes);
    return copy.buffer;
  };
  const response =
    typeof Response !== "undefined"
      ? new Response(asset.bytes.slice(), {
          status: asset.status,
          statusText: asset.statusText,
          headers,
        })
      : ({
          ok: asset.status >= 200 && asset.status < 300,
          status: asset.status,
          statusText: asset.statusText,
          headers: {
            get: (name: string) =>
              name.toLowerCase() === "content-type"
                ? asset.contentType || null
                : null,
          },
        } as unknown as Response);
  const text = async () => decodeText(asset);
  return Object.assign(response, {
    arrayBuffer: async () => copyBuffer(),
    blob: async () =>
      new Blob([copyBuffer()], { type: asset.contentType || "" }),
    text,
    json: async () => JSON.parse(decodeText(asset)) as unknown,
  });
}

async function readStreamedBytes(
  url: string,
  response: Response,
  countProgress: boolean,
): Promise<Uint8Array> {
  if (!response.body || !countProgress)
    return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader(),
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
}

const gameAssetCache = createAssetByteCache(DEFAULT_CACHE_BYTES);
const soundAssetCache = createAssetByteCache(SOUND_CACHE_BYTES);

/** Clears the in-memory asset and sound byte caches (used by tests). */
export function clearAssetCache() {
  gameAssetCache.clear();
  soundAssetCache.clear();
}

let installed = false;
/** Puts every file the page loads through `downloads`. Once, before the first one. */
export function installAssetDownloads() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  let parts = 0;
  globalThis.siderealPart = (part) =>
    untilItArrives(`part ${parts++}`, part, partLost);
  const load = window.fetch.bind(window);

  const fetchGameAsset = async (
    url: string,
    init: RequestInit | undefined,
    signal: AbortSignal,
  ): Promise<CachedAsset> => {
    const ask = async () => {
      const response = await load(url, { ...init, signal });
      if (isPassing(response.status)) throw new NotNow(response);
      return response;
    };
    downloads.begin(url);
    try {
      const asset = await untilItArrives(
        url,
        async () => {
          const response = await ask();
          const bytes = await readStreamedBytes(url, response, response.ok);
          return {
            bytes,
            contentType: response.headers.get("content-type") ?? "",
            status: response.status,
            statusText: response.statusText,
          };
        },
        lineBroke,
        signal,
      );
      if (asset.status < 200 || asset.status >= 300) downloads.fail(url);
      return asset;
    } catch (error) {
      if (signal.aborted) downloads.end(url);
      else downloads.fail(url);
      if (error instanceof NotNow) {
        const bytes = new Uint8Array(
          await error.response.arrayBuffer().catch(() => new ArrayBuffer(0)),
        );
        return {
          bytes,
          contentType: error.response.headers.get("content-type") ?? "",
          status: error.response.status,
          statusText: error.response.statusText,
        };
      }
      throw error;
    }
  };

  const fetchSoundAsset = async (
    url: string,
    init: RequestInit | undefined,
    signal: AbortSignal,
  ): Promise<CachedAsset> => {
    const response = await load(url, { ...init, signal });
    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      bytes,
      contentType: response.headers.get("content-type") ?? "",
      status: response.status,
      statusText: response.statusText,
    };
  };

  window.fetch = async (input, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (typeof input !== "string" || method !== "GET") return load(input, init);
    const bypassCache =
      init?.cache === "no-store" ||
      init?.cache === "reload" ||
      !!init?.body ||
      hasHeader(init?.headers, "range");
    if (isCacheableGameFile(input) && !bypassCache) {
      const url = downloads.address(input);
      const asset = await gameAssetCache.load(
        url,
        (signal) => fetchGameAsset(url, init, signal),
        init?.signal,
      );
      return responseFromAsset(asset);
    }
    if (isSoundFile(input) && !bypassCache) {
      const asset = await soundAssetCache.load(
        input,
        (signal) => fetchSoundAsset(input, init, signal),
        init?.signal,
      );
      return responseFromAsset(asset);
    }
    if (!isGameFile(input)) return load(input, init);
    const url = downloads.address(input);
    const ask = async () => {
      const response = await load(url, init);
      if (isPassing(response.status)) throw new NotNow(response);
      return response;
    };
    downloads.begin(url);
    try {
      const response = await untilItArrives(url, ask, lineBroke, init?.signal);
      if (!response.ok) downloads.fail(url);
      return counted(url, response, ask, init?.signal);
    } catch (error) {
      if (init?.signal?.aborted) downloads.end(url);
      else downloads.fail(url);
      if (error instanceof NotNow) return error.response;
      throw error;
    }
  };

  // Share the same in-memory byte cache with Babylon's XMLHttpRequest loader
  // (HDRCubeTexture, SceneLoader, FileTools) so files fetched once by the
  // character stage or prefetch are never requested a second time by the world.
  if (typeof XMLHttpRequest !== "undefined") {
    interface XhrMeta {
      method: string;
      url: string;
      async: boolean;
      hasRange: boolean;
      abort?: AbortController;
    }
    const meta = new WeakMap<XMLHttpRequest, XhrMeta>();
    const proto = XMLHttpRequest.prototype;
    const origOpen = proto.open;
    const origSetHeader = proto.setRequestHeader;
    const origSend = proto.send;
    const origAbort = proto.abort;
    proto.open = function (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      async: boolean = true,
      username?: string | null,
      password?: string | null,
    ) {
      meta.set(this, {
        method: method.toUpperCase(),
        url: typeof url === "string" ? url : url.href,
        async: async !== false,
        hasRange: false,
      });
      return origOpen.call(
        this,
        method,
        url as string,
        async,
        username ?? null,
        password ?? null,
      );
    };
    proto.setRequestHeader = function (
      this: XMLHttpRequest,
      name: string,
      value: string,
    ) {
      const info = meta.get(this);
      if (info && name.toLowerCase() === "range") info.hasRange = true;
      return origSetHeader.call(this, name, value);
    };
    proto.abort = function (this: XMLHttpRequest) {
      const info = meta.get(this);
      if (info?.abort) {
        info.abort.abort();
        info.abort = undefined;
        return;
      }
      return origAbort.call(this);
    };
    proto.send = function (
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ) {
      const info = meta.get(this);
      const responseType = this.responseType;
      const supportedType =
        responseType === "" ||
        responseType === "text" ||
        responseType === "arraybuffer" ||
        responseType === "blob";
      if (
        !info ||
        info.method !== "GET" ||
        !info.async ||
        body ||
        info.hasRange ||
        !supportedType
      )
        return origSend.call(this, body);
      let sameOriginPath: string | undefined;
      try {
        const parsed = new URL(info.url, location.href);
        if (parsed.origin === location.origin)
          sameOriginPath = parsed.pathname + parsed.search;
      } catch {
        // Leave non-URL inputs to the native XHR.
      }
      if (
        !sameOriginPath ||
        !isCacheableGameFile(sameOriginPath.split("?")[0]!)
      )
        return origSend.call(this, body);
      const resolvedUrl = downloads.address(sameOriginPath);
      const ctrl = new AbortController();
      info.abort = ctrl;
      const xhr = this;
      const setProp = (prop: string, value: unknown) => {
        Object.defineProperty(xhr, prop, {
          configurable: true,
          get: () => value,
        });
      };
      void gameAssetCache
        .load(
          resolvedUrl,
          (signal) => fetchGameAsset(resolvedUrl, undefined, signal),
          ctrl.signal,
        )
        .then(
          (asset) => {
            if (ctrl.signal.aborted) return;
            info.abort = undefined;
            const fullUrl = new URL(resolvedUrl, location.href).href;
            const copy = new Uint8Array(asset.bytes.byteLength);
            copy.set(asset.bytes);
            const resp =
              responseType === "arraybuffer"
                ? copy.buffer
                : responseType === "blob"
                  ? new Blob([copy.buffer], { type: asset.contentType || "" })
                  : decodeText(asset);
            setProp("readyState", 4);
            setProp("status", asset.status);
            setProp("statusText", asset.statusText);
            setProp("responseURL", fullUrl);
            setProp("response", resp);
            if (responseType === "" || responseType === "text")
              setProp("responseText", resp);
            xhr.getResponseHeader = (name: string) => {
              const lower = name.toLowerCase();
              if (lower === "content-type") return asset.contentType || null;
              if (lower === "content-length")
                return String(asset.bytes.byteLength);
              return null;
            };
            xhr.dispatchEvent(new Event("readystatechange"));
            xhr.dispatchEvent(
              new ProgressEvent("load", {
                loaded: asset.bytes.byteLength,
                total: asset.bytes.byteLength,
                lengthComputable: true,
              }),
            );
            xhr.dispatchEvent(
              new ProgressEvent("loadend", {
                loaded: asset.bytes.byteLength,
                total: asset.bytes.byteLength,
                lengthComputable: true,
              }),
            );
          },
          () => {
            info.abort = undefined;
            setProp("readyState", 4);
            setProp("status", 0);
            xhr.dispatchEvent(new Event("readystatechange"));
            xhr.dispatchEvent(
              new ProgressEvent(ctrl.signal.aborted ? "abort" : "error"),
            );
            xhr.dispatchEvent(new ProgressEvent("loadend"));
          },
        );
    };
  }
  if (typeof PerformanceObserver === "undefined") return;
  new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries() as PerformanceResourceTiming[]) {
      const at = new URL(entry.name, location.href);
      if (at.origin !== location.origin || !isGameFile(at.pathname)) continue;
      // 0: the line broke. Older browsers do not say.
      if (entry.responseStatus === 0 || entry.responseStatus >= 400) continue;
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

const ahead = new Map<string, AbortSignal | null>();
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
  const { signal } = stop;
  for (const url of urls) {
    if (ahead.has(url)) continue;
    ahead.set(url, signal);
    void fetch(url, { priority, signal })
      .then((response) => response.arrayBuffer())
      .then(
        () => {
          if (ahead.get(url) === signal) ahead.set(url, null);
        },
        () => {
          if (ahead.get(url) === signal) ahead.delete(url);
        },
      );
  }
  return () => {
    // An immediate replacement can ask for the same file before this
    // request's rejection handler runs. It must acquire a new signal.
    for (const url of urls) if (ahead.get(url) === signal) ahead.delete(url);
    stop.abort();
  };
}
