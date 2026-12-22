#!/usr/bin/env node
/** Bundle the weapon feel review page.
 *  node weapon-feel-build.mjs OUT_DIR [--src TREE]  (TREE defaults to this checkout) */
import { build } from "esbuild";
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
  entryPoints: [join(src, "scripts/prefab-render-harness/weapon-feel.ts")],
  platform: "browser",
  splitting: true,
  outdir: resolve(process.argv[2]),
});
