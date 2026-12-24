import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const repo = realpathSync(fileURLToPath(new URL("../..", import.meta.url)));

function checkoutIdentity(): Plugin {
  const attach = (server: {
    middlewares: {
      use: (fn: (req: any, res: any, next: () => void) => void) => void;
    };
  }) => {
    server.middlewares.use((req, res, next) => {
      if (req.url === "/__sidereal-checkout" && req.method === "GET") {
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(JSON.stringify({ kind: "ui-kit-review", repo }));
        return;
      }
      next();
    });
  };
  return {
    name: "ui-kit-checkout-identity",
    configureServer: attach,
    configurePreviewServer: attach,
  };
}

export default defineConfig({
  plugins: [checkoutIdentity()],
  publicDir: "apps/client/public",
  cacheDir: "output/vite-ui-kit",
  server: {
    host: "127.0.0.1",
    strictPort: true,
    watch: { ignored: ["**/.tools/**", "**/art/**"] },
  },
});
