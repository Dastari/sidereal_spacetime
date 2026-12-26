import type { ShopJob } from "@sidereal/canvas-ui/shop-jobs";
import {
  jobsAt,
  jobWages,
  stationJob,
  type StationJob,
} from "@sidereal/content/station-jobs";
import type { DbConnection } from "@sidereal/net";

type Rows = Pick<DbConnection, "db">;
/** What makes a point count, in the words of the counter. */
export const jobRule = ({ patrol }: StationJob) =>
  `A point counts within ${patrol.reachM} m, slower than ${patrol.maxSpeedMs} m/s.`;

/** The jobs of a counter with how far the player is. */
export function jobsOf({ db }: Rows, shopId: string, now: number): ShopJob[] {
  return jobsAt(shopId).map((job) => {
    const row = [...db.ownJobs.iter()].find((r) => r.jobId === job.id);
    const waitMs = row ? Number(row.readyMicros / 1000n) - now : 0;
    const state =
      row?.state === "active" || row?.state === "done"
        ? row.state
        : waitMs > 0
          ? "waiting"
          : "free";
    return {
      id: job.id,
      faction: job.faction,
      name: job.name,
      ...{ text: job.text, kind: job.kind, step: job.step },
      rule: jobRule(job),
      ...jobWages(job),
      state,
      points: row?.points || job.patrol.points,
      pointsDone: state === "active" || state === "done" ? row!.pointsDone : 0,
      waitMin: Math.max(1, Math.ceil(waitMs / 60_000)),
    };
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
        lines: ["Patrol done", "Dock and get paid"],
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
