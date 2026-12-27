/** How much of a planet is drawn: 0 is all of it, 2 what is left far away. */
export type PlanetLOD = 0 | 1 | 2;
/** From this radius on, in points of the picture, a planet gets the next finer version. */
export const PLANET_LOD_PX = { near: 190, middle: 50 } as const;

export function planetLOD(
  pixelRadius: number,
  previous: PlanetLOD = 2,
): PlanetLOD {
  if (previous === 0 && pixelRadius > 150) return 0;
  if (pixelRadius > PLANET_LOD_PX.near) return 0;
  if (previous <= 1 && pixelRadius > 36) return 1;
  return pixelRadius > PLANET_LOD_PX.middle ? 1 : 2;
}
/** Half a point where the version is largest in the picture, for a planet with a radius of one. */
export const planetLODError = (lod: 1 | 2) =>
  0.5 / (lod === 1 ? PLANET_LOD_PX.near : PLANET_LOD_PX.middle);
