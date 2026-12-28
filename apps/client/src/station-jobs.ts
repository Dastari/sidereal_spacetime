import type { ShopJob } from "@sidereal/canvas-ui/shop-jobs";
import {
  jobsAt,
  routeJobs,
  jobWages,
  stationJob,
  type StationJob,
} from "@sidereal/content/station-jobs";
import type { DbConnection } from "@sidereal/net";

import { routeOffer } from "@sidereal/sim/route-danger";
import { purseNow } from "@sidereal/sim/station-economy";
import { ROUTE_SAFETY, SHOP_TERMS } from "@sidereal/content/shop-economy";

type Rows = Pick<DbConnection, "db">;
/** What makes a point count, in the words of the counter. */
export const jobRule = ({ patrol }: StationJob) =>
  `A point counts within ${patrol.reachM} m, slower than ${patrol.maxSpeedMs} m/s.`;

/** The jobs of a counter with how far the player is. */
export function jobsOf({ db }: Rows, shopId: string, now: number): ShopJob[] {
  const routes = routeJobs.filter((job) => job.shopId === shopId);
  const micros = BigInt(Math.floor(now * 1000));
  const purse = routes.length
    ? [...db.visibleStationPurse.iter()][0]
    : undefined;
  const credits = purse ? purseNow(purse, micros, SHOP_TERMS).credits : 0n;
  const ships = routes.length ? [...db.visibleStationDeliveries.iter()] : [];
  return [...routes, ...jobsAt(shopId)].flatMap((job): ShopJob[] => {
    const row = [...db.ownJobs.iter()].find((r) => r.jobId === job.id);
    const waitMs = row ? Number(row.readyMicros / 1000n) - now : 0;
    const state =
      row?.state === "active" || row?.state === "done"
        ? row.state
        : waitMs > 0
          ? "waiting"
          : "free";
    const escort = job.kind === "escort";
    const ship = ships.find((s) => s.route === job.delivery);
    const accepted = state === "active" || state === "done";
    const offer = ship && routeOffer(ship, escort, micros, credits);
    if (job.delivery && !accepted && !offer) return [];
    const minutes = ship
      ? Math.ceil(Number(ship.arrivesMicros - micros) / 60e6)
      : 0;
    const text =
      state === "done" && job.delivery
        ? "Return to this counter for payment."
        : escort
          ? `Meet the ship at the marker in ${Math.max(0, minutes - 2)} min. Cover the last ${ROUTE_SAFETY.guardM} m.`
          : !job.delivery && !accepted && routes.length && ROUTE_SAFETY.enabled
            ? job.text +
              " After a raid, look here for route patrols and escorts."
            : job.text;
    return [
      {
        id: job.id,
        faction: job.faction,
        name: job.name,
        text,
        kind: job.kind,
        step: job.step,
        rule: job.delivery
          ? accepted
            ? row!.reason
            : offer!.reason
          : jobRule(job),
        ...(job.delivery
          ? {
              credits: accepted ? Number(row!.reserved) : offer!.credits,
              chits: 0,
            }
          : jobWages(job)),
        state,
        points: row?.points || (escort ? 2 : job.patrol.points),
        pointsDone:
          state === "active" || state === "done" ? row!.pointsDone : 0,
        waitMin: Math.max(1, Math.ceil(waitMs / 60_000)),
      },
    ];
  });
}

/** Where the player's job leads in this system, and what to do there. */
export function jobObjective({ db }: Rows, systemId: string | undefined) {
  for (const row of db.ownJobs.iter()) {
    const job = stationJob(row.jobId);
    if (!job || row.systemId !== systemId) continue;
    if (row.state === "done")
      return {
        x: row.x,
        y: row.y,
        lines: [
          job.kind === "escort" ? "Escort done" : "Patrol done",
          "Dock and get paid",
        ],
      };
    if (row.state === "active" && job.kind === "escort")
      return {
        x: row.x,
        y: row.y,
        name: "Escort",
        lines: [
          job.name,
          row.pointsDone
            ? `Stay within ${ROUTE_SAFETY.guardM} m of the station`
            : "Wait at the marker for the ship",
        ],
      };
    if (row.state === "active")
      return {
        x: row.x,
        y: row.y,
        /** For the autopilot, which has little room beside the time that is left. */
        name: "Patrol point",
        lines: [
          `Patrol point ${row.pointsDone + 1} of ${row.points}`,
          `Slow below ${job.patrol.maxSpeedMs} m/s`,
        ],
      };
  }
  return undefined;
}
