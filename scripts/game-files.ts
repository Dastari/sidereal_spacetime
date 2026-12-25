import type { Plugin } from "vite";

/** Written beside the program; read by `apps/client/src/game-files.ts`. */
export const GAME_FILES = "assets/game-files.json";

type Part = {
  fileName: string;
  facadeModuleId: string | null;
  imports: string[];
  moduleIds?: string[];
};
type Parts = readonly (Part & { isEntry: boolean })[];
const withImports = (parts: Parts, from: Parts) => {
  const byFile = new Map(parts.map((part) => [part.fileName, part])),
    files = new Set(from.map(({ fileName }) => fileName));
  for (const file of files)
    for (const other of byFile.get(file)?.imports ?? []) files.add(other);
  return files;
};
/** What the page itself loads first. */
const firstFiles = (parts: Parts) =>
  withImports(
    parts,
    parts.filter(({ isEntry }) => isEntry),
  );

/** The named parts and everything they import, without what the page loads first. */
export function gameFiles(parts: Parts, names: readonly string[]) {
  const first = firstFiles(parts),
    wanted = names.map((name) => {
      // A part shared by several places has no module of its own at the front.
      const part =
        parts.find(({ facadeModuleId }) => facadeModuleId?.endsWith(name)) ??
        parts.find(({ moduleIds }) => moduleIds?.some((m) => m.endsWith(name)));
      if (!part) throw new Error(`No part of the program for ${name}`);
      return part;
    });
  return [...withImports(parts, wanted)]
    .filter((file) => !first.has(file))
    .map((file) => `/${file}`);
}

/** Sample pages of the UI kit: only the gallery window loads them, when it opens.
 * `gallery-window.ts` and `gallery-page.ts` are its small front. */
const SAMPLES =
  /\/canvas-ui\/src\/(?:[\w-]+\/)*(?:[\w-]+-)?gallery(?!-(?:window|page)\.ts)[\w-]*\.ts$/;
/** Sample pages that every player would download with these files. */
export function samplesIn(parts: Parts, files: readonly string[]) {
  const all = new Set([...firstFiles(parts), ...files.map((f) => f.slice(1))]);
  return parts
    .filter(({ fileName }) => all.has(fileName))
    .flatMap(
      ({ moduleIds }) => moduleIds?.filter((m) => SAMPLES.test(m)) ?? [],
    );
}

/** Lists the files that come after sign-in, so the sign-in screen can bring them
 * in once it stands, without running them. */
export const listGameFiles = (names: readonly string[]): Plugin => ({
  name: "sidereal-game-files",
  apply: "build",
  generateBundle(_options, bundle) {
    const parts = Object.values(bundle).filter((part) => part.type === "chunk");
    const files = gameFiles(parts, names),
      samples = samplesIn(parts, files);
    if (samples.length)
      this.error(
        `Every player would download the UI kit's sample pages. Import them only with import(): ${samples.join(", ")}`,
      );
    this.emitFile({
      type: "asset",
      fileName: GAME_FILES,
      source: JSON.stringify(files),
    });
  },
});
