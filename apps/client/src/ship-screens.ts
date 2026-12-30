/** The screens inside a ship (#1761), from the view `own_ship_screens`. No row: the server tells this player
 * nothing of them. */
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type { ScreenFeedRow } from "@sidereal/content/world-screens";
import { isShipPageScreen } from "@sidereal/sim/page-screens";
import {
  shipCameras,
  shipScreens,
  type ShipCamera,
} from "@sidereal/sim/ship-cameras";
import type { PanelCameras } from "./station-screens";

export interface ShipScreensRow {
  shipId: string;
  out: string;
  insideScreens: readonly string[];
  panels: readonly {
    screenId: string;
    wired: readonly string[];
    chosen: string;
  }[];
}
type Pictures = Record<"inside" | "outside", ScreenFeedRow["state"]>;
const pictureOf = (
  camera: ShipCamera,
  row: ShipScreensRow,
  states: Pictures,
  screenId: string,
) => {
  const state = camera.room
    ? states.inside === "no-access" &&
      states.outside === "live" &&
      row.insideScreens.includes(screenId)
      ? "live"
      : states.inside
    : states.outside;
  return state === "live" &&
    camera.mountId &&
    row.out.split(",").includes(camera.mountId)
    ? "no-signal"
    : state;
};

/** Whose picture is where: `<screen>:<slot>` to a camera. */
export const shipScreenPicks = (
  row: ShipScreensRow | undefined,
): ReadonlyMap<string, string> =>
  new Map(
    row?.panels.flatMap(({ screenId, wired, chosen }) => {
      const camera = chosen || wired[0];
      return camera ? [[`${screenId}:0`, camera] as const] : [];
    }),
  );
const labelled = ({ id, name, part }: ShipCamera) => ({
  id,
  name: part === "outside" ? `${name}, outside` : name,
});

/** What the page "Cameras" of a ship camera screen (wall or desk) offers. */
export function shipPanelCameras(
  doc: ShipPrefabDocumentV1,
  row: ShipScreensRow | undefined,
  states: Pictures,
  screenId: string,
): PanelCameras | undefined {
  const screen = shipScreens(doc).find(({ id }) => id === screenId);
  if (!screen || isShipPageScreen(screen.id) || !row) return undefined;
  const all = shipCameras(doc),
    wall = screen.page === "cameras",
    wired = wall
      ? (row.panels.find((p) => p.screenId === screenId)?.wired ?? [])
      : all.map(({ id }) => id),
    chosen =
      shipScreenPicks(row).get(`${screenId}:0`) ??
      (wall ? undefined : screen.slots[0]?.camera),
    shown = all.find(({ id }) => id === chosen);
  return {
    // A wired camera in a hidden room gets its label once it is selected.
    cameras: wired.map((id, i) => {
      const camera = all.find((c) => c.id === id);
      return camera ? labelled(camera) : { id, name: `Camera ${i + 1}` };
    }),
    ...(chosen && { chosen }),
    state: shown ? pictureOf(shown, row, states, screenId) : "no-signal",
  };
}
/** Every camera of the ship, for the owner who connects them to a wall screen. */
export function shipWirableCameras(
  doc: ShipPrefabDocumentV1,
  row: ShipScreensRow | undefined,
  screenId: string,
) {
  const screen = shipScreens(doc).find(({ id }) => id === screenId);
  if (!screen?.page || !row) return [];
  const wired = new Set(row.panels.find((p) => p.screenId === screenId)?.wired);
  return shipCameras(doc).map((camera) => ({
    ...labelled(camera),
    wired: wired.has(camera.id),
  }));
}
