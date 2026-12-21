#!/usr/bin/env node
/** Bundle the crew motion review for one source tree: node metrics and browser page.
 *  node crew-motion-build.mjs OUT_DIR [--src TREE]  (TREE defaults to this checkout) */
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const here = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(process.argv[2]);
const i = process.argv.indexOf("--src");
const src = i < 0 ? here : resolve(process.argv[i + 1]);
const page = join(src, "scripts/prefab-render-harness");
const common = {
  bundle: true,
  format: "esm",
  logLevel: "error",
  nodePaths: [join(here, "node_modules")],
  define: { "import.meta.env.DEV": "false", "import.meta.env": "{}" },
  loader: { ".glsl": "text" },
};
await Promise.all([
  build({
    ...common,
    entryPoints: [join(page, "crew-motion-metrics.ts")],
    platform: "node",
    outfile: join(out, "metrics.mjs"),
    banner: {
      js: "import{createRequire}from'node:module';const require=createRequire(import.meta.url);",
    },
  }),
  existsSync(join(page, "crew-motion.ts")) &&
    build({
      ...common,
      entryPoints: [join(page, "crew-motion.ts")],
      platform: "browser",
      splitting: true,
      outdir: join(out, "web"),
    }),
]);
