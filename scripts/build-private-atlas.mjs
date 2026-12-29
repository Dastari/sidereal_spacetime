// Opt-in review build. Never add this output to an application's public tree.
import { build, preview } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { packPlanets, PACKS } from "./pack_planets.mjs";
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("./atlas/", import.meta.url));
const outDir = join(root, "dist");
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const digest = (b) => createHash("sha256").update(b).digest("hex");
const pins = json("packages/render/src/prefab-ship/orbital-kit.json");
const catalogue = json("apps/dashboard/src/atlas/catalogue.json");
const kit = readFileSync("assets/source/ship-kit/orbital-r001/orbital.kit.gz");
if (digest(kit) !== pins.sha256)
  throw Error("Orbital kit mismatch. Check Git LFS.");
const { authOrigin } = JSON.parse(
  execFileSync("python3", ["scripts/public_config.py", "dashboard"], {
    encoding: "utf8",
  }),
);
const options = {
  define: { "import.meta.env.VITE_STUDIO_ORIGIN": JSON.stringify(authOrigin) },
  root,
  configFile: false,
  publicDir: false,
  appType: "mpa",
  build: { outDir, emptyOutDir: true },
};
await build({ ...options, plugins: [react()] });
mkdirSync(join(outDir, "objects"));
const seen = new Set();
function chunk(bytes) {
  const sha256 = digest(bytes);
  if (!seen.has(sha256)) {
    seen.add(sha256);
    writeFileSync(
      join(outDir, "objects", sha256 + ".pack"),
      gzipSync(bytes, { level: 3 }),
    );
  }
  return { sha256, bytes: bytes.length };
}

// Use the same verified handheld models and shared buffers as the dashboard.
execFileSync("python3", ["scripts/prepare_app.py", "dashboard"], {
  stdio: "inherit",
});
const published = "apps/dashboard/public/assets";
const assets = {};
function model(key, bytes, expected) {
  const sha256 = digest(bytes);
  if (expected && sha256 !== expected)
    throw Error("Unexpected revision " + key);
  if (bytes.toString("ascii", 0, 4) !== "glTF")
    throw Error("Missing GLB " + key + " (check Git LFS)");
  const end = 20 + bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.toString("utf8", 20, end));
  const names = (gltf.materials ?? []).map((m) => m.name ?? "");
  const clips = gltf.animations?.map((a, i) => a.name || "Clip " + (i + 1));
  const motion = clips?.length
    ? "Rig"
    : !key.startsWith("orbital/")
      ? undefined
      : key.startsWith("orbital/munition.")
        ? "Flight"
        : names.some((n) => n.includes("~") || n === "rotor")
          ? "Articulated"
          : names.some((n) =>
                /^(emit_|scr_|screen|ion$|core\.|alarm\.|trace\.)/.test(n),
              )
            ? "Signals"
            : undefined;
  // Detached image chunks allow the HTTP cache to reuse shared textures.
  // Reassemble byte-for-byte before handing a GLB to the engine.
  const images = new Set((gltf.images ?? []).map((i) => i.bufferView));
  const chunks = [];
  let cursor = 0;
  for (const i of [...images]
    .filter((i) => i !== undefined)
    .sort(
      (a, b) =>
        (gltf.bufferViews[a].byteOffset ?? 0) -
        (gltf.bufferViews[b].byteOffset ?? 0),
    )) {
    const view = gltf.bufferViews[i];
    const start = end + 8 + (view.byteOffset ?? 0);
    if (view.byteLength < 8192 || start < cursor) continue;
    if (start > cursor) chunks.push(chunk(bytes.subarray(cursor, start)));
    cursor = start + view.byteLength;
    chunks.push(chunk(bytes.subarray(start, cursor)));
  }
  if (cursor < bytes.length) chunks.push(chunk(bytes.subarray(cursor)));
  assets[key] = {
    sha256,
    bytes: bytes.length,
    motion,
    clips,
    chunks: chunks.length > 1 ? chunks : undefined,
  };
}
for (const row of catalogue) {
  if (row.path) {
    const bytes = readFileSync(
      join(published, row.path.slice("/assets/".length)),
    );
    // Match the dashboard library before checking and splitting the GLB.
    model(
      "published/" + row.id,
      row.path.endsWith(".pack") ? gunzipSync(bytes) : bytes,
    );
  } else if (row.file)
    model(
      "component/" + row.id,
      readFileSync("assets/runtime/ship-components/r005/" + row.file),
      row.sha256,
    );
}
const data = gunzipSync(kit);
let offset = 512 * 512 * 4 * 3;
assets["surface/orbital"] = chunk(data.subarray(0, offset));
for (const p of pins.pieces) {
  model("orbital/" + p.id, data.subarray(offset, offset + p.bytes), p.sha256);
  offset += p.bytes;
}
if (offset !== data.length) throw Error("Archive length mismatch");
const manifest = JSON.stringify({
  schema: "sidereal.visual-assets.v1",
  audience: "review",
  assets,
});
const revision = digest(manifest);
writeFileSync(join(outDir, revision + ".json"), manifest);
const index = join(outDir, "index.html");
writeFileSync(
  index,
  readFileSync(index, "utf8").replace(
    "</head>",
    '<meta name="visual-manifest" content="' + revision + '"></head>',
  ),
);
for (const dir of ["reviewed-planets", "reviewed-stars"])
  cpSync("assets/reviewed-celestials/" + dir, join(outDir, dir), {
    recursive: true,
    // Planets come as packed kits and WebP, see pack_planets.mjs and planet_pictures.py.
    filter: (file) =>
      !/reviewed-planets\/.*\/(?:kit\.(?:json|snp)|[^/]+\.png)$/.test(file),
  });
await packPlanets();
cpSync(PACKS, join(outDir, "reviewed-planets"), { recursive: true });
for (const path of [
  "materials/frontier-workshop.hdr",
  "environment/orion-veil-v1.webp",
  "wayfarer-access/r003",
  "hull-access/r002",
  "ship-access/r002",
  "ship-study/wayfarer-authored-r001",
  "ship-study/wayfarer-details-r001",
  "ship-study/wayfarer-dorsal-r001",
  "ship-study/template-authored-r001",
  "ship-study/wayfarer-object-lighting-r002/descriptor.json",
  "ship-components/r004",
  "ship-kit/r002",
  "ship-objects/r001",
  "crew",
  "equipment/icons",
  "ship-objects/freight-r003/cargo-crate-half.png",
  "ship-objects/freight-r003/cargo-crate-half.mask.png",
])
  cpSync(
    join(path === "crew" ? published : "assets/runtime", path),
    join(outDir, "assets", path),
    {
      recursive: true,
    },
  );
console.log(
  "Private Atlas ready",
  Object.keys(assets).length,
  "pins",
  seen.size,
  "unique chunks",
  outDir,
);
if (process.argv.includes("--serve")) {
  const { host, port } = JSON.parse(
    execFileSync(
      "python3",
      [
        "-c",
        'import tomllib,json;print(json.dumps(tomllib.load(open("dev.toml","rb"))["atlas"]))',
      ],
      { encoding: "utf8" },
    ),
  );
  if (!["localhost", "127.0.0.1", "::1"].includes(host))
    throw Error(
      "Keep draft art on loopback. Use an authenticated proxy for remote access.",
    );
  const server = await preview({
    ...options,
    preview: { host, port, strictPort: true, cors: false },
  });
  server.printUrls();
}
