/** Camera pictures on the screens of a station (#1761), from three server views. */
import type { ScreenFeedRow } from "@sidereal/content/world-screens";
import { crewmatesFromViews, type CrewPresentationRow } from "./crewmates";

interface Views {
  ownScreenFeeds: {
    iter(): Iterable<{
      screenId: string;
      slot: number;
      cameraId: string;
      state: string;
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

export function stationScreensView(db: Views) {
  const feeds = [...db.ownScreenFeeds.iter()].map((row) => ({
    ...row,
    // A word this client does not know yet is no picture.
    state: (STATES.has(row.state)
      ? row.state
      : "no-signal") as ScreenFeedRow["state"],
  }));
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
