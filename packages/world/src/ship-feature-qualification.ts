import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { REGISTERED_PREFAB_PINS } from "./prefab-ship-pins";

const QUALIFIED_PASSENGER_BLUEPRINTS = new Set(
  REGISTERED_PREFAB_PINS.map((pin) => pin.blueprintSha256),
);
type BuildDb = Partial<
  Pick<ViewCtx<InferSchema<typeof world>>["db"], "shipBuild">
>;
export const shipBuildId = (shipId: string, revision: bigint) =>
  `${shipId}@${revision}`;

/**
 * Ship feature qualification gate:
 * - `"passengers"` and `"docking"` are qualified only for registered prefab blueprint pins, and for
 *   a ship that a shipyard changed (#985): that design passed all the rules of a ship here.
 */
export type QualifiedShipFeature = "passengers" | "docking";

export function shipFeatureQualified(
  feature: QualifiedShipFeature,
  instance: { id: string; revision: bigint; blueprintSha256: string },
  db: BuildDb = {},
): boolean {
  if (feature !== "passengers" && feature !== "docking") return false;
  return (
    QUALIFIED_PASSENGER_BLUEPRINTS.has(instance.blueprintSha256) ||
    db.shipBuild?.id.find(shipBuildId(instance.id, instance.revision))
      ?.blueprintSha256 === instance.blueprintSha256
  );
}
