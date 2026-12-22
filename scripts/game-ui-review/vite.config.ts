import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { crewPublicAssets } from "../crew-public-assets";

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));
/** Item pictures come from the source tree; no prepared app is needed. */
const itemPictures: Plugin = {
  name: "item-pictures",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const name =
        /^\/assets\/((?:equipment|crew\/items\/r\d+)\/icons\/(?:grid\/)?[a-z0-9-]+\.png)(?:\?|$)/.exec(
          request.url ?? "",
        )?.[1];
      if (!name) return next();
      readFile(path("../../assets/runtime/" + name)).then(
        (data) => response.setHeader("Content-Type", "image/png").end(data),
        next,
      );
    });
  },
};
export default defineConfig({
  // A root of its own keeps module URLs clear of the published /assets folder.
  root: path("."),
  publicDir: path("../../apps/client/public"),
  cacheDir: path("../../output/vite-game-ui"),
  plugins: [itemPictures, crewPublicAssets()],
  server: {
    host: "127.0.0.1",
    port: 5492,
    strictPort: true,
    hmr: false,
    fs: { allow: [path("../..")] },
    watch: { ignored: ["**/.tools/**", "**/art/**", "**/assets/**"] },
  },
});
