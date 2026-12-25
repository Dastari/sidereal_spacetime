/**
 * Packs the planet kits for the game: the reviewed sources stay as they are, the
 * published folder gets one small binary per kit instead of up to 60 MB of text.
 * The format is described beside its reader, `reviewed-native-planet-encoding.ts`.
 *
 *   node scripts/pack_planets.mjs            packs what is missing in .runtime/planet-packs
 *   node scripts/pack_planets.mjs --write    also writes names and hashes into the catalogue
 *
 * Nothing is lost: positions and normals must be 32-bit numbers already, texture
 * coordinates get the rounding the graphics card needs anyway.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SOURCES = join(ROOT, "assets/reviewed-celestials/reviewed-planets");
const CATALOG = join(
  ROOT,
  "packages/render/src/environment/reviewed-native-planet-catalog.json",
);
export const PACKS = join(ROOT, ".runtime/planet-packs");
const WIDTH = { positions: 3, normals: 3, uvs: 2 };
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Groups of `width` 32-bit numbers, byte by byte. */
function planes(numbers, width, size) {
  const out = Buffer.alloc(numbers.length * size);
  let at = 0;
  for (let n = 0; n < width; n++)
    for (let byte = 0; byte < size; byte++)
      for (let i = n; i < numbers.length; i += width)
        out[at++] = numbers[i] >>> (byte * 8);
  return out;
}
/** Each different corner value once, and how far back every corner finds its own. */
function corners(name, field, source) {
  const width = WIDTH[field],
    floats = Float32Array.from(source),
    bits = new Uint32Array(floats.buffer),
    known = new Map(),
    values = [],
    back = new Uint32Array(source.length / width);
  for (let i = 0; i < floats.length; i++)
    if (
      !Number.isFinite(source[i]) ||
      (field !== "uvs" && !Object.is(floats[i], source[i]))
    )
      throw new Error(`${name}: ${field} are not 32-bit numbers`);
  let most = 0;
  for (let i = 0; i < back.length; i++) {
    const value = bits.subarray(i * width, (i + 1) * width),
      key = value.join();
    const at = known.get(key);
    if (at === undefined) {
      known.set(key, known.size);
      values.push(...value);
    } else most = Math.max(most, (back[i] = known.size - at));
  }
  const bytes = most < 256 ? 1 : most < 65536 ? 2 : 3;
  if (most >= 1 << 24) throw new Error(`${name}: too many corners`);
  return [
    { type: "f32", length: floats.length, values: known.size, bytes },
    planes(values, width, 4),
    planes(back, 1, bytes),
  ];
}
function whole(name, source) {
  const numbers = Uint32Array.from(source);
  let ordered = true,
    most = 0;
  for (let i = 0; i < numbers.length; i++) {
    if (numbers[i] !== source[i]) throw new Error(`${name}: not an index`);
    ordered &&= numbers[i] === i;
    most = Math.max(most, numbers[i]);
  }
  const { length } = numbers;
  if (ordered) return [{ type: "sequence", length }];
  const small = most < 256;
  return [
    { type: small ? "u8" : "u32", length },
    planes(numbers, 1, small ? 1 : 4),
  ];
}
export function packKit(kit) {
  const data = [];
  const variants = kit.variants.map((variant) => {
    const packed = { ...variant };
    for (const field of [
      "positions",
      "normals",
      "uvs",
      "indices",
      "triangleMaterials",
    ]) {
      if (variant[field] === undefined) continue;
      const [list, ...parts] = WIDTH[field]
        ? corners(variant.name, field, variant[field])
        : whole(variant.name, variant[field]);
      packed[field] = list;
      data.push(...parts);
    }
    return packed;
  });
  const header = Buffer.from(JSON.stringify({ ...kit, variants })),
    blob = Buffer.concat(data),
    front = Buffer.alloc(16);
  front.write("SDNPK002");
  front.writeUInt32LE(header.length, 8);
  front.writeUInt32LE(blob.length, 12);
  return Buffer.concat([front, header, blob]);
}

/** Sources are text, or for the two largest a first binary form with 64-bit numbers. */
export function readSource(bytes) {
  if (bytes.toString("latin1", 0, 8) !== "SDNPK001") return JSON.parse(bytes);
  const headerLength = bytes.readUInt32LE(8),
    start = Math.ceil((16 + headerLength) / 8) * 8,
    { kit, buffers } = JSON.parse(bytes.subarray(16, 16 + headerLength));
  const lists = buffers.map(({ type, offset, length }) => {
    const from = bytes.byteOffset + start + offset;
    return type === "f64"
      ? new Float64Array(bytes.buffer.slice(from, from + length * 8))
      : new Uint32Array(bytes.buffer.slice(from, from + length * 4));
  });
  for (const variant of kit.variants)
    for (const [field, value] of Object.entries(variant))
      if (value?.$nativeBuffer !== undefined)
        variant[field] = lists[value.$nativeBuffer];
  return kit;
}

async function pack({ revision, file, sha256: pinned }) {
  const bytes = await readFile(join(SOURCES, revision, file));
  if (sha256(bytes) !== pinned)
    throw new Error(
      `${revision}/${file} differs from its pin. Run git lfs pull --include="assets/reviewed-celestials/**"`,
    );
  const packed = packKit(readSource(bytes)),
    hash = sha256(packed),
    name = `kit-${hash.slice(0, 12)}.snp`,
    folder = join(PACKS, revision);
  await mkdir(folder, { recursive: true });
  // A whole file under its name or none, also with two builds at once.
  const temporary = join(folder, `.${process.pid}-${name}`);
  await writeFile(temporary, packed);
  await rename(temporary, join(folder, name));
  return { revision, name, sha256: hash, bytes: packed.length };
}

const whenReady = async (kit) => {
  const { kitURL, runtimeKitSha256 } = kit;
  const file = join(PACKS, kitURL.replace("/reviewed-planets/", ""));
  const bytes = await readFile(file).catch(() => undefined);
  return bytes && sha256(bytes) === runtimeKitSha256;
};
export async function packPlanets({ write = false } = {}) {
  const catalog = JSON.parse(await readFile(CATALOG, "utf8")),
    kits = new Map();
  for (const planet of catalog)
    for (const kit of [planet, planet.weather])
      if (kit) kits.set(kit.revision, [...(kits.get(kit.revision) ?? []), kit]);
  const jobs = [];
  for (const [revision, [{ source }]] of kits)
    if (write || !(await whenReady(kits.get(revision)[0])))
      jobs.push({ revision, ...source });
  const done = [];
  const worker = async () => {
    if (!jobs.length) return;
    const thread = new Worker(fileURLToPath(import.meta.url));
    try {
      for (let job; (job = jobs.shift());) {
        thread.postMessage(job);
        done.push(
          await new Promise((resolve, reject) => {
            thread.once("message", resolve);
            thread.once("error", reject);
          }),
        );
      }
    } finally {
      await thread.terminate();
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  for (const { revision, name, sha256: hash } of done)
    for (const kit of kits.get(revision)) {
      if (!write && kit.runtimeKitSha256 !== hash)
        throw new Error(
          `${revision} packs differently than its pin; run with --write`,
        );
      kit.kitURL = `/reviewed-planets/${revision}/${name}`;
      kit.runtimeKitSha256 = hash;
      kit.encoding = "native-packed-v2";
    }
  if (write) await writeFile(CATALOG, JSON.stringify(catalog, null, 2) + "\n");
  return done;
}

if (!isMainThread)
  parentPort.on("message", async (job) =>
    parentPort.postMessage(await pack(job)),
  );
else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const done = await packPlanets({ write: process.argv.includes("--write") });
  const bytes = done.reduce((sum, pack) => sum + pack.bytes, 0);
  console.log(
    `Packed ${done.length} planet kits, ${(bytes / 1e6).toFixed(1)} MB`,
  );
}
