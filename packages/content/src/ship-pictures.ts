/**
 * Pictures of ships from above, bow to the right, made with the game's own renderer by
 * scripts/prefab-render-harness/ship-pictures.mjs. A page loads one when it shows that ship.
 */
import pictures from "./ship-pictures.catalog.json";

export interface ShipPictureFile {
  readonly src: string;
  /** What the picture spans in metres, with guns and engines. */
  readonly lengthM: number;
  readonly beamM: number;
}
const CATALOG: Readonly<
  Record<
    string,
    { revision: number; sha256: string; lengthM: number; beamM: number }
  >
> = pictures;

export function shipPictureFile(prefabId: string): ShipPictureFile | undefined {
  if (!Object.hasOwn(CATALOG, prefabId)) return;
  const { sha256, lengthM, beamM } = CATALOG[prefabId]!;
  return {
    src: `/assets/ship-components/pictures-r001/${prefabId}.webp?v=${sha256.slice(0, 8)}`,
    ...{ lengthM, beamM },
  };
}
