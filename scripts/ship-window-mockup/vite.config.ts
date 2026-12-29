/** The design page of the ship window. Private pictures come from outside the repository. */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));
const files: Plugin = {
  name: "files",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const [, from, name] =
        /^\/(assets|raw|shots)\/([a-z0-9_][a-z0-9._\/-]*)(?:\?|$)/i.exec(
          request.url ?? "",
        ) ?? [];
      if (!name || name.includes("..")) return next();
      readFile(
        (from === "assets"
          ? path("../../assets/runtime/")
          : `/mnt/bulk/renders/shipwindow88/${from}/`) + name,
      ).then(
        (data) =>
          response
            .setHeader(
              "Content-Type",
              name.endsWith("json")
                ? "application/json"
                : "image/" + name.split(".").pop(),
            )
            .end(data),
        () => next(),
      );
    });
  },
};
const noScene: Plugin = {
  name: "no-scene",
  enforce: "pre",
  load: (id) =>
    id.split("?")[0]!.endsWith("/canvas-ui/src/scene-surface.ts")
      ? "export const sceneSurface = () => undefined;"
      : undefined,
};
export default defineConfig({
  root: path("."),
  publicDir: path("../../apps/client/public"),
  cacheDir: path("../../output/vite-ship-window"),
  plugins: [noScene, files],
  server: {
    host: "127.0.0.1",
    port: 5493,
    strictPort: true,
    hmr: false,
    fs: { allow: [path("../..")] },
    watch: { ignored: ["**/assets/**"] },
  },
});
