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
      "Star size",
      "×",
      1,
      10,
      2,
      "Multiplies the stored radius for display. The default is 5. At 8 a nearby star fills the view. Radiation range stays the same.",
    ],
    planet: [
      "Planet size",
      "×",
      1,
      6,
      2,
      "Multiplies the stored planet radius for display. The default is 2.5. Chart symbols grow more slowly to leave space for names.",
    ],
    moon: [
      "Moon size",
      "×",
      1,
      4,
      2,
      "Multiplies the stored moon radius for display. The default is 1.2. Use a smaller factor than for planets to keep moons distinct.",
    ],
    clearM: [
      "Flight clearance",
      "m",
      100,
      600,
      0,
      "Minimum vertical gap below the flight plane. Increasing it moves stars, planets and moons farther from the camera.",
    ],
    sink: [
      "Centre depth",
      "×",
      1.5,
      3,
      2,
      "Adds this many displayed radii to the flight clearance to set the centre depth. Larger values show more of the rim.",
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
