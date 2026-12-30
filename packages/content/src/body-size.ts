/**
 * How large a star, planet or moon is in the picture (#3153). The map keeps the size, the place and the way of each
 * body as they were written; this is the only place that makes it larger, for the scene, the map, what is pointed at
 * and the pictures in windows. The factors are settings of the developer mode.
 */
import { celestialAsset } from "./celestial-assets";
import { economyFactors, tunedRow } from "./economy-factors";

export const BODY_SIZE = tunedRow(
  "space:body-size",
  "Stars and planets",
  { star: 5, planet: 2.5, moon: 1.2, clearM: 180, sink: 1.5 },
  {
    star: ["Stars: drawn so many times larger", "×", 1, 10, 2],
    planet: ["Planets: drawn so many times larger", "×", 1, 6, 2],
    moon: ["Moons: drawn so many times larger", "×", 1, 4, 2],
    clearM: ["Free space under ships", "m", 100, 600],
    sink: ["Depth of a body, in its own radii", "×", 1.5, 3, 2],
  },
  true,
);

type Body = {
  kind: string;
  appearance: string;
  height: number;
  radius: number;
};
export function isBackdrop(kind: string) {
  return kind === "planet" || kind === "moon" || kind === "star";
}
const isMoon = ({ kind, appearance }: Body) =>
  kind === "moon" || celestialAsset(appearance)?.style === "moon";

/** Radius and height as drawn. Rocks stay as they are: ships fly between them and hit them. */
export function drawnSize(body: Body): { radius: number; height: number } {
  const { kind, height } = body;
  if (!isBackdrop(kind)) return { radius: body.radius, height };
  const radius =
    body.radius *
    (kind === "star"
      ? BODY_SIZE.star
      : isMoon(body)
        ? BODY_SIZE.moon
        : BODY_SIZE.planet);
  return {
    radius,
    height: Math.min(height, -BODY_SIZE.clearM - BODY_SIZE.sink * radius),
  };
}
/** Another one after somebody changed a setting: what was made with the last one is out of date. */
export const bodySizeRevision = (): object => economyFactors();
