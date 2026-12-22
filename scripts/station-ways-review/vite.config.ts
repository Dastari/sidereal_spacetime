import { fileURLToPath } from "node:url";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { defineConfig, type Plugin } from "vite";

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));
/** Models come from the source tree; no prepared app is needed. */
const TYPES: Record<string, string> = {
  ".glb": "model/gltf-binary",
  ".json": "application/json",
  ".png": "image/png",
};
const runtimeAssets: Plugin = {
  name: "runtime-assets",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const url = (request.url ?? "").split("?", 1)[0]!;
      if (!url.startsWith("/assets/")) return next();
      const name = normalize(decodeURIComponent(url.slice(8)));
      const file = join(path("../../assets/runtime"), name);
      if (
        name.startsWith("..") ||
        !existsSync(file) ||
        !statSync(file).isFile()
      )
        return void response.writeHead(404).end();
      response.setHeader(
        "Content-Type",
        TYPES[extname(file)] ?? "application/octet-stream",
      );
      createReadStream(file).pipe(response);
    });
  },
};
export default defineConfig({
  root: path("."),
  publicDir: path("../../apps/client/public"),
  cacheDir: path(
    `../../output/vite-station-ways${process.env.STATION_WAYS_CACHE ?? ""}`,
  ),
  plugins: [runtimeAssets],
  server: {
    host: "127.0.0.1",
    port: 5519,
    strictPort: true,
    hmr: false,
    fs: { allow: [path("../..")] },
    watch: { ignored: ["**/.tools/**", "**/art/**", "**/assets/**"] },
  },
});
