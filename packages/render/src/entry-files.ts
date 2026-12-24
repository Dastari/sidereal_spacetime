/** Files the first picture needs, asked for together instead of one after another. */
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { fetchAhead } from "./asset-downloads";
import { SKY_URLS } from "./environment";
import { STATION_FURNISH_URLS } from "./station-furnish/game-furnish";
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
/** Walls and furniture, as soon as the player is known to be on a station. Its fronts
 * and roofs come with the outside, after the first picture. */
export const fetchStationFiles = () =>
  fetchAhead([...STATION_INSIDE_URLS, ...STATION_FURNISH_URLS], "auto");
