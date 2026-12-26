/** One independently reproducible set of ship models and pictures per family.
 * Only pins live here. Geometry is fetched by digest on first use. */
export interface TechnologyPiece {
  id: string;
  sha256: string;
  bytes: number;
  triangles: number;
  exits?: number[][];
}
export interface TechnologyPack {
  sha256: string;
  bytes: number;
  pieces: TechnologyPiece[];
  parts: Record<string, { model: string; sha256: string }>;
}

// Vite resolves the catalogue at build time. Plain tsx catalogue and icon
// scripts read the very same files without a generated index in git.
function localPacks(): Record<string, TechnologyPack> {
  if (typeof process === "undefined" || !process.getBuiltinModule) return {};
  const fs = process.getBuiltinModule("node:fs");
  const root = new URL("./technology-art/", import.meta.url);
  if (!fs.existsSync(root)) return {};
  return Object.fromEntries(
    fs
      .readdirSync(root)
      .filter((n) => n.endsWith(".json"))
      .sort()
      .map((n) => [n, JSON.parse(fs.readFileSync(new URL(n, root), "utf8"))]),
  );
}
export const technologyPacks = import.meta.env
  ? import.meta.glob<TechnologyPack>("./technology-art/*.json", {
      eager: true,
      import: "default",
    })
  : localPacks();

export const technologyPieces = Object.values(technologyPacks).flatMap(
  (p) => p.pieces,
);
export const technologyIcons = Object.fromEntries(
  Object.values(technologyPacks).flatMap((p) => Object.entries(p.parts)),
);
