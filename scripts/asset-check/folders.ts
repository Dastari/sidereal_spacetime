/** The revisions of the station models that the game loads today. */
import { readFileSync } from "node:fs";
import machines from "../../packages/render/src/machine-kit/machine-kit.json";

/** Ships have parts with the same names: machines of the shared kit get this first. */
export const MACHINE = "machine-kit:";

export function stationFolders(root: string) {
  const loaded = (file: string) =>
    /\/assets\/(station\/[a-z]+-r\d+)\//.exec(
      readFileSync(`${root}/packages/render/src/${file}`, "utf8"),
    )![1]!;
  return {
    structure: loaded("station-kit/game-kit.ts"),
    furnish: loaded("station-furnish/game-furnish.ts"),
    machines: `machine-kit/${machines.revision}`,
  };
}
