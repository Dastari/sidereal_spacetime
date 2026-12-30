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
    star: [
      ...(["Stars: drawn so many times larger", "×", 1, 10, 2] as const),
      "Only the picture. Places, orbits and the reach of the radiation stay. 1 is the size on the map, 5 the usual one, 8 fills the view near a star.",
    ],
    planet: [
      ...(["Planets: drawn so many times larger", "×", 1, 6, 2] as const),
      "Only the picture; also the sign of planets on the star map. 1 is the size on the map, 2.5 the usual one.",
    ],
    moon: [
      ...(["Moons: drawn so many times larger", "×", 1, 4, 2] as const),
      "Only the picture; also the sign of moons on the star map. Keep it well below the planets, or a planet does not rule over its moons.",
    ],
    clearM: [
      ...(["Free space under ships", "m", 100, 600, 0] as const),
      "No star or planet comes nearer to the ships than this from below. Less makes it larger in view; under 100 m it would touch stations.",
    ],
    sink: [
      ...(["Depth of a body, in its own radii", "×", 1.5, 3, 2] as const),
      "How deep the middle of a star or planet lies under its highest place. More shows more of its edge, and makes it smaller in view.",
    ],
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
const isMoon = ({ kind, appearance }: Pick<Body, "kind" | "appearance">) =>
  kind === "moon" || celestialAsset(appearance)?.style === "moon";

/** So many times larger than on the map. */
export function drawnTimes(body: Pick<Body, "kind" | "appearance">) {
  return !isBackdrop(body.kind)
    ? 1
    : body.kind === "star"
      ? BODY_SIZE.star
      : isMoon(body)
        ? BODY_SIZE.moon
        : BODY_SIZE.planet;
}
/** Radius and height as drawn. Rocks stay as they are: ships fly between them and hit them. */
export function drawnSize(body: Body): { radius: number; height: number } {
  const { kind, height } = body;
  if (!isBackdrop(kind)) return { radius: body.radius, height };
  const radius = body.radius * drawnTimes(body);
  return {
    radius,
    height: Math.min(height, -BODY_SIZE.clearM - BODY_SIZE.sink * radius),
  };
}
/** Another one after somebody changed a setting: what was made with the last one is out of date. */
export const bodySizeRevision = (): object => economyFactors();
