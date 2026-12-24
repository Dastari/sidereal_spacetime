import { readFile, realpath, stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";
import type { Plugin } from "vite";

const PUBLIC_ASSET_ROOTS = [
  "assets",
  "reviewed-planets",
  "reviewed-stars",
  "map-snapshots",
  "help",
] as const;

const CONTENT_TYPES: Record<string, string> = {
  ".bin": "application/octet-stream",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".hdr": "application/octet-stream",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".json": "application/json; charset=utf-8",
  ".ktx2": "image/ktx2",
  ".md": "text/markdown; charset=utf-8",
  ".pack": "application/octet-stream",
  ".png": "image/png",
  ".snp": "application/octet-stream",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
};

export function assetContentType(filePath: string): string {
  return (
    CONTENT_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream"
  );
}

function isManagedPublicAssetUrl(url: string): boolean {
  const pathname = url.split("?", 1)[0].split("#", 1)[0];
  return PUBLIC_ASSET_ROOTS.some((root) => pathname.startsWith(`/${root}/`));
}

// Vite's public-file index compares partially decoded URLs. The study filenames
// contain both @ (body fit) and # (hair cut), so requests can fall through to
// index.html. Serve only prepared, published GLB parts with this exact grammar.
export async function publicCrewPart(publicDir: string, url: string) {
  const path = url.split("?", 1)[0].replace(/%40/g, "@").replace(/%23/g, "#");
  if (
    !/^\/assets\/crew\/(?:study-v2-r\d+|refit-r\d+|eva-pack-r\d+|visors-r\d+|medical-r\d+)\/parts\/(?:hair|groom|armor|outfits|headwear)\/[a-z0-9_]+(?:\.[a-z0-9_]+)+@(?:wide|narrow|all)(?:#(?:full|cap|fringe))?(?:@(?:seated|lying|lying_r|lying_l))?\.glb$/.test(
      path,
    )
  )
    return;
  const root = join(await realpath(publicDir), "assets", "crew");
  const resolved = await realpath(join(publicDir, path));
  if (resolved.startsWith(root + sep)) return resolved;
}

// Vite caches `publicDir` filenames in memory at startup and updates them
// asynchronously via chokidar. Re-running `prepare_app.py` / `dev.py up-client`
// while Vite is already serving can therefore miss newly staged or updated
// files and fall through to SPA `index.html`. Resolve prepared public assets
// directly against `publicDir` with strict realpath containment.
export async function publicPreparedAsset(
  publicDir: string,
  url: string,
): Promise<{ file: string; contentType: string } | undefined> {
  try {
    const crewFile = await publicCrewPart(publicDir, url);
    if (crewFile) {
      return { file: crewFile, contentType: "model/gltf-binary" };
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const rawPath = url.split("?", 1)[0].split("#", 1)[0];
  const matchedRoot = PUBLIC_ASSET_ROOTS.find((root) =>
    rawPath.startsWith(`/${root}/`),
  );
  if (!matchedRoot) return undefined;
  const relativeRaw = rawPath.slice(`/${matchedRoot}/`.length);
  if (!relativeRaw) return undefined;
  const segments: string[] = [];
  for (const segment of relativeRaw.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return undefined;
    }
    if (
      !decoded ||
      decoded === "." ||
      decoded === ".." ||
      decoded.startsWith(".prepare-tmp-") ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0")
    ) {
      return undefined;
    }
    segments.push(decoded);
  }
  try {
    const root = await realpath(join(publicDir, matchedRoot));
    const resolved = await realpath(join(root, ...segments));
    if (!resolved.startsWith(root + sep)) return undefined;
    const info = await stat(resolved);
    if (!info.isFile()) return undefined;
    return { file: resolved, contentType: assetContentType(resolved) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export function crewPublicAssets(): Plugin {
  return {
    name: "sidereal-public-crew-parts",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = request.url;
        if (
          !url ||
          !isManagedPublicAssetUrl(url) ||
          !server.config.publicDir ||
          (request.method !== "GET" && request.method !== "HEAD")
        )
          return next();
        try {
          const asset = await publicPreparedAsset(server.config.publicDir, url);
          if (!asset) {
            response.statusCode = 404;
            response.end();
            return;
          }
          const data = await readFile(asset.file);
          response.setHeader("Content-Type", asset.contentType);
          response.setHeader("Content-Length", data.byteLength);
          response.setHeader("Cache-Control", "no-cache");
          response.end(request.method === "HEAD" ? undefined : data);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT")
            return next(error);
          response.statusCode = 404;
          response.end();
        }
      });
    },
  };
}
