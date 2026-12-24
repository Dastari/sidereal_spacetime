/** The furniture as the game loads it: once, when a station comes near. */
import { machineKitUrl } from "../machine-kit/pieces";
import type { StationPieceSet } from "../station/pieces";
import { loadStationKit, type StationKit } from "../station-kit/kit-file";
import {
  STATION_MACHINES,
  stationFurnishDress,
  stationFurnishFixtures,
  stationFurnishRow,
} from "./furnish";

export const STATION_FURNISH_URLS = [
  ...[
    "armoury",
    "cargo",
    "combat",
    "control",
    "counters",
    "displays",
    "drones",
    "goods",
    "green",
    "habitat",
    "kitchen",
    "living",
    "machines",
    "medical",
    "office",
    "public",
    "seating",
    "security",
    "showroom",
    "works",
  ].map((group) => `/assets/station/furnish-r005/${group}.glb`),
  // The same machines as on ships (#858).
  ...STATION_MACHINES.map(machineKitUrl),
];

let loading: Promise<StationKit> | undefined;
export function stationFurnishKit() {
  return (loading ??= loadStationKit(
    STATION_FURNISH_URLS,
    undefined,
    stationFurnishRow,
  ).catch((error: unknown) => {
    // Ask again at the next station instead of failing for good.
    loading = undefined;
    throw error;
  }));
}
/** Rooms stay empty, and fixtures plain, when the files cannot be had. */
export const stationFurnishPieces = (): Promise<Partial<StationPieceSet>> =>
  stationFurnishKit().then(
    (kit) => ({
      dress: stationFurnishDress(kit),
      fixture: stationFurnishFixtures(kit),
    }),
    (error: unknown) => {
      console.warn("station furniture unavailable", error);
      return {};
    },
  );
