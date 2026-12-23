import { crewPublicAssets } from "../../scripts/crew-public-assets";
import { listGameFiles } from "../../scripts/game-files";
import { leanCatalogues } from "../../scripts/lean-catalogues";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
const config = JSON.parse(
  execFileSync(
    "python3",
    [
      fileURLToPath(new URL("../../scripts/public_config.py", import.meta.url)),
      "client",
    ],
    { encoding: "utf8" },
  ),
) as {
  authIssuer: string;
  authClientId: string;
  authOrigin: string;
  database: string;
  databaseUrl: string;
  clientPort: number;
  dashboardPort: number;
  allowedHosts: string[];
};
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [
    react(),
    crewPublicAssets(),
    leanCatalogues(),
    listGameFiles([
      "/apps/client/src/game-root.ts",
      "/packages/render/src/index.ts",
      "/render/src/character-stage.ts",
      "/canvas-ui/src/entry-character.ts",
    ]),
  ],
  resolve: {
    alias: [
      {
        // All 2,911 repository GLBs are glTF 2.0. Narrowing the barrel import
        // drops glTF 1.0, KHR_interactivity (flowGraph), MSFT_audio_emitter
        // (webAudio) and KHR_gaussian_splatting from the client bundle without
        // altering explicit `/2.0/Extensions/...` imports. The `/2.0` barrel
        // registers the same extensions, so it is narrowed as well.
        find: /^@babylonjs\/loaders\/glTF(\/2\.0)?$/,
        replacement: fileURLToPath(
          new URL("../../packages/render/src/gltf2-loader.ts", import.meta.url),
        ),
      },
    ],
  },
  define: {
    "import.meta.env.VITE_AUTH_ISSUER": JSON.stringify(config.authIssuer),
    "import.meta.env.VITE_AUTH_CLIENT_ID": JSON.stringify(config.authClientId),
    "import.meta.env.VITE_AUTH_ORIGIN": JSON.stringify(config.authOrigin),
    "import.meta.env.VITE_DATABASE": JSON.stringify(
      process.env.VITE_DATABASE ?? config.database,
    ),
    "import.meta.env.VITE_CLIENT_PORT": JSON.stringify(
      String(config.clientPort),
    ),
    "import.meta.env.VITE_DASHBOARD_PORT": JSON.stringify(
      String(config.dashboardPort),
    ),
  },
  server: {
    allowedHosts: config.allowedHosts,
    // A workspace dev server must not expose private repository inputs via /@fs.
    fs: {
      deny: [
        ".env",
        ".env.*",
        ".npmrc",
        ".yarnrc.yml",
        "*.{crt,pem,key,p12,pfx,cer,der}",
        "**/.git/**",
        "**/.runtime/**",
        "**/.spacetime-data/**",
        "**/.tools/**",
        "**/docs/**",
        "**/reference/**",
        "**/assets/art-library/**",
        "**/assets/source/**",
        "**/ops/**",
        "**/output/**",
        "**/AGENTS.md",
        "**/PIVOT.md",
        "**/dev.toml",
      ],
    },
    proxy: { "/v1": { target: config.databaseUrl, ws: true } },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            {
              // What the 3D parts share, in one file and not in dozens.
              name: "babylon-shared",
              test: /\/@babylonjs\//,
              minShareCount: 4,
              priority: 5,
            },
            {
              name: "babylon-wgsl",
              test: /\/@babylonjs\/core\/ShadersWGSL\//,
              priority: 20,
            },
            {
              name: "babylon-glsl",
              test: /\/@babylonjs\/core\/Shaders\//,
              priority: 10,
            },
          ],
        },
      },
    },
  },
});
