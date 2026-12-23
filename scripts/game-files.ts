import type { Plugin } from "vite";

/** Written beside the program; read by `apps/client/src/game-files.ts`. */
export const GAME_FILES = "assets/game-files.json";

type Part = {
  fileName: string;
  facadeModuleId: string | null;
  imports: string[];
  moduleIds?: string[];
};
/** The named parts and everything they import, without what the page loads first. */
export function gameFiles(
  parts: readonly (Part & { isEntry: boolean })[],
  names: readonly string[],
) {
  const byFile = new Map(parts.map((part) => [part.fileName, part]));
  const withImports = (from: readonly Part[]) => {
    const files = new Set(from.map(({ fileName }) => fileName));
    for (const file of files)
      for (const other of byFile.get(file)?.imports ?? []) files.add(other);
    return files;
  };
  const first = withImports(parts.filter(({ isEntry }) => isEntry)),
    wanted = names.map((name) => {
      // A part shared by several places has no module of its own at the front.
      const part =
        parts.find(({ facadeModuleId }) => facadeModuleId?.endsWith(name)) ??
        parts.find(({ moduleIds }) => moduleIds?.some((m) => m.endsWith(name)));
      if (!part) throw new Error(`No part of the program for ${name}`);
      return part;
    });
  return [...withImports(wanted)]
    .filter((file) => !first.has(file))
    .map((file) => `/${file}`);
}

/** Lists the files that come after sign-in, so the sign-in screen can bring them
 * in once it stands, without running them. */
export const listGameFiles = (names: readonly string[]): Plugin => ({
  name: "sidereal-game-files",
  apply: "build",
  generateBundle(_options, bundle) {
    const parts = Object.values(bundle).filter((part) => part.type === "chunk");
    this.emitFile({
      type: "asset",
      fileName: GAME_FILES,
      source: JSON.stringify(gameFiles(parts, names)),
    });
  },
});
