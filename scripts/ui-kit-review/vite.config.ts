import { defineConfig } from "vite";
export default defineConfig({
  publicDir: "apps/client/public",
  cacheDir: "output/vite-ui-kit",
  server: {
    host: "127.0.0.1",
    strictPort: true,
    watch: { ignored: ["**/.tools/**", "**/art/**"] },
  },
});
