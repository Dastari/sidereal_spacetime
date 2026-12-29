/**
 * One line for a new player in space who has no quest: what they could do next. It names only what is
 * really there now: a job whose time has come, an asteroid field on the chart, a station they know.
 */
import { nameText } from "@sidereal/canvas-ui/kit";
import { npcId, npcProfile } from "@sidereal/content/npcs";
import type { ChartedField } from "@sidereal/sim/asteroid-fields";
import { STATION_JOBS } from "@sidereal/content/station-jobs";
import { stationShop } from "@sidereal/content/station-shops";

/** Farther away it is no idea for now. */
const NEAR_M = 20_000;

export interface Surroundings {
  readonly ship: { readonly x: number; readonly y: number };
  readonly stations: readonly {
    readonly planId: string;
    readonly name: string;
    readonly x: number;
    readonly y: number;
  }[];
  readonly fields: readonly Pick<ChartedField, "id" | "name" | "at">[];
  readonly zoneIds: readonly string[];
  /** The ship can cut rock. */
  readonly laser: boolean;
  /** Only aboard an own ship with a helm. */
  readonly flight?: () => { seated: boolean; key: string; mouse?: boolean };
  readonly jobs: readonly {
    readonly jobId: string;
    readonly readyMicros: bigint;
  }[];
  readonly nowMicros: number;
}
const far = (metres: number) =>
  metres < 950
    ? `${Math.max(1, Math.round(metres / 100)) * 100} m`
    : `${(metres / 1000).toFixed(1)} km`;

export interface Idea {
  readonly text: string;
  /** A person, a station or the nearest asteroid field, for the marker and the autopilot. Written as in a quest. */
  readonly leadsTo?: string;
}
export function ideaInSpace(at: Surroundings): Idea | undefined {
  const near = <T>(things: readonly T[], place: (one: T) => [number, number]) =>
      things
        .map((one) => {
          const [x, y] = place(one);
          return { one, metres: Math.hypot(x - at.ship.x, y - at.ship.y) };
        })
        .filter(({ metres }) => metres < NEAR_M)
        .sort((a, b) => a.metres - b.metres),
    stations = near(at.stations, ({ x, y }) => [x, y]),
    field = at.laser && near(at.fields, (f) => [...f.at])[0];
  const jobs = stations.flatMap(({ one }) =>
      STATION_JOBS.flatMap((job) => {
        const shop = stationShop(job.shopId, one.planId),
          row = at.jobs.find(({ jobId }) => jobId === job.id);
        return shop && (!row || Number(row.readyMicros) <= at.nowMicros)
          ? [
              {
                again: !!row,
                person: npcId(shop.planId, shop.id),
                keeper:
                  npcProfile(npcId(shop.planId, shop.id))?.name ?? shop.name,
                station: one.name,
              },
            ]
          : [];
      }),
    ),
    job = jobs.find(({ again }) => !again) ?? (field ? undefined : jobs[0]);
  // What they have never done goes first, then the rocks, then the same work again.
  if (job)
    return {
      text: `For a patrol, ask ${nameText(job.keeper)} on ${nameText(job.station)}.`,
      leadsTo: `person:${job.person}`,
    };
  // The chart's centre can be hundreds of metres away while the ship is already among the rocks.
  if (at.laser && at.fields.some(({ id }) => at.zoneIds.includes(id)))
    return flightHint(at.flight, true);
  if (field)
    return {
      text: `You could cut ore in the ${nameText(field.one.name)}, ${far(field.metres)} away.`,
      leadsTo: "field",
    };
  const [home] = stations;
  if (home)
    return {
      text: `You could dock at ${nameText(home.one.name)}, ${far(home.metres)} away, and ask for work.`,
      ...(home.one.planId && { leadsTo: `station:${home.one.planId}` }),
    };
  return flightHint(at.flight, false);
}

// The tracker can keep the same idea across a seat change. Read the control
// state and binding together when its text is requested, including on foot.
function flightHint(
  flight: Surroundings["flight"],
  mining: boolean,
): Idea | undefined {
  if (!flight) return undefined;
  return {
    get text() {
      const { seated, key, mouse } = flight();
      if (mouse && !seated)
        return `Point at the helm and press ${key}${mining ? " to mine" : ""}.`;
      if (mining)
        return seated
          ? "Point at a rock to see what you can mine."
          : `Take the helm (${key}) to mine.`;
      return seated
        ? `Choose a route on the map (${key}).`
        : `Take the bridge helm (${key}).`;
    },
  };
}

const KEY = "sidereal.ideas";
/** On until the player says otherwise; kept in this browser. */
export function readIdeas(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}
export function writeIdeas(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // Storage is blocked: the choice still holds until the page closes.
  }
}
