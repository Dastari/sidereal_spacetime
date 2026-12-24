import type { SharedPhysicsReport } from "./shared-world-physics";
export type TickWindow = {
  id: number;
  last: bigint;
  elapsed: number;
  count: number;
  peak: number;
  missed: number;
  overloads: number;
  steps: number;
  impacts: number;
  physicsSteps: number;
  completedSteps: number;
};
/** Statistics of nothing yet. A sleeping world keeps this: its steps come in batches, so
 * their timing says nothing about the server. */
export function emptyWindow(
  last: bigint,
  physicsSteps: number,
  completedSteps = 0,
): TickWindow {
  return {
    id: 0,
    last,
    elapsed: 0,
    count: 0,
    peak: 0,
    missed: 0,
    overloads: 0,
    steps: 0,
    impacts: 0,
    physicsSteps,
    completedSteps,
  };
}
/** Sample scheduled callbacks, never infer CPU usage from wall time. */
export function sampleSchedule(
  previous: TickWindow | null | undefined,
  now: bigint,
  report: Pick<
    SharedPhysicsReport,
    "bodyCount" | "impacts" | "status" | "reason" | "advanced"
  >,
) {
  const physicsSteps =
    (previous?.physicsSteps ?? 0) + Number(!!report.advanced);
  const completedSteps = (previous?.completedSteps ?? 0) + 1;
  const empty = emptyWindow(now, physicsSteps, completedSteps);
  if (!previous || now <= previous.last) return { window: empty };
  const ms = Number(now - previous.last) / 1000;
  const window = {
    ...previous,
    last: now,
    elapsed: previous.elapsed + ms,
    count: previous.count + 1,
    peak: Math.max(previous.peak, ms),
    missed:
      previous.missed +
      Math.max(0, Number(now / 50000n - previous.last / 50000n) - 1),
    overloads: previous.overloads + Number(report.status === "exhausted"),
    steps:
      previous.steps +
      Number(
        report.status === "stepped" ||
          (report.status === "idle" && !report.reason),
      ),
    impacts: previous.impacts + report.impacts,
    physicsSteps,
    completedSteps,
  };
  if (window.count < 20) return { window };
  return {
    window: empty,
    sample: {
      id: 0,
      tick: now / 50000n,
      tickHz: (1000 * window.count) / window.elapsed,
      physicsHz: (1000 * window.steps) / window.elapsed,
      meanMs: window.elapsed / window.count,
      peakMs: window.peak,
      missedTicks: window.missed,
      overloadedSteps: window.overloads,
      bodies: report.bodyCount,
      impacts: window.impacts,
    },
  };
}
