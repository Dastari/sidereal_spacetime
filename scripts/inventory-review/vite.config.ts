import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { crewPublicAssets } from "../crew-public-assets";

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));
// The runtime folder has the published layout, so a checkout that never ran
// prepare_app.py can still show item pictures and the portrait.
const publicDir = path("../../output/inventory-review-public");
mkdirSync(publicDir, { recursive: true });
for (const [name, target] of [
  ["assets", "../../assets/runtime"],
  ["fonts", "../../apps/client/public/fonts"],
])
  if (!existsSync(`${publicDir}/${name}`))
    symlinkSync(path(target), `${publicDir}/${name}`);

export default defineConfig({
  // A root of its own keeps module URLs clear of the published /assets folder.
  root: path("."),
  publicDir,
  cacheDir: path("../../output/vite-inventory"),
  plugins: [crewPublicAssets()],
  server: {
    host: "127.0.0.1",
    port: 5489,
    strictPort: true,
    hmr: false,
    fs: { allow: [path("../..")] },
    watch: { ignored: ["**/.tools/**", "**/art/**", "**/assets/**"] },
  },
});
