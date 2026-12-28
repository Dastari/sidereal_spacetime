import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { assetContentType, crewPublicAssets } from "../crew-public-assets";

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));
/** Pictures and models come from the source tree; no prepared app is needed. */
const sourceAssets: Plugin = {
  name: "source-assets",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const [, from, name] =
        /^\/(assets|map-snapshots)\/((?:[a-z0-9_-][a-z0-9._-]*\/)*[a-z0-9_-][a-z0-9._-]*)(?:\?|$)/i.exec(
          request.url ?? "",
        ) ?? [];
      if (!name) return next();
      const folder =
        from === "assets"
          ? "../../assets/runtime/"
          : "../../assets/reviewed-celestials/map-snapshots/";
      readFile(path(folder + name)).then(
        (data) =>
          response.setHeader("Content-Type", assetContentType(name)).end(data),
        () => next(),
      );
    });
  },
};
/** There is no scene here: the interface paints straight onto its canvas. */
const noScene: Plugin = {
  name: "no-scene",
  enforce: "pre",
  load(id) {
    if (id.split("?")[0]!.endsWith("/canvas-ui/src/scene-surface.ts"))
      return "export const sceneSurface = () => undefined;";
  },
};
export default defineConfig({
  // A root of its own keeps module URLs clear of the published /assets folder.
  root: path("."),
  publicDir: path("../../apps/client/public"),
  cacheDir: path("../../output/vite-game-ui"),
  plugins: [noScene, sourceAssets, crewPublicAssets()],
  server: {
    host: "127.0.0.1",
    port: 5492,
    strictPort: true,
    hmr: false,
    fs: { allow: [path("../..")] },
    watch: { ignored: ["**/.tools/**", "**/art/**", "**/assets/**"] },
  },
});
