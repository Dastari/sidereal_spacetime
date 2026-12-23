import type { Plugin } from "vite";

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

/** Checksums do not compress: 32 bytes for each of about 2,800 files in the program every player
 * downloads, and the program never reads them. `StudyFile` in `crew-study.ts` leaves them out too. */
export const leanCatalogues = (): Plugin => ({
  name: "sidereal-lean-catalogues",
  enforce: "pre",
  transform: {
    filter: { id: /\/packages\/content\/src\/[\w-]+\.catalog\.json$/ },
    handler: (code) => ({
      code: JSON.stringify(leanCatalogue(JSON.parse(code))),
      map: null,
    }),
  },
});
