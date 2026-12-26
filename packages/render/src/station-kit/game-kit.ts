/** The station kit as the game loads it: once, when a station comes near. */
import { lateFiles } from "../late-files";
import type { StationPieceSet } from "../station/pieces";
import { createStationKit, loadStationKit, type StationKit } from "./kit-file";
import { stationKitPieces } from "./kit-pieces";
import { stationKitLinks } from "../station-ways-kit";
import { STATION_FIXED_PAINT_ROW, stationKitFaction } from "./paints";

const urls = (...groups: string[]) =>
  groups.map((group) => `/assets/station/kit-r001/${group}.glb`);
/** Rooms, doors, lifts and berths: enough for somebody who walks inside. */
export const STATION_INSIDE_URLS = urls("structure", "ways", "docks");
/** Fronts and roofs. For a player inside they come after the first picture. */
const STATION_OUTSIDE_URLS = urls("hull", "facade", "roof", "services");
export const STATION_KIT_URLS = [
  ...STATION_INSIDE_URLS,
  ...STATION_OUTSIDE_URLS,
];

const paintRow = (paint: string) =>
  STATION_FIXED_PAINT_ROW[paint as keyof typeof STATION_FIXED_PAINT_ROW];
/** Loads once; after a failure it asks again at the next station. */
function once<T>(load: () => Promise<T>) {
  let loading: Promise<T> | undefined;
  return () =>
    (loading ??= load().catch((error: unknown) => {
      loading = undefined;
      throw error;
    }));
}
const insideKit = once(() =>
  loadStationKit(STATION_INSIDE_URLS, undefined, paintRow),
);
/** Every piece, for the outside. */
export const stationKit = once(async () => {
  const kits = await Promise.all([
    insideKit(),
    loadStationKit(STATION_OUTSIDE_URLS),
  ]);
  return createStationKit(
    kits.flatMap((kit) => kit.ids().map((id) => kit.piece(id)!)),
    paintRow,
  );
});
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
/** For rooms and berths; plain boxes are drawn when the files cannot be had, until
 * they come after all and `redraw` is called. */
export const stationKitOrNone = (
  redraw?: () => void,
): Promise<StationKit | undefined> =>
  insideKit().catch((error: unknown) => {
    console.warn("station kit unavailable", error);
    if (redraw)
      for (const url of STATION_INSIDE_URLS) lateFiles.ask(url, redraw);
    return undefined;
  });
