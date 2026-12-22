import type { Infer } from "spacetimedb";
import type { Motion } from "@sidereal/sim";
import { wrapFlightHeading } from "@sidereal/sim/flight-angle";
import type { worldDrift } from "./world-drift-tables";

/** A coasting body moves in a straight line and turns evenly. Its motion row is a start
 * value, and the number of physics steps since then gives the present one. Physics still
 * sees every body's exact present motion on every step; only the write waits. Steps are
 * counted, not seconds, because a missed step or a stopped server moves nothing. */
export const DRIFT = {
  secondsPerStep: 0.05,
  /** Longest wait of a row no one can see: one second with players online. */
  onlineSteps: 20,
  /** With nobody online: one minute. The first step after a login writes them all. */
  asleepSteps: 1200,
  /** Nearer than this to a player, platform or loose crew member, rows are written at once.
   * Beyond the sight radius (400 m) and every ship weapon, with room to close in. */
  watchMeters: 10_000,
  /** A row this close to the truth stands for any observer: a parked ship that creeps. */
  stillMeters: 0.001,
  stillRadians: 1e-5,
  stillMetersPerSecond: 1e-5,
} as const;

type DriftRow = Infer<typeof worldDrift.rowType>;
export interface DriftDatabase {
  worldDrift: {
    iter(): Iterable<DriftRow>;
    insert(row: DriftRow): unknown;
    id: {
      update(row: DriftRow): unknown;
      delete(id: string): unknown;
    };
  };
}
export interface Watch {
  /** Bodies that must stay current whatever their distance. */
  ids: ReadonlySet<string>;
  points: readonly { x: number; y: number }[];
  /** Something reads every body this step, such as a missile in flight. */
  everything: boolean;
}

/** Motion of the centre of mass after `steps` steps without any force. */
export function coast<M extends Motion>(motion: M, steps: number): M {
  const seconds = steps * DRIFT.secondsPerStep;
  return {
    ...motion,
    x: motion.x + motion.vx * seconds,
    y: motion.y + motion.vy * seconds,
    heading: wrapFlightHeading(motion.heading + motion.omega * seconds),
  };
}

/** True when one step changed nothing but the pose, by exactly its own velocity. */
export function coasted(before: Motion, after: Motion): boolean {
  if (
    after.vx !== before.vx ||
    after.vy !== before.vy ||
    after.omega !== before.omega
  )
    return false;
  const free = coast(before, 1);
  return (
    Math.abs(after.x - free.x) < 1e-6 &&
    Math.abs(after.y - free.y) < 1e-6 &&
    Math.abs(wrapFlightHeading(after.heading - free.heading)) < 1e-9
  );
}

/** One physics step's view of the waiting rows. `step` is the number of steps already run. */
export function openDrift(
  db: DriftDatabase,
  step: number,
  maxSteps: number,
  watch: () => Watch,
) {
  const rows = new Map<string, DriftRow>();
  for (const row of db.worldDrift.iter()) rows.set(row.id, row);
  let watching: Watch | undefined;
  const watched = (id: string, at: { x: number; y: number }) => {
    watching ??= watch();
    return (
      watching.everything ||
      watching.ids.has(id) ||
      watching.points.some(
        (p) => Math.hypot(p.x - at.x, p.y - at.y) < DRIFT.watchMeters,
      )
    );
  };
  return {
    /** Steps missing from this stored row. */
    behind(id: string, serverTick: bigint) {
      const row = rows.get(id);
      return row && row.serverTick === serverTick && row.step <= step
        ? step - row.step
        : 0;
    },
    /** May the stored row wait? `now` is the motion after this step, `behind` counts it. */
    mayWait(id: string, stored: Motion, now: Motion, behind: number) {
      const still =
        Math.hypot(now.x - stored.x, now.y - stored.y) < DRIFT.stillMeters &&
        Math.abs(wrapFlightHeading(now.heading - stored.heading)) <
          DRIFT.stillRadians &&
        Math.hypot(now.vx - stored.vx, now.vy - stored.vy) <
          DRIFT.stillMetersPerSecond;
      return still || (behind < maxSteps && !watched(id, now));
    },
    wait(id: string, serverTick: bigint, behind: number) {
      const row = { id, step: step + 1 - behind, serverTick },
        old = rows.get(id);
      if (old?.step === row.step && old.serverTick === serverTick) return;
      if (old) db.worldDrift.id.update(row);
      else db.worldDrift.insert(row);
      rows.set(id, row);
    },
    /** The motion row is current again, or the body is gone. */
    settle(id: string) {
      if (rows.delete(id)) db.worldDrift.id.delete(id);
    },
    ids: () => [...rows.keys()],
  };
}
