import type { ReviewedWeatherKit } from "./reviewed-weather-validation";
import type { PlanetRecipe } from "@sidereal/content/environment";
import type { ReviewedComposerInput as NativePlanetKit } from "./reviewed-composer-input";
import type { ModernNativePlanetKit } from "../modern-native-planet-schema";
import { composeCrystalMoonReference as crystalParts } from "./crystal_moon_reference_composition_r008";
import { composeIceMoonReference as iceMoon } from "./ice_moon_reference_composition_r004";
import { composeRockyMoonReference as rockyMoon } from "./rocky_moon_reference_composition_r001";
import {
  composeCraterMoon as craterMoon,
  type CraterMoonLayout,
} from "./crater-moon-composition";
import { composeTemperateReference as temperate } from "./temperate_reference_composition_r003";
import { composeVolcanicReference as volcanic } from "./volcanic_reference_composition_r023";
import { composeGasReference as gas } from "./gas_reference_composition";
import { composeCrystalReference as crystal } from "./crystal_reference_composition_r013";
import { composeToxicReference as toxic } from "./toxic_reference_composition_r007";
import { composeOceanReference as ocean } from "./ocean_reference_composition_r007";
import { composeRockyReference as rocky } from "./rocky_reference_composition_r010";
import { composeDesertReference as desert } from "./planet_reference_composition";
import { composeIceReference as ice } from "./ice_reference_composition_r025";
import {
  cloudColours,
  composeNativeClouds,
} from "./native_cloud_composition_r002";
import { composeClearedToxicReferenceWeather } from "./toxic_fog_reference_clearance";
import { buildReferenceVolcanicSmoke } from "./reference_volcanic_smoke_build";
import type { namedPieces, PlanetPart } from "./coarser-planet";
import { referenceShadowRadius } from "./reference_shadow_radius";

export type ReviewedBuildInput = {
  bodyId: string;
  seed: number;
  lod: 0 | 1 | 2;
  recipe: PlanetRecipe;
  partition?:
    | "complete"
    | "temperate-common-banks"
    | "temperate-lod-banks"
    | "temperate-far";
};
/** Inputs are validated once on worker registration; no kit is mutated here.
 * Readonly structural composer inputs preserve source buffers without cloning.
 */
export function composeReviewedPlanet(
  kit: ModernNativePlanetKit,
  weatherKit: ReviewedWeatherKit | undefined,
  input: ReviewedBuildInput,
) {
  const { seed, lod, recipe, bodyId } = input;
  if (
    !bodyId ||
    bodyId.length > 512 ||
    !Number.isSafeInteger(seed) ||
    !Number.isFinite(recipe.cloudCoverage) ||
    recipe.cloudCoverage < 0 ||
    recipe.cloudCoverage > 1 ||
    ![0, 1, 2].includes(lod)
  )
    throw new Error("Invalid reviewed build intent");
  const partition = input.partition ?? "complete";
  if (
    partition !== "complete" &&
    (String(kit.layout) !== "temperate-native-continents" ||
      ![
        "temperate-common-banks",
        "temperate-lod-banks",
        "temperate-far",
      ].includes(partition))
  )
    throw Error("Unsupported reviewed partition");
  const native: NativePlanetKit = kit;
  const batches = (() => {
    switch (String(kit.layout)) {
      case "desert-geology":
        return desert(native, seed, lod);
      case "rocky-crater-geology":
        return rocky(native, seed, lod);
      case "temperate-native-continents":
        return temperate(
          native,
          seed,
          lod,
          false,
          partition === "complete"
            ? "all"
            : partition === "temperate-common-banks"
              ? "common"
              : partition === "temperate-far"
                ? "far"
                : "lod",
        );
      case "single-glacial-cut-diagnostic":
        return ice(native, seed, lod);
      case "volcanic-regional-geology":
        return volcanic(native, seed, lod);
      case "gas-bands-and-rings":
        return gas(native);
      case "crystal-geology":
        return crystal(native, seed, lod);
      case "connected-toxic-crust":
        return toxic(native, seed, lod);
      case "ocean-island-geology":
        return ocean(native, seed, lod);
      case "crystal-moon-native-body":
        return crystalParts(native, seed, lod);
      case "ice-moon-glacial":
        return iceMoon(native, seed, lod);
      case "solid-moon-craters":
      case "volcanic-moon-craters":
      case "toxic-moon-craters":
      case "hybrid-moon-craters":
        return craterMoon(native, seed, kit.layout as CraterMoonLayout);
      case "rocky-moon-craters":
        return rockyMoon(native, seed, lod);
      default:
        throw new Error("Unregistered reviewed composition layout");
    }
  })();
  const cloudNative: NativePlanetKit | undefined = weatherKit;
  const toxicFog =
    recipe.style === "toxic" &&
    String(weatherKit?.layout) === "toxic-fog-banks";
  const clouds =
    partition !== "temperate-lod-banks" &&
    !toxicFog &&
    cloudNative &&
    recipe.cloudCoverage > 0
      ? composeNativeClouds(
          cloudNative,
          seed,
          recipe.cloudCoverage,
          0,
          recipe.style === "ocean" ? "ocean" : "temperate",
          lod === 2 ? 0.25 : 1,
        )[0]
      : undefined;
  const weather = toxicFog
    ? composeClearedToxicReferenceWeather(
        cloudNative!,
        seed,
        recipe.cloudCoverage,
        batches,
        [8],
      )
    : clouds
      ? {
          positions: clouds.positions,
          normals: clouds.normals,
          // Match Babylon's original number[] upload width; keep narrowing off the main thread.
          indices: clouds.indices.some((index) => index >= 65535)
            ? clouds.indices
            : new Uint16Array(clouds.indices),
          colors: cloudColours(clouds.positions, clouds.normals),
          faces: clouds.indices.length / 3,
          ranges: clouds.ranges,
        }
      : undefined;
  const smoke =
    partition === "temperate-lod-banks"
      ? undefined
      : buildReferenceVolcanicSmoke({ ...recipe, seed }, lod);
  return {
    ...(input.partition ? { partition: input.partition } : {}),
    batches,
    shadowRadii: batches.map((b) => referenceShadowRadius(b.positions)),
    weatherShadowRadius: weather
      ? referenceShadowRadius(weather.positions)
      : undefined,
    weather,
    smoke,
  };
}
export type ReviewedBuildResult = Omit<
  ReturnType<typeof composeReviewedPlanet>,
  "batches" | "weather"
> & {
  batches: (
    ReturnType<typeof composeReviewedPlanet>["batches"][number] | PlanetPart
  )[];
  weather?:
    | ReturnType<typeof composeReviewedPlanet>["weather"]
    | (Omit<PlanetPart, "ranges"> & { ranges?: PlanetPart["ranges"] });
  /** The pieces at which lights stand, when the batches do not name them any more. */
  emitters?: ReturnType<typeof namedPieces>;
  buildMs: number;
};
