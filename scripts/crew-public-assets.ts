import { realpath, readFile } from "node:fs/promises";
import { join, sep } from "node:path";
import type { Plugin } from "vite";

// Vite's public-file index compares partially decoded URLs. The study filenames
// contain both @ (body fit) and # (hair cut), so requests can fall through to
// index.html. Serve only prepared, published GLB parts with this exact grammar.
export async function publicCrewPart(publicDir: string, url: string) {
  const path = url.split("?", 1)[0].replace(/%40/g, "@").replace(/%23/g, "#");
  if (
    !/^\/assets\/crew\/(?:study-v2-r\d+|refit-r\d+)\/parts\/(?:hair|groom|armor|outfits|headwear)\/[a-z0-9_]+(?:\.[a-z0-9_]+)+@(?:wide|narrow|all)(?:#(?:full|cap|fringe))?(?:@(?:seated|lying|lying_r|lying_l))?\.glb$/.test(
      path,
    )
  )
    return;
  const root = join(await realpath(publicDir), "assets", "crew");
  const resolved = await realpath(join(publicDir, path));
  if (resolved.startsWith(root + sep)) return resolved;
}

export function crewPublicAssets(): Plugin {
  return {
    name: "sidereal-public-crew-parts",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = request.url;
        if (
          !url?.startsWith("/assets/crew/") ||
          !server.config.publicDir ||
          (request.method !== "GET" && request.method !== "HEAD")
        )
          return next();
        try {
          const file = await publicCrewPart(server.config.publicDir, url);
          if (!file) return next();
          const data = await readFile(file);
          response.setHeader("Content-Type", "model/gltf-binary");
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
