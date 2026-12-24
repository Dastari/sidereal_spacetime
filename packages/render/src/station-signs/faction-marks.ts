/** The mark of each faction on a sign, in a 100 x 100 box: the emblem it has everywhere. */
import { FACTION_EMBLEMS } from "@sidereal/content/faction-emblems";
import type { EmblemId } from "@sidereal/content/ship-prefab";
import { drawEmblemMask } from "../prefab-ship/decal-art";

export const FACTION_SIGNS = FACTION_EMBLEMS;
export type FactionMark = `faction-${Exclude<EmblemId, "none">}`;
export const FACTION_MARKS: readonly FactionMark[] = [
  ...new Set(
    Object.values(FACTION_SIGNS).map(
      ({ emblem }): FactionMark => `faction-${emblem}`,
    ),
  ),
];
export const drawFactionEmblem = (
  c: CanvasRenderingContext2D,
  mark: FactionMark,
) => drawEmblemMask(c, 100, 100, mark.slice("faction-".length) as EmblemId);
export { drawEmblemMask } from "../prefab-ship/decal-art";
