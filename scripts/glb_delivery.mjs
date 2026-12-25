/**
 * Exact-byte delivery for static public assets under `/assets/`, `/audio/`,
 * `/music/`, `/map-snapshots/`, `/reviewed-planets/`, `/reviewed-stars/`, and
 * `/favicon.svg`: published runtime assets (GLB, JSON, SNP, PNG, SVG, HDR,
 * sounds) and Vite's content-hashed bundle files. Decoded bytes and MIME never change; only transfer encoding
 * and caching do.
 *
 * - Precompressed `.br` / `.gz` sidecars (see precompress_assets.mjs) are
 *   served when the client accepts them; otherwise compressible types are
 *   gzipped on the fly and incompressible ones go out as identity.
 * - A release may hold the `.br` file alone (`precompress_assets.mjs --only-packed`).
 *   The hash and the size are those of the unpacked bytes all the same, and a
 *   client that takes no Brotli gets them unpacked, or as gzip.
 * - Vite bundle files directly under `/assets/` and explicitly revisioned
 *   runtime asset directories (`rNNN`) are immutable. Plain runtime names
 *   revalidate with a strong sha256 ETag, unless the address carries the first
 *   digits of that hash (`?v=`, see asset_list.mjs) and they fit the bytes sent.
 *   A file named after its own hash (music, icon sheets) is immutable as well.
 * - A page that stays open during a release goes on asking for the files of its
 *   own release. What the current one no longer has, or has with other bytes
 *   than the address names, comes from the releases before it.
 */
import { createReadStream, readdirSync, readFileSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { createBrotliDecompress, createGzip } from "node:zlib";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const TYPES = {
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".json": "application/json",
  ".snp": "application/octet-stream",
  ".bin": "application/octet-stream",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".hdr": "image/vnd.radiance",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".map": "application/json",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".opus": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".txt": "text/plain",
  ".webmanifest": "application/manifest+json",
};
/** Types that shrink under a general-purpose compressor; the rest are already entropy coded. */
export const COMPRESSIBLE = new Set([
  ".glb",
  ".gltf",
  ".json",
  ".snp",
  ".bin",
  ".svg",
  ".hdr",
  ".js",
  ".mjs",
  ".css",
  ".map",
  ".wasm",
  ".txt",
  ".webmanifest",
  ".ttf",
]);
// These are complete gzip payloads fetched by the wardrobe, never HTTP
// encoding sidecars. Beside them only the item icon sheets end in .pack.
const CREW_PACK =
  // eva-pack: the jetpack of clients before the packs of #738, for the change over and a way back.
  /^\/assets\/crew\/(?:flightline|eva-pack|packs|visors|medical|arsenal-[a-z]+)-r\d+\/parts\/(?:armor|arsenal|groom|hair|headwear|outfits)\/[a-z0-9_]+(?:\.[a-z0-9_]+)+-(?:all|wide|narrow)(?:-(?:full|cap|fringe))?(?:-(?:seated|lying|lying_r|lying_l))?\.glb\.pack$/;
const ICON_PACK = /^\/assets\/crew\/inventory-icons-r\d+\/[a-f0-9]{16}\.pack$/;
const SIDECARS = new Set([".br", ".gz"]);
const PUBLIC_ASSET_PREFIXES = [
  "/assets/",
  "/audio/",
  "/map-snapshots/",
  "/music/",
  "/reviewed-planets/",
  "/reviewed-stars/",
];
const isPublicAssetPath = (pathname) =>
  pathname === "/favicon.svg" ||
  PUBLIC_ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix));
/** Vite names emitted bundle files `<name>-<8 char hash>.<ext>` directly under assets/. */
const HASHED_BUNDLE =
  /^\/assets\/[^/]+-[A-Za-z0-9_-]{8}\.(?:js|mjs|css|wasm|map|woff2?|ttf)$/;
/** Explicitly revisioned, hash-pinned runtime asset directories whose bytes never mutate in place. */
const REVISIONED_ASSET =
  /^(?:\/reviewed-planets\/[^/]+-r\d+\/|\/assets\/(?:ship-kit|ship-components|ship-objects|ship-logic|ship-access|wayfarer-access|hull-access|gun-kit|machine-kit)\/r\d+\/|\/assets\/(?:ship-study|construction)\/[^/]+-r\d+\/|\/assets\/crew\/(?:study-v\d+-r\d+|flightline-r\d+|refit-r\d+|eva-pack-r\d+|packs-r\d+|visors-r\d+|medical-r\d+|anims-r\d+|arsenal-[a-z]+-r\d+|voxel\/r\d+|items\/r\d+)\/)/;
/**
 * Lets a browser that can (Chrome, Edge) keep a program file as the base for the
 * next file of the same name, so a later release may send the difference alone.
 * Others ignore it, and this delivery always sends whole files.
 */
export function dictionaryPattern(pathname) {
  const named = /^\/assets\/([\w.-]+)-[\w-]{8}\.(js|css)$/.exec(pathname);
  return named && `match="/assets/${named[1]}-*.${named[2]}"`;
}
export const isImmutableAssetPath = (pathname) =>
  HASHED_BUNDLE.test(pathname) || REVISIONED_ASSET.test(pathname);
/** Files that this delivery can send from their `.br` file alone; the plain one is not needed beside it. */
export const servesPacked = (pathname) => {
  const extension = extname(pathname).toLowerCase();
  return (
    isPublicAssetPath(pathname) &&
    COMPRESSIBLE.has(extension) &&
    extension in TYPES
  );
};
export const ASSET_HASH_DIGITS = 12;
/** The hash a file is named after: music, icon sheets. */
const ownHash = (pathname) => /\/([a-f0-9]{16,64})\.[^/]+$/.exec(pathname)?.[1];
const MAX_HASH_CACHE = 16384;
export const IMMUTABLE = "public, max-age=31536000, immutable";
export const REVALIDATE = "no-cache";

function qualities(header) {
  const values = new Map();
  for (const part of (header ?? "").split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    if (!name) continue;
    let q = 1;
    for (const param of params) {
      const pair = param.trim().split("=");
      if (pair[0] === "q")
        q = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(pair[1] ?? "")
          ? Number(pair[1])
          : 0;
    }
    values.set(name, Math.max(values.get(name) ?? 0, q));
  }
  const wildcard = values.get("*");
  return {
    br: values.get("br") ?? wildcard ?? 0,
    gzip: values.get("gzip") ?? wildcard ?? 0,
    identity: values.get("identity") ?? (wildcard === 0 ? 0 : 1),
  };
}
const tags = (value) => (value ?? "").split(",").map((v) => v.trim());
const weak = (value) => value.replace(/^W\//, "");
const date = (value) => (value ? Date.parse(value) : NaN);
function rangeFor(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match || (!match[1] && !match[2])) return undefined; // Ignore unsupported/multiple ranges.
  const first = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const last =
    match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (
    !Number.isSafeInteger(first) ||
    !Number.isSafeInteger(last) ||
    first > last ||
    first >= size
  )
    return null;
  return { start: first, end: last };
}

/** A sidecar is only trusted when it is at least as new as the bytes it encodes. */
async function sidecar(file, info, suffix) {
  try {
    const encoded = await stat(file + suffix);
    if (encoded.isFile() && encoded.mtimeMs >= info.mtimeMs) return encoded;
  } catch {
    /* absent */
  }
  return undefined;
}

/** Lets the bytes `start` to `end` through. */
function part({ start, end }) {
  let at = 0;
  return new Transform({
    transform(bytes, _, done) {
      const from = at;
      at += bytes.length;
      done(
        null,
        bytes.subarray(Math.max(0, start - from), Math.max(0, end + 1 - from)),
      );
    },
  });
}

/**
 * Written by the build beside `index.html`: address → [packed bytes, bytes, hash]
 * of every file that is there as `.br` alone, so none is unpacked to learn them.
 */
export const PACKED_LIST = "packed-files.json";
function packedList(folder) {
  try {
    return JSON.parse(readFileSync(join(folder, PACKED_LIST), "utf8"));
  } catch {
    return {}; // An older release, or none.
  }
}

const RELEASE = /^\d{8}-\d{6}-[0-9a-f]{12}$/;
/**
 * The folders of the releases before this one, the latest first: those that
 * were live, as `public_client.py` wrote them down, then others by the time in
 * their names. Many of those were only staged.
 */
export function earlierReleases(root, count = 3) {
  const own = basename(root);
  if (!RELEASE.test(own)) return [];
  const releases = dirname(root),
    there = readdirSync(releases, { withFileTypes: true })
      .filter((e) => e.isDirectory() && RELEASE.test(e.name))
      .map(({ name }) => name);
  let live = [];
  try {
    const record = JSON.parse(
      readFileSync(join(releases, "../release.json"), "utf8"),
    );
    if (basename(record.release) === own)
      live = (record.earlier ?? [])
        .map(({ release }) => basename(release))
        .filter((name) => there.includes(name));
  } catch {
    // No record, as in a test.
  }
  const older = there
    .filter((name) => name < own)
    .sort()
    .reverse();
  return [...new Set([...live, ...older])]
    .slice(0, count)
    .map((name) => join(releases, name));
}

export function assetDelivery(root) {
  const base = resolve(root);
  const earlier = earlierReleases(base);
  const lists = new Map(
    [base, ...earlier].map((folder) => [folder, packedList(folder)]),
  );
  const hashes = new Map();
  /** Hash and size of the plain bytes; `packed`: the file holds them as Brotli. */
  async function digest(file, info, packed) {
    const key = `${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
    const old = hashes.get(file);
    if (old?.key === key) {
      hashes.delete(file);
      hashes.set(file, old);
      return old.promise;
    }
    const promise = (async () => {
      const hash = createHash("sha256");
      let size = 0;
      await pipeline(
        createReadStream(file),
        ...(packed ? [createBrotliDecompress()] : []),
        async (plain) => {
          for await (const bytes of plain) {
            hash.update(bytes);
            size += bytes.length;
          }
        },
      );
      return { sha: hash.digest("hex"), size };
    })();
    if (hashes.has(file)) hashes.delete(file);
    else if (hashes.size >= MAX_HASH_CACHE)
      hashes.delete(hashes.keys().next().value);
    hashes.set(file, { key, promise });
    try {
      return await promise;
    } catch (error) {
      hashes.delete(file);
      throw error;
    }
  }
  async function inRelease(folder, pathname) {
    const plain = resolve(folder, `.${pathname}`);
    if (!plain.startsWith(folder + sep)) return undefined;
    for (const packed of servesPacked(pathname) ? [false, true] : [false]) {
      const file = packed ? `${plain}.br` : plain;
      try {
        if ((await realpath(file)) !== file) return undefined;
        const info = await stat(file);
        if (!info.isFile()) continue;
        const [bytes, size, sha] =
          (packed && lists.get(folder)[pathname]) || [];
        return {
          file,
          info,
          packed,
          ...(bytes === info.size
            ? { size, sha }
            : await digest(file, info, packed)),
        };
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      }
    }
    return undefined;
  }
  async function locate(pathname, wanted) {
    const current = await inRelease(base, pathname);
    const exact = wanted.length >= ASSET_HASH_DIGITS;
    if (current && (!exact || current.sha.startsWith(wanted))) return current;
    for (const folder of earlier) {
      const old = await inRelease(folder, pathname);
      if (old && (!exact || old.sha.startsWith(wanted))) return old;
    }
    return current;
  }
  return function middleware(req, res, next) {
    let pathname, wanted;
    try {
      const url = new URL(req.url, "http://local");
      pathname = decodeURIComponent(url.pathname);
      wanted = url.searchParams.get("v") ?? "";
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (!isPublicAssetPath(pathname)) return next();
    const extension = extname(pathname).toLowerCase();
    const type =
      CREW_PACK.test(pathname) || ICON_PACK.test(pathname)
        ? "application/octet-stream"
        : TYPES[extension];
    // Unknown types and the sidecars themselves are not part of the public surface.
    if (!type || SIDECARS.has(extension)) return next();
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    void (async () => {
      const found = await locate(pathname, wanted);
      if (!found) {
        res.writeHead(404).end();
        return;
      }
      const { file, info, packed, sha, size } = found;
      const q = qualities(req.headers["accept-encoding"]);
      res.setHeader("Vary", "Accept-Encoding");
      if (q.br === 0 && q.gzip === 0 && q.identity === 0) {
        res.writeHead(406).end();
        return;
      }
      const identityTag = `"sha256-${sha}"`;
      const modified = Math.floor(info.mtimeMs / 1000) * 1000;
      const ifRange = req.headers["if-range"];
      const rangeAllowed =
        !ifRange ||
        ifRange === identityTag ||
        (!ifRange.includes('"') && date(ifRange) >= modified);
      const range =
        req.method === "GET" && q.identity > 0 && rangeAllowed
          ? rangeFor(req.headers.range, size)
          : undefined;
      // Encoding choice: precompressed brotli, then precompressed or on-the-fly
      // gzip, only for compressible types and never alongside a byte range.
      let encoding;
      let source = file;
      if (range === undefined && COMPRESSIBLE.has(extension)) {
        const preferBr = q.br > 0 && q.br >= q.gzip && q.br >= q.identity;
        const preferGzip = q.gzip > 0 && q.gzip >= q.identity;
        if (preferBr && (packed || (await sidecar(file, info, ".br")))) {
          encoding = "br";
          if (!packed) source = file + ".br";
        } else if (preferGzip) {
          encoding = "gzip";
          if (!packed && (await sidecar(file, info, ".gz")))
            source = file + ".gz";
        }
      }
      const named = ownHash(pathname);
      const etag = encoding ? `W/"sha256-${sha}-${encoding}"` : identityTag;
      res.setHeader("Content-Type", type);
      res.setHeader(
        "Cache-Control",
        isImmutableAssetPath(pathname) ||
          (wanted.length >= ASSET_HASH_DIGITS && sha.startsWith(wanted)) ||
          (named && sha.startsWith(named))
          ? IMMUTABLE
          : REVALIDATE,
      );
      res.setHeader("ETag", etag);
      res.setHeader("Last-Modified", new Date(modified).toUTCString());
      res.setHeader("Accept-Ranges", "bytes");
      if (encoding) res.setHeader("Content-Encoding", encoding);
      const match = req.headers["if-match"];
      if (
        (match &&
          !tags(match).some(
            (tag) =>
              tag === "*" ||
              (!tag.startsWith("W/") && !etag.startsWith("W/") && tag === etag),
          )) ||
        (!match && date(req.headers["if-unmodified-since"]) < modified)
      ) {
        res.removeHeader("Content-Encoding");
        res.writeHead(412).end();
        return;
      }
      const none = req.headers["if-none-match"];
      if (
        (none &&
          tags(none).some((tag) => tag === "*" || weak(tag) === weak(etag))) ||
        (!none && date(req.headers["if-modified-since"]) >= modified)
      ) {
        res.writeHead(304).end();
        return;
      }
      if (range === null) {
        res.setHeader("Content-Range", `bytes */${size}`);
        res.writeHead(416).end();
        return;
      }
      const dictionary = dictionaryPattern(pathname);
      if (dictionary && !range) res.setHeader("Use-As-Dictionary", dictionary);
      if (range) {
        res.setHeader(
          "Content-Range",
          `bytes ${range.start}-${range.end}/${size}`,
        );
        res.setHeader("Content-Length", range.end - range.start + 1);
        res.statusCode = 206;
      } else if (!encoding) res.setHeader("Content-Length", size);
      else if (source !== file || encoding === "br")
        res.setHeader("Content-Length", (await stat(source)).size);
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      const unpack = packed && encoding !== "br";
      await pipeline(
        createReadStream(source, unpack ? {} : (range ?? {})),
        ...(unpack ? [createBrotliDecompress()] : []),
        ...(unpack && range ? [part(range)] : []),
        ...(encoding === "gzip" && source === file
          ? [createGzip({ level: 6 })]
          : []),
        res,
      );
    })().catch((error) => {
      if (res.destroyed) return;
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.removeHeader("Content-Encoding");
      res.removeHeader("Content-Length");
      res
        .writeHead(
          error.code === "ENOENT" || error.code === "ENOTDIR" ? 404 : 500,
        )
        .end();
    });
  };
}
