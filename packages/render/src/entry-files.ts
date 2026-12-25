/** Files the first picture needs, asked for together instead of one after another. */
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import {
  CREW_FIRST_ANIMS_URL,
  CREW_STUDY,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import { SHIP_KIT_REVISION } from "@sidereal/content/ship-kit";
import { AUTHORED_TEMPLATE_KIT_BASE } from "@sidereal/content/authored-template-kit";
import { fetchAhead } from "./asset-downloads";
import { ROOM_LIGHT_URL } from "./environment/room-light";
import { SKY_URLS } from "./environment";
import { TEMPLATE_DOCUMENT_URLS } from "./prefab-ship/authored-template-assets";
import { SKIN_URLS } from "./structure/skin";
import { fleetSurface } from "./prefab-ship/fleet-components";
import type { StationPlanRef } from "@sidereal/sim/station-structure";
import {
  STATION_FURNISH_URLS,
  stationFurnishFilesAt,
} from "./station-furnish/game-furnish";
import { STATION_INSIDE_URLS } from "./station-kit/game-kit";

/** Light, sky, the body and its first moves: every place needs them. All other moves
 * follow the first picture (`loadAllStudyAnimations`). */
export const WORLD_URLS: readonly string[] = [
  ROOM_LIGHT_URL,
  crewStudyUrl(CREW_STUDY.body.file),
  CREW_FIRST_ANIMS_URL,
  crewGaitUrl(CREW_GAITS.file),
  ...Object.values(SKY_URLS),
];
/** Known before the server says where the player stands, so asked for at sign-in. */
export const fetchWorldFiles = () => fetchAhead(WORLD_URLS, "auto");

/** Straight walls, floors and roofs: nearly every ship has them, whatever its plan. */
const HULL_PIECES = [
  ...["a", "b", "c"].flatMap((row) => [
    `hull.straight.${row}`,
    `wall.straight.${row}`,
  ]),
  ...["square", "slope1", "slope2"].flatMap((shape) => [
    `floor.${shape}.plate`,
    `roof.${shape}.plate`,
    `roof.${shape}.light`,
  ]),
  "post.normal",
  "canopy.straight",
];
/** What every ship reads one after another. Its own machines are asked for together already. */
export const SHIP_URLS: readonly string[] = [
  ...TEMPLATE_DOCUMENT_URLS,
  ...["manifest.json", "mount-tiles.glb", "int.door.airlock.cut.glb"].map(
    (file) => `/assets/ship-kit/${SHIP_KIT_REVISION}/${file}`,
  ),
  "/assets/ship-logic/r001/logic.button.wall.glb",
  ...HULL_PIECES.map((id) => `${AUTHORED_TEMPLATE_KIT_BASE}${id}.glb`),
  // 2 MB, so last.
  ...SKIN_URLS,
];
/** As soon as the player is known to be aboard a ship, or to start on one. */
export function fetchShipFiles() {
  fetchAhead(SHIP_URLS, "auto");
  // Whoever needs it asks again and hears of a failure.
  fleetSurface().catch(() => {});
}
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
