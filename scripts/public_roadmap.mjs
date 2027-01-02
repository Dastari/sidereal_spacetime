import { open } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The independent snapshot lives beside the immutable game and delivery trees.
const root = fileURLToPath(new URL("../../roadmap/", import.meta.url));
const types = new Map([
  ["index.html", "text/html; charset=utf-8"],
  ["roadmap.css", "text/css; charset=utf-8"],
  ["roadmap.js", "text/javascript; charset=utf-8"],
  ["data.json", "application/json"],
  ["sky.webp", "image/webp"],
  ["logo.svg", "image/svg+xml"],
  ...["Rajdhani-Bold", "Orbitron-Variable", "FiraSans-Regular"].map((name) => [
    name + ".woff2",
    "font/woff2",
  ]),
]);

export function roadmap(directory = root) {
  return async (req, res, next) => {
    const path = req.url.split("?")[0];
    if (path !== "/roadmap" && !path.startsWith("/roadmap/")) return next();
    const file = path.slice(9) || "index.html";
    const sample = /^samples\/[1-9]\d*-[a-f0-9]{16}-(thumb|full)\.webp$/.test(
      file,
    );
    if (!types.has(file) && !sample) {
      res.writeHead(404).end();
      return;
    }
    if (!["GET", "HEAD"].includes(req.method)) {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    const gzip =
      file === "data.json" &&
      /\bgzip\b/.test(req.headers["accept-encoding"] || "");
    let handle;
    try {
      handle = await open(join(directory, file + (gzip ? ".gz" : "")));
      const stat = await handle.stat();
      const tag = '"' + stat.ino + "-" + stat.mtimeMs + "-" + stat.size + '"';
      if (req.headers["if-none-match"] === tag) {
        res.writeHead(304, { ETag: tag, Vary: "Accept-Encoding" }).end();
        return;
      }
      const bytes = req.method === "HEAD" ? undefined : await handle.readFile();
      res.writeHead(200, {
        "Content-Type": sample ? "image/webp" : types.get(file),
        ETag: tag,
        "Content-Length": stat.size,
        "Cache-Control": sample
          ? "public, max-age=86400, immutable"
          : "no-cache",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        Vary: "Accept-Encoding",
        ...(gzip ? { "Content-Encoding": "gzip" } : {}),
      });
      res.end(req.method === "HEAD" ? undefined : bytes);
    } catch {
      if (sample) return res.writeHead(404).end();
      res
        .writeHead(503, { "Retry-After": "60" })
        .end("Roadmap temporarily unavailable");
    } finally {
      await handle?.close();
    }
  };
}
