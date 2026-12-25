import { expect, test } from "vitest";
import { CELESTIAL_ASSETS } from "@sidereal/content/celestial-assets";
import {
  REVIEWED_NATIVE_PLANETS,
  reviewedNativePlanet,
} from "./reviewed-native-planet-catalog";
import { FIRST_STAR, STAR_KINDS, starKind } from "@sidereal/content/stars";
test("every authority-selectable Genesis asset matches the native runtime catalog", () => {
  const planets = CELESTIAL_ASSETS.filter((a) => a.kind === "planet");
  expect(planets.map((a) => a.id).sort()).toEqual(
    REVIEWED_NATIVE_PLANETS.map((a) => a.id).sort(),
  );
  for (const asset of planets)
    expect(reviewedNativePlanet(asset.id)).toMatchObject({
      id: asset.id,
      style: asset.style,
    });
  const stars = CELESTIAL_ASSETS.filter((a) => a.kind === "star");
  expect(stars.map((a) => a.id)).toEqual([
    FIRST_STAR,
    ...STAR_KINDS.map((k) => k.id),
  ]);
  for (const asset of stars) expect(starKind(asset.id)).toBeDefined();
});
