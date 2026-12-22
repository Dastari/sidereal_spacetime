import { defineConfig } from "vite";
export default defineConfig({
  publicDir: "assets/art-library",
  cacheDir: "output/vite-conveyor",
  server: {
    host: "127.0.0.1",
    strictPort: true,
    watch: { ignored: ["**/.tools/**", "**/output/**", "**/assets/**"] },
  },
});
