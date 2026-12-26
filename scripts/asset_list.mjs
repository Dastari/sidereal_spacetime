/**
 * The list of game files the client loads by, made after the build:
 * folder → file → [packed bytes, bytes, hash]. The hash is left out where the
 * address of a file never changes its meaning (see `glb_delivery.mjs`), and
 * small files of that kind are left out altogether.
 *
 * It becomes a script in front of the program, so it is there before the first
 * file is asked for. Only the first screen (`scripts/first-screen.ts`) stands
 * before it.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { brotliCompressSync } from "node:zlib";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ASSET_HASH_DIGITS,
  COMPRESSIBLE,
  isImmutableAssetPath,
} from "./glb_delivery.mjs";

const FOLDERS = ["assets", "reviewed-planets", "reviewed-stars"];
const SMALL_BYTES = 50_000;
const SCRIPT = /<script src="\/assets\/asset-list-[a-f0-9]{8}\.js"><\/script>/;

const sizeOf = async (file) =>
  (await stat(file).catch(() => undefined))?.size ?? Infinity;

export async function assetList(root) {
  const list = {};
  async function walk(folder) {
    const entries = await readdir(join(root, folder), {
      withFileTypes: true,
    }).catch(() => []);
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    const names = new Set(entries.map(({ name }) => name));
    for (const entry of entries) {
      const path = `${folder}/${entry.name}`,
        file = join(root, path),
        extension = extname(entry.name);
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      if (
        !entry.isFile() ||
        /^asset-list-[a-f0-9]{8}\.js$/.test(entry.name) ||
        ((extension === ".br" || extension === ".gz") &&
          names.has(entry.name.slice(0, -extension.length)))
      )
        continue;
      const raw = await sizeOf(file),
        fixed = isImmutableAssetPath(`/${path}`);
      const packed = COMPRESSIBLE.has(extension.toLowerCase())
        ? Math.min(raw, await sizeOf(`${file}.br`))
        : raw;
      if (fixed && packed < SMALL_BYTES) continue;
      const hash = fixed
        ? []
        : [
            createHash("sha256")
              .update(await readFile(file))
              .digest("hex")
              .slice(0, ASSET_HASH_DIGITS),
          ];
      const files = (list[`/${folder}`] ??= {});
      // Fleet URLs already contain the full digest. Shorten only the lookup
      // key, keeping the exact filename for collisions and the real hash for ?v=.
      const short =
        folder === "assets/ship-components/fleet/plain" &&
        /^[a-f0-9]{64}\.bin$/.test(entry.name) &&
        entry.name.slice(0, 12);
      const key =
        short && !names.has(short) && !files[short] ? short : entry.name;
      files[key] = [packed, raw, ...hash];
    }
  }
  for (const folder of FOLDERS) await walk(folder);
  return list;
}

/** Writes the list beside the program and names it in the page. */
export async function writeAssetList(folder) {
  const root = resolve(folder),
    page = join(root, "index.html"),
    code = `globalThis.siderealAssets=${JSON.stringify(await assetList(root))};\n`,
    name = `asset-list-${createHash("sha256").update(code).digest("hex").slice(0, 8)}.js`,
    html = (await readFile(page, "utf8")).replace(SCRIPT, "");
  if (!html.includes("</head>")) throw new Error(`No head in ${page}`);
  const first = html.search(
      /<script\b(?! data-first)|<link\b[^>]*modulepreload/,
    ),
    at = first < 0 ? html.indexOf("</head>") : first;
  await writeFile(join(root, "assets", name), code);
  await writeFile(join(root, "assets", `${name}.br`), brotliCompressSync(code));
  await writeFile(
    page,
    `${html.slice(0, at)}<script src="/assets/${name}"></script>${html.slice(at)}`,
  );
  return { name, bytes: code.length };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const folder = process.argv[2];
  if (!folder) throw new Error("Usage: asset_list.mjs <built app directory>");
  const { name, bytes } = await writeAssetList(folder);
  console.log(`Wrote ${name}, ${(bytes / 1000).toFixed(0)} kB`);
}
