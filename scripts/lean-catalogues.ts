import type { Plugin } from "vite";
import {
  OPEN_TECHNOLOGY,
  technologyOf,
  type Technology,
} from "../packages/content/src/technology";
import type { TechnologyPack } from "../packages/content/src/technology-art";

/** What a file entry may hold to count as one: its name, and what tools and tests check it with. */
const FOR_CHECKS = new Set(["sha256", "bytes", "tris"]);

const isFileEntry = (value: Record<string, unknown>) =>
  typeof value.file === "string" &&
  typeof value.sha256 === "string" &&
  Object.keys(value).every((key) => key === "file" || FOR_CHECKS.has(key));

/** A catalogue without the checksum, size and triangle count of its model files. An entry that
 * holds anything else stays whole. */
export function leanCatalogue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(leanCatalogue);
  if (!value || typeof value !== "object") return value;
  const entry = value as Record<string, unknown>;
  if (isFileEntry(entry)) return { file: entry.file };
  return Object.fromEntries(
    Object.entries(entry).map(([key, inner]) => [key, leanCatalogue(inner)]),
  );
}

/** Only item-models.ts reads these three catalogues in the browser. Its icon
 * URLs use eight characters of the image hash. Keep the full pins, source
 * models and layout metadata in the original files for the art checks. */
export function clientCatalogue(
  id: string,
  value: unknown,
  open: Technology = OPEN_TECHNOLOGY,
) {
  if (id.includes("/technology-art/")) {
    // Keep full verification pins for each accessible model, including its far
    // version. The archive itself and the icon-to-source links are build inputs.
    const pack = value as TechnologyPack;
    return {
      pieces: pack.pieces.filter(({ id }) => technologyOf(id) <= open),
      parts: Object.fromEntries(
        Object.entries(pack.parts)
          .filter(([id]) => technologyOf(id) <= open)
          .map(([id, icon]) => [id, { sha256: icon.sha256.slice(0, 8) }]),
      ),
    };
  }
  const group = id.endsWith("/item-icons.catalog.json")
    ? "items"
    : /\/(?:ship-part|cabin)-icons\.catalog\.json$/.test(id)
      ? "parts"
      : undefined;
  if (!group) return leanCatalogue(value);

  const catalogue = value as Record<string, Record<string, { sha256: string }>>;
  return {
    ...catalogue,
    [group]: Object.fromEntries(
      Object.entries(catalogue[group]).map(([key, icon]) => [
        key,
        { sha256: icon.sha256.slice(0, 8) },
      ]),
    ),
  };
}

/** Checksums do not compress: 32 bytes for each of about 2,800 files in the program every player
 * downloads, and the program never reads them. `StudyFile` in `crew-study.ts` leaves them out too. */
export function leanCatalogues(): Plugin {
  // The development server also serves art previews of locked levels.
  let open: Technology = OPEN_TECHNOLOGY;
  return {
    configResolved(config) {
      if (config.command === "serve") open = 5;
    },
    name: "sidereal-lean-catalogues",
    enforce: "pre",
    transform: {
      filter: {
        id: /\/packages\/content\/src\/(?:[\w-]+\.catalog|technology-art\/[\w-]+)\.json$/,
      },
      handler: (code, id) => ({
        code: JSON.stringify(clientCatalogue(id, JSON.parse(code), open)),
        map: null,
      }),
    },
  };
}
