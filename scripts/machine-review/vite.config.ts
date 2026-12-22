import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));
// Pictures come from a folder outside the repository: MACHINE_ART, with
// `<item>.png` and `<facility>-<size>.png`. Without it the kit glyphs show.
const publicDir = path("../../output/machine-review-public");
mkdirSync(publicDir, { recursive: true });
const art = process.env.MACHINE_ART;
for (const [name, target] of [
  ["fonts", path("../../apps/client/public/fonts")],
  ...(art ? [["art", art]] : []),
])
  if (!existsSync(`${publicDir}/${name}`))
    symlinkSync(target, `${publicDir}/${name}`);

export default defineConfig({
  // A root of its own keeps module URLs clear of the published /assets folder.
  root: path("."),
  publicDir,
  cacheDir: path("../../output/vite-machines"),
  server: {
    host: "127.0.0.1",
    port: 5491,
    strictPort: true,
    hmr: false,
    fs: { allow: [path("../..")] },
    watch: { ignored: ["**/.tools/**", "**/art/**", "**/assets/**"] },
  },
});
