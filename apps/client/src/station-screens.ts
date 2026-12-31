/** Camera pictures on the screens of a station (#1761), from three server views. */
import { cameraNames, stationCameras } from "@sidereal/content/station-cameras";
import {
  screenCameras,
  stationScreens,
} from "@sidereal/content/station-screens";
import type { ScreenFeedRow } from "@sidereal/content/world-screens";
import { isScreenIdBroken } from "@sidereal/sim/broken-screens";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import { shipScreenPicks, type ShipScreensRow } from "./ship-screens";
import { crewmatesFromViews, type CrewPresentationRow } from "./crewmates";

interface Views {
  ownScreenFeeds: {
    iter(): Iterable<{
      screenId: string;
      slot: number;
      cameraId: string;
      state: string;
      drones: readonly {
        droneType: string;
        x: number;
        y: number;
        yaw: number;
      }[];
    }>;
  };
  visibleScreenPeople: {
    iter(): Iterable<{
      characterId: string;
      x: number;
      y: number;
      elevationM: number;
      sprinting: boolean;
      crouched: boolean;
    }>;
  };
  visibleScreenLooks: { iter(): Iterable<CrewPresentationRow> };
}
const STATES: ReadonlySet<string> = new Set([
  "live",
  "no-signal",
  "no-access",
] satisfies ScreenFeedRow["state"][]);

export const screenFeedsOf = (db: Pick<Views, "ownScreenFeeds">) =>
  [...db.ownScreenFeeds.iter()].map((row) => ({
    ...row,
    // A word this client does not know yet is no picture.
    state: (STATES.has(row.state)
      ? row.state
      : "no-signal") as ScreenFeedRow["state"],
  }));
export function stationScreensView(
  db: Views,
  broken?: ReadonlySet<string>,
) {
  const feeds = broken?.size
    ? screenFeedsOf(db).filter((f) => !isScreenIdBroken(broken, f.screenId))
    : screenFeedsOf(db);
  if (!feeds.length) return { stationScreens: { feeds }, screenPeople: [] };
  const looks = [...db.visibleScreenLooks.iter()],
    shipId = looks[0]?.shipId ?? "",
    people = [...db.visibleScreenPeople.iter()],
    crouched = new Set(
      people.filter((p) => p.crouched).map((p) => p.characterId),
    );
  return {
    stationScreens: { feeds },
    screenPeople: crewmatesFromViews(
      people.map((p) => ({
        ...{ characterId: p.characterId, name: "", shipId, deckId: "" },
        ...{ localX: p.x, localY: p.y, standingElevationM: p.elevationM },
        ...{ connected: true, sprinting: p.sprinting },
      })),
      looks,
      undefined,
    ).map((mate) => ({ ...mate, crouched: crouched.has(mate.id) })),
  };
}

/** What the page "Cameras" on a panel offers. */
export interface PanelCameras {
  cameras: readonly { id: string; name: string }[];
  chosen?: string;
  state: ScreenFeedRow["state"];
}
/** Undefined: the server tells this player nothing of the panel, so nothing of its
 * cameras is named either. */
export function stationPanelCameras(
  { plan, rooms }: Pick<CompiledStation, "plan" | "rooms">,
  feeds: readonly ScreenFeedRow[],
  screenId: string,
): PanelCameras | undefined {
  const screen = stationScreens(plan.id).find(({ id }) => id === screenId),
    slot = screen?.slots.findIndex(({ main }) => main),
    row = feeds.find((f) => f.screenId === screenId && f.slot === slot);
  if (!screen || !row) return undefined;
  const names = cameraNames(plan.rooms, stationCameras(plan.id, plan.revision));
  return {
    cameras: screenCameras(
      plan.id,
      plan.revision,
      screen,
      (id) => rooms.get(id)?.access === "public",
    ).map(({ id }) => ({ id, name: names.get(id) ?? "" })),
    chosen: row.cameraId,
    state: row.state,
  };
}

/** The screens round the pilot's chair. The owner has the whole ship in view. Crew
 * have a room picture only at a glass the server authorises. */
export function shipScreensView(ship: {
  owned: boolean;
  crew: boolean;
  powered: boolean;
  screens: ShipScreensRow | undefined;
}) {
  const both = (state: ScreenFeedRow["state"]) => ({
    ...{ inside: state, outside: state },
    picks: shipScreenPicks(ship.screens),
    out: new Set(ship.screens?.out.split(",")),
  });
  if (!ship.owned && !ship.crew) return both("no-access");
  if (!ship.powered) return both("no-signal");
  return {
    ...both("live"),
    ...(!ship.owned && {
      inside: "no-access" as const,
      insideScreens: new Set(ship.screens?.insideScreens),
    }),
  };
}
