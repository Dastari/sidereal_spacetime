/** The station kit as the game loads it: once, when a station comes near. */
import type { StationPieceSet } from "../station/pieces";
import { loadStationKit, type StationKit } from "./kit-file";
import { stationKitPieces } from "./kit-pieces";
import { stationKitLinks } from "../station-ways-kit";
import { STATION_FIXED_PAINT_ROW, stationKitFaction } from "./paints";

export const STATION_KIT_URLS = [
  "structure",
  "ways",
  "hull",
  "facade",
  "roof",
  "docks",
  "services",
].map((group) => `/assets/station/kit-r001/${group}.glb`);

let loading: Promise<StationKit> | undefined;
export function stationKit() {
  return (loading ??= loadStationKit(
    STATION_KIT_URLS,
    undefined,
    (paint) =>
      STATION_FIXED_PAINT_ROW[paint as keyof typeof STATION_FIXED_PAINT_ROW],
  ).catch((error: unknown) => {
    // Ask again at the next station instead of failing for good.
    loading = undefined;
    throw error;
  }));
}
/** Kit pieces for a view: `outside` uses the version for flight distance. */
export const stationPiecesFromKit = async (
  outside = false,
  factionId?: string,
): Promise<Partial<StationPieceSet>> => {
  const kit = await stationKit();
  return {
    ...stationKitPieces(kit, {
      hullLod: outside ? 1 : 0,
      faction: stationKitFaction(factionId),
    }),
    link: stationKitLinks(kit),
  };
};
/** For the inside; plain boxes are drawn when the files cannot be had. */
export const stationKitOrNone = () =>
  stationKit().catch((error: unknown) => {
    console.warn("station kit unavailable", error);
    return undefined;
  });
