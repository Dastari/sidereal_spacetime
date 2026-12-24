/** Files the first picture needs, asked for together instead of one after another. */
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { fetchAhead } from "./asset-downloads";
import { SKY_URLS } from "./environment";
import type { StationPlanRef } from "@sidereal/sim/station-structure";
import {
  STATION_FURNISH_URLS,
  stationFurnishFilesAt,
} from "./station-furnish/game-furnish";
import { STATION_INSIDE_URLS } from "./station-kit/game-kit";

/** Body moves and sky: every place needs them. */
export const fetchWorldFiles = () =>
  fetchAhead(
    [
      crewStudyUrl(CREW_STUDY.animation.file),
      crewGaitUrl(CREW_GAITS.file),
      ...Object.values(SKY_URLS),
    ],
    "auto",
  );
export interface StationPlace {
  station: StationPlanRef;
  deck: number;
  x: number;
  y: number;
}
/** Walls and the furniture in view, as soon as the player is known to be on a station.
 * The rest comes with the outside, after the first picture. For a ship on its way in
 * there is time, so without a place all furniture comes. */
export const fetchStationFiles = (place?: StationPlace) =>
  fetchAhead(
    [
      ...STATION_INSIDE_URLS,
      ...(place
        ? stationFurnishFilesAt(place.station, place.deck, [place.x, place.y])
        : STATION_FURNISH_URLS),
    ],
    "auto",
  );
