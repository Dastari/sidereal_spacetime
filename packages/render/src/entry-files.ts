/** Files the first picture needs, asked for together instead of one after another. */
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import {
  CREW_FIRST_ANIMS_URL,
  CREW_STUDY,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import { prefabById } from "@sidereal/content/prefabs";
import { FIRST_SHIP } from "@sidereal/content/ship-starts";
import { SHIP_KIT_REVISION } from "@sidereal/content/ship-kit";
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { fetchAhead } from "./asset-downloads";
import { ROOM_LIGHT_URL } from "./environment/room-light";
import { SKY_URLS } from "./environment";
import { studioEnvironmentHdrUrl } from "./molded-plastic";
import {
  TEMPLATE_DOCUMENT_URLS,
  templateAssets,
} from "./prefab-ship/authored-template-assets";
import { SKIN_URLS } from "./structure/skin";
import { fleetSurface } from "./prefab-ship/fleet-components";
import { shipModelUrls, warmShipModelPins } from "./prefab-ship/ship-models";
import {
  hostedStation,
  type StationPlanRef,
} from "@sidereal/sim/station-structure";
import {
  STATION_FURNISH_URLS,
  stationFurnishAhead,
  stationFurnishAheadAt,
  stationFurnishFilesAt,
  stationFurnishFilesOf,
} from "./station-furnish/game-furnish";
import {
  STATION_INSIDE_URLS,
  STATION_KIT_URLS,
  stationKitOrNone,
} from "./station-kit/game-kit";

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
export function fetchWorldFiles() {
  if (typeof navigator !== "undefined" && "gpu" in navigator) {
    void import("./webgpu-backend")
      .then((m) => m.prepareWebGPUCompilers())
      .catch(() => {});
  }
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(() => void studioEnvironmentHdrUrl(), {
      timeout: 2000,
    });
  }
  return fetchAhead(WORLD_URLS, "auto");
}

/** What every ship reads one after another. */
export const SHIP_URLS: readonly string[] = [
  ...TEMPLATE_DOCUMENT_URLS,
  ...["manifest.json", "mount-tiles.glb"].map(
    (file) => `/assets/ship-kit/${SHIP_KIT_REVISION}/${file}`,
  ),
  "/assets/ship-logic/r001/logic.button.wall.glb",
  // 2 MB, so last.
  ...SKIN_URLS,
];
/** As soon as the player is known to be aboard a ship, or to start on one: a new player
 * always starts on the same. When the active character's ship plan is already known,
 * prefetch and verify its pinned component models off-thread as well. */
export function fetchShipFiles(
  newcomer = false,
  plan?: Pick<ShipPrefabDocumentV1, "mounts" | "fixtures">,
) {
  // The program first: these parts are small, and nothing is drawn without them.
  for (const part of [
    import("./prefab-ship/ship-view"),
    import("./prefab-ship/remote-exteriors"),
    import("./prefab-ship/doors"),
    import("./prefab-ship/logic-panels"),
    import("./structure/ship"),
    import("./structure/draw"),
    import("./structure/doors"),
  ])
    part.catch(() => {});
  const target = plan ?? (newcomer ? prefabById(FIRST_SHIP) : undefined);

  // Whoever needs it asks again and hears of a failure.
  fleetSurface().catch(() => {});
  templateAssets().catch(() => {});
  if (target) warmShipModelPins(target);
  return fetchAhead(
    target ? [...shipModelUrls(target), ...SHIP_URLS] : SHIP_URLS,
    "auto",
  );
}
/** Off-thread worker prebuild of the active ship's layered structure and pure
 * dressing cache while idle on the character screen. Skips if the caller is no
 * longer idle (e.g. departure beam started while imports were still settling). */
export function prewarmShipStructure(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  shouldRun?: () => boolean,
): void {
  void Promise.all([
    import("./structure/ship"),
    import("@sidereal/sim/ship-dresser"),
  ])
    .then(([{ warmShipStructure }, { dressShip }]) => {
      if (shouldRun && !shouldRun()) return;
      dressShip(doc, { catalog });
      if (shouldRun && !shouldRun()) return;
      warmShipStructure(doc, catalog);
    })
    .catch(() => {});
}
export interface StationPlace {
  station: StationPlanRef;
  deck: number;
  x: number;
  y: number;
}
/** As soon as a jump to another star system is ordered: a station there can then be put together on the way,
 * and does not wait for its furniture after the arrival. The server tells which stations it has only later. */
export const fetchJumpFiles = stationFurnishAhead;
/** Pre-parse the station inside kit and visible-room furniture GLBs while idle
 * on the character screen so entering a station after the departure beam hits
 * warm in-memory kits immediately. */
export function prewarmStationInside(
  place?: StationPlace,
  shouldRun?: () => boolean,
): void {
  if (shouldRun && !shouldRun()) return;
  void stationKitOrNone();
  if (place)
    stationFurnishAheadAt(place.station, place.deck, [place.x, place.y]);
}
/** Walls and the furniture in view, as soon as the player is known to be on a station.
 * The rest comes with the outside, after the first picture. For somebody on their way in
 * there is time, so they get all furniture of that station. */
export function fetchStationFiles(
  place?: StationPlace,
  ahead?: StationPlanRef,
) {
  const next = ahead && hostedStation(ahead);
  return fetchAhead(
    [
      ...(place ? STATION_INSIDE_URLS : STATION_KIT_URLS),
      ...(place
        ? stationFurnishFilesAt(place.station, place.deck, [place.x, place.y])
        : next
          ? stationFurnishFilesOf(next)
          : STATION_FURNISH_URLS),
    ],
    "auto",
  );
}
