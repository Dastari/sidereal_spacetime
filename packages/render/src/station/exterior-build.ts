/**
 * Main-thread and test wrapper over `exterior-build-core.ts` that supplies
 * default `stationRoofFields`, `stationRoofBatteries`, and `stationRoofItems`
 * lookups from `@sidereal/content/station-services` and `./roof-fields`.
 */
import type { StationPlan } from "@sidereal/content/station-plan";
import { stationServicesOf } from "@sidereal/content/station-services";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import type { StationKitPaint } from "../station-kit/paints";
import type { StationSink } from "./geometry-core";
import type { StationPieceSet } from "./pieces";
import { stationRoofBatteries, stationRoofFields } from "./roof-fields";
import {
  buildExteriorPackedCore,
  type ExteriorFarResult,
  type ExteriorNearResult,
  type StationRoofField,
  type StationRoofItem,
} from "./exterior-build-core";

export {
  batteriesOver,
  bayUnderRoof,
  buildExteriorPackedCore,
  buildExteriorQuickFar,
  cargoRooms,
  collectPackedTransfers,
  drawJointRoofs,
  compileForWorkerCore as compileForWorker,
  isOnRoof,
  stationCenterAndRadius,
  stationRoofs,
  stationSections,
  type ExteriorFarResult,
  type ExteriorMeshDescriptor,
  type ExteriorNearResult,
  type ExteriorQuickFarResult,
  type ExteriorWorkerMessage,
  type ExteriorWorkerRequest,
  type StationExteriorFurnish,
  type StationRoof,
  type StationRoofField,
  type StationRoofItem,
} from "./exterior-build-core";

/** What is installed on the roofs, each on its own whole tiles: shield emitters,
 * radiators, solar panels, aerials. Guns are drawn by themselves. */
export const stationRoofItems = (
  plan: Pick<StationPlan, "id" | "revision" | "baseRevision">,
): StationRoofItem[] =>
  (
    stationServicesOf(plan.id, plan.revision, plan.baseRevision)?.equipment ??
    []
  ).flatMap(
    ({ component, mount, arm, room, at, quarterTurns, size: [w, d] }) => {
      if (mount !== "roof" || arm) return [];
      const [width, depth] = quarterTurns % 2 ? [d, w] : [w, d];
      return [{ component, quarterTurns, room, at, width, depth }];
    },
  );

export function buildExteriorPacked(
  station: CompiledStation,
  pieces: StationPieceSet,
  options: {
    paintSets?: readonly StationKitPaint[];
    factionId?: string;
    roofFields?: (plan: StationPlan) => readonly StationRoofField[];
    farParts?: (sink: StationSink, plan: StationPlan) => void;
    onNear?: (near: ExteriorNearResult) => void;
  } = {},
): { near: ExteriorNearResult; far: ExteriorFarResult } {
  const { plan } = station;
  return buildExteriorPackedCore(station, pieces, {
    paintSets: options.paintSets,
    factionId: options.factionId,
    roofFields: (options.roofFields ?? stationRoofFields)(plan),
    roofBatteries: stationRoofBatteries(plan),
    roofItems: stationRoofItems(plan),
    farParts: options.farParts,
    onNear: options.onNear,
  });
}
