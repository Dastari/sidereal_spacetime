import { REGISTERED_PREFAB_PINS } from "./prefab-ship-pins";

const QUALIFIED_PASSENGER_BLUEPRINTS = new Set(
  REGISTERED_PREFAB_PINS.map((pin) => pin.blueprintSha256),
);

/**
 * Ship feature qualification gate:
 * - `"passengers"` and `"docking"` are qualified only for registered prefab blueprint pins.
 * - `"device-power"` and `"fitting-disposition"` remain closed until qualified.
 */
export type QualifiedShipFeature =
  "passengers" | "docking" | "device-power" | "fitting-disposition";

export function shipFeatureQualified(
  feature: QualifiedShipFeature,
  blueprintSha256: string,
): boolean {
  if (feature === "passengers" || feature === "docking")
    return QUALIFIED_PASSENGER_BLUEPRINTS.has(blueprintSha256);
  return false;
}
