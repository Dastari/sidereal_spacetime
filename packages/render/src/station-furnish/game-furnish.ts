/** The furniture as the game loads it: once, when a station comes near. */
import type { StationPieceSet } from "../station/pieces";
import { loadStationKit, type StationKit } from "../station-kit/kit-file";
import {
  stationFurnishDress,
  stationFurnishFixtures,
  stationFurnishRow,
} from "./furnish";

export const STATION_FURNISH_URLS = [
  "armoury",
  "cargo",
  "combat",
  "control",
  "counters",
  "displays",
  "goods",
  "green",
  "kitchen",
  "living",
  "machines",
  "medical",
  "office",
  "public",
  "seating",
  "security",
  "works",
].map((group) => `/assets/station/furnish-r001/${group}.glb`);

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
/** Furniture for a view; `outside` uses the version for flight distance.
 * Rooms stay empty, and fixtures plain, when the files cannot be had. */
export const stationFurnishPieces = (
  outside = false,
): Promise<Partial<StationPieceSet>> =>
  stationFurnishKit().then(
    (kit) => {
      const options = { lod: outside ? 1 : 0 } as const;
      return {
        dress: stationFurnishDress(kit, options),
        fixture: stationFurnishFixtures(kit, options),
      };
    },
    (error: unknown) => {
      console.warn("station furniture unavailable", error);
      return {};
    },
  );
