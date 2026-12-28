import type { PlanetStyle } from "@sidereal/content/environment";
import type { ModernNativePlanetLayout } from "./modern-native-planet-schema";
import type { ReviewedNativeEncoding } from "./reviewed-native-planet-encoding";
import catalog from "./reviewed-native-planet-catalog.json";
export interface ReviewedNativeAssetPayload {
  readonly revision: string;
  readonly layout: string;
  readonly kitURL: string;
  readonly textureBaseURL: string;
  readonly sourceKitSha256: string;
  readonly runtimeKitSha256: string;
  readonly encoding: ReviewedNativeEncoding;
  /** The reviewed file in the repository that `scripts/pack_planets.mjs` packs. */
  readonly source: Readonly<{ file: string; sha256: string }>;
}
export interface ReviewedNativePlanetDescriptor extends ReviewedNativeAssetPayload {
  readonly id: string;
  readonly label: string;
  readonly style: PlanetStyle;
  readonly layout: ModernNativePlanetLayout;
  /** It is composed only once. Its versions for the distance are made from that (`coarser-planet.ts`). */
  readonly fixedDetail: boolean;
  readonly glow: boolean;
  readonly localLight: boolean;
  readonly weather?: ReviewedNativeAssetPayload;
}
/** Generated from exact reviewed pins by package_reviewed_native_planets.py.
 * Explicit Genesis selection only; no inference from authoritative body names. */
export const REVIEWED_NATIVE_PLANETS: readonly ReviewedNativePlanetDescriptor[] =
  Object.freeze(
    catalog.map(
      (value) =>
        Object.freeze({
          ...value,
          ...(value.weather ? { weather: Object.freeze(value.weather) } : {}),
        }) as ReviewedNativePlanetDescriptor,
    ),
  );
export function reviewedNativePlanet(
  id: string,
): ReviewedNativePlanetDescriptor | undefined {
  return REVIEWED_NATIVE_PLANETS.find((value) => value.id === id);
}
