/**
 * Write `.br` sidecars beside compressible files in a built app directory so
 * delivery never re-encodes a release per request. Every browser takes Brotli
 * from the public address; for anything else delivery makes gzip as it sends.
 *
 *   node scripts/precompress_assets.mjs apps/client/dist
 *   node scripts/precompress_assets.mjs apps/client/dist --only-packed
 *
 * The second one is the last step of the client build: it removes the plain
 * files again where the `.br` file is enough, two thirds of a release (#1425).
 *
 * Encoded bytes are cached by content hash and Brotli settings under
 * node_modules/.cache, so a rebuild only pays for files whose bytes changed and
 * an old cache never hands out files made with other settings (#2158). A sidecar is skipped when
 * compression would not save at least 5% or the file is under 1 KiB.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompress, brotliDecompress, constants } from "node:zlib";
import { promisify } from "node:util";
import { COMPRESSIBLE, PACKED_LIST, servesPacked } from "./glb_delivery.mjs";

const brotli = promisify(brotliCompress);
const unbrotli = promisify(brotliDecompress);
// Shared across simultaneous precompress calls, not only the four workers in one call.
const inFlight = new Map();
const MIN_BYTES = 1024;
const MIN_SAVING = 0.05;
const CONCURRENCY = 4;

async function* walk(folder) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
  }
}

function settingsFor(size, extension) {
  return {
    // The largest meshes favour a faster brotli level; everything else gets the best ratio.
    quality: size > 8 * 1024 * 1024 ? 9 : 11,
    mode:
      extension === ".glb" || extension === ".wasm" || extension === ".snp"
        ? constants.BROTLI_MODE_GENERIC
        : constants.BROTLI_MODE_TEXT,
  };
}

/** The name of a cache entry: the bytes and the settings they are packed with. */
export function cacheName(hash, size, extension) {
  const { quality, mode } = settingsFor(size, extension);
  return `${hash}-q${quality}m${mode}.br`;
}

async function encode(bytes, extension) {
  const { quality, mode } = settingsFor(bytes.length, extension);
  return brotli(bytes, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: quality,
      [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
      [constants.BROTLI_PARAM_MODE]: mode,
    },
  });
}

async function publish(cached, output) {
  const temporary = `${cached}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, output, { flag: "wx" });
    // Same-directory rename publishes only complete bytes, including to other processes.
    await rename(temporary, cached);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function cachedEncoding(cache, key, bytes, extension) {
  const cached = join(resolve(cache), cacheName(key, bytes.length, extension));
  let work = inFlight.get(cached);
  if (!work) {
    work = (async () => {
      let output;
      try {
        output = await readFile(cached);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      if (output)
        try {
          // Old builds could publish a truncated entry. A decode alone does not prove
          // Brotli content identity; require the source hash.
          const decoded = await unbrotli(output);
          if (createHash("sha256").update(decoded).digest("hex") === key)
            return output;
        } catch {
          // Made again below.
        }
      output = await encode(bytes, extension);
      await publish(cached, output);
      return output;
    })();
    inFlight.set(cached, work);
  }
  try {
    return await work;
  } finally {
    if (inFlight.get(cached) === work) inFlight.delete(cached);
  }
}

/** @returns {Promise<{files:number, sidecars:number, bytes:number, brotli:number}>} bytes/brotli count files that gained a sidecar. */
export async function precompress(folder, { cache = defaultCache() } = {}) {
  const root = resolve(folder);
  await mkdir(cache, { recursive: true });
  const summary = { files: 0, sidecars: 0, bytes: 0, brotli: 0 };
  const queue = [];
  for await (const file of walk(root)) {
    const extension = extname(file).toLowerCase();
    if (!COMPRESSIBLE.has(extension)) continue;
    queue.push(file);
  }
  let index = 0;
  async function worker() {
    while (index < queue.length) {
      const file = queue[index++];
      const extension = extname(file).toLowerCase();
      const info = await stat(file);
      summary.files++;
      if (info.size < MIN_BYTES) continue;
      const bytes = await readFile(file);
      const key = createHash("sha256").update(bytes).digest("hex");
      const output = await cachedEncoding(cache, key, bytes, extension);
      if (output.length > bytes.length * (1 - MIN_SAVING)) continue;
      // Use the verified in-memory representation; no second read of a mutable cache path.
      await writeFile(file + ".br", output);
      // Delivery trusts a sidecar only when it is not older than its source.
      await utimes(file + ".br", info.atime, new Date(info.mtimeMs + 1000));
      summary.sidecars++;
      summary.bytes += bytes.length;
      summary.brotli += output.length;
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return summary;
}

/** Removes the plain files whose `.br` file unpacks to exactly their bytes. */
export async function dropPlain(folder) {
  const root = resolve(folder),
    queue = [],
    list = {},
    summary = { files: 0, bytes: 0 };
  for await (const file of walk(root)) {
    const address = `/${relative(root, file).split(sep).join("/")}`;
    if (servesPacked(address)) queue.push([file, address]);
  }
  queue.sort(([a], [b]) => (a < b ? -1 : 1));
  let index = 0;
  async function worker() {
    while (index < queue.length) {
      const [file, address] = queue[index++],
        packed = await readFile(`${file}.br`).catch(() => undefined);
      if (!packed) continue;
      const bytes = await readFile(file);
      if (!bytes.equals(await unbrotli(packed)))
        throw new Error(`${file}.br does not unpack to its file`);
      const { atime, mtime } = await stat(file);
      await utimes(`${file}.br`, atime, mtime);
      list[address] = [
        packed.length,
        bytes.length,
        createHash("sha256").update(bytes).digest("hex"),
      ];
      await rm(file);
      summary.files++;
      summary.bytes += bytes.length;
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (summary.files)
    await writeFile(
      join(root, PACKED_LIST),
      JSON.stringify(
        Object.fromEntries(
          queue.flatMap(([, name]) => (list[name] ? [[name, list[name]]] : [])),
        ),
      ),
    );
  return summary;
}

function defaultCache() {
  return fileURLToPath(
    new URL("../node_modules/.cache/sidereal-precompress/", import.meta.url),
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const folder = process.argv[2];
  if (!folder)
    throw new Error("Usage: precompress_assets.mjs <built app directory>");
  const started = Date.now();
  const mb = (n) => (n / 1e6).toFixed(1) + " MB",
    seconds = () => ((Date.now() - started) / 1000).toFixed(1) + "s";
  if (process.argv[3] === "--only-packed") {
    const { files, bytes } = await dropPlain(folder);
    console.log(
      `Removed ${files} plain files beside their packed ones, ${mb(bytes)}, in ${seconds()}`,
    );
  } else {
    const summary = await precompress(folder);
    console.log(
      `Precompressed ${summary.sidecars} sidecars for ${summary.files} compressible files: ` +
        `brotli ${mb(summary.bytes)} -> ${mb(summary.brotli)} in ${seconds()}`,
    );
  }
}
