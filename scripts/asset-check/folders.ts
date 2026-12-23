/** The revisions of the station models that the game loads today. */
import { readFileSync } from "node:fs";

export function stationFolders(root: string) {
  const loaded = (file: string) =>
    /\/assets\/(station\/[a-z]+-r\d+)\//.exec(
      readFileSync(`${root}/packages/render/src/${file}`, "utf8"),
    )![1]!;
  return {
    structure: loaded("station-kit/game-kit.ts"),
    furnish: loaded("station-furnish/game-furnish.ts"),
  };
}
