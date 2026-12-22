#!/usr/bin/env node
/** Bundle the weapon review pages.
 *  node weapon-feel-build.mjs OUT_DIR [--src TREE]  (TREE defaults to this checkout) */
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const here = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const i = process.argv.indexOf("--src");
const src = i < 0 ? here : resolve(process.argv[i + 1]);
await build({
  bundle: true,
  format: "esm",
  logLevel: "error",
  define: { "import.meta.env.DEV": "false", "import.meta.env": "{}" },
  loader: { ".glsl": "text" },
  entryPoints: ["weapon-feel", "weapon-surfaces"]
    .map((page) => join(src, `scripts/prefab-render-harness/${page}.ts`))
    .filter((file) => existsSync(file)),
  platform: "browser",
  splitting: true,
  outdir: resolve(process.argv[2]),
});
