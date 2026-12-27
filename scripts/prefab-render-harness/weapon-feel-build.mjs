#!/usr/bin/env node
/** Bundle the weapon review pages.
 *  node weapon-feel-build.mjs OUT_DIR [--src TREE] [--page station-arena]
 *  (TREE defaults to this checkout) */
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const here = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const opt = (name) => process.argv[process.argv.indexOf(name) + 1];
const src = process.argv.includes("--src") ? resolve(opt("--src")) : here;
const pages = process.argv.includes("--page")
  ? [opt("--page")]
  : ["weapon-feel", "weapon-surfaces"];
await build({
  bundle: true,
  format: "esm",
  logLevel: "error",
  define: {
    "import.meta.env.DEV": "false",
    "import.meta.env": "{}",
    "import.meta.glob": "noFiles",
  },
  // A list of files that only Vite makes: these pages do without them.
  banner: { js: "globalThis.noFiles = () => ({});" },
  loader: { ".glsl": "text" },
  entryPoints: pages
    .map((page) => join(src, `scripts/prefab-render-harness/${page}.ts`))
    .filter((file) => existsSync(file)),
  // WebGPU compilers, which software WebGL never asks for.
  plugins: [
    {
      name: "url",
      setup(b) {
        b.onResolve({ filter: /\?url$/ }, ({ path }) => ({
          path,
          namespace: "url",
        }));
        b.onLoad({ filter: /.*/, namespace: "url" }, () => ({
          contents: 'export default ""',
        }));
      },
    },
  ],
  platform: "browser",
  splitting: true,
  outdir: resolve(process.argv[2]),
});
