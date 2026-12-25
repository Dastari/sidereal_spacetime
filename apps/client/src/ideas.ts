/**
 * One line for a new player in space who has no quest: what they could do next. It names only what is
 * really there now: a job whose time has come, an asteroid field on the chart, a station they know.
 */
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
  readonly fields: readonly Pick<ChartedField, "name" | "at">[];
  /** The ship can cut rock. */
  readonly laser: boolean;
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

export function ideaInSpace(at: Surroundings): string | undefined {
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
          ? [{ again: !!row, shop: shop.name, station: one.name }]
          : [];
      }),
    ),
    job = jobs.find(({ again }) => !again) ?? (field ? undefined : jobs[0]);
  // What they have never done goes first, then the rocks, then the same work again.
  if (job)
    return `You could fly a patrol. Ask at the ${job.shop} on ${job.station}.`;
  if (field)
    return `You could cut ore in the ${field.one.name}, ${far(field.metres)} away.`;
  const [home] = stations;
  return (
    home &&
    `You could dock at ${home.one.name}, ${far(home.metres)} away, and ask for work.`
  );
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
