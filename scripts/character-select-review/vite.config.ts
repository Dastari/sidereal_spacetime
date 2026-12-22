import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { crewPublicAssets } from "../crew-public-assets";

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));
export default defineConfig({
  // A root of its own keeps module URLs clear of the published /assets folder.
  root: path("."),
  publicDir: path("../../apps/client/public"),
  cacheDir: path("../../output/vite-character-select"),
  plugins: [crewPublicAssets()],
  server: {
    host: "127.0.0.1",
    port: 5487,
    strictPort: true,
    hmr: false,
    fs: { allow: [path("../..")] },
    watch: { ignored: ["**/.tools/**", "**/art/**", "**/assets/**"] },
  },
});
