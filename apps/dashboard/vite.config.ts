import { crewPublicAssets } from "../../scripts/crew-public-assets";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
const config = JSON.parse(
  execFileSync(
    "python3",
    [
      fileURLToPath(new URL("../../scripts/public_config.py", import.meta.url)),
      "dashboard",
    ],
    { encoding: "utf8" },
  ),
) as {
  database: string;
  databaseUrl: string;
  clientPort: number;
  publicClientUrl: string;
  dashboardPort: number;
  allowedHosts: string[];
  authIssuer: string;
  authOrigin: string;
  authoringClientId: string;
};
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), crewPublicAssets()],
  define: {
    "import.meta.env.VITE_PUBLIC_CLIENT_URL": JSON.stringify(
      config.publicClientUrl,
    ),
    "import.meta.env.VITE_AUTH_ISSUER": JSON.stringify(config.authIssuer),
    "import.meta.env.VITE_AUTH_ORIGIN": JSON.stringify(config.authOrigin),
    "import.meta.env.VITE_AUTHORING_CLIENT_ID": JSON.stringify(
      config.authoringClientId,
    ),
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
    // Shared-tree tools may truncate then rewrite a source file. Do not cache
    // its transient empty contents as a valid ESM module during hot reload.
    watch: {
      awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
    },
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
  build: { outDir: "dist", emptyOutDir: true },
});
