/** What a crane has to do and when (#1823): the rules between its orders and the way that `crane.ts` draws. Server
 * and client work out the same moment of a trip from the same row. */
import { STORE } from "@sidereal/content/conveyor";
import type { Crane, CraneOrder } from "@sidereal/content/gantry";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  craneAtRest,
  cranePose,
  craneReaches,
  craneTimes,
  type CranePhase,
  type CranePose,
  type CraneTimes,
  type CraneTrip,
} from "./crane";
import { lineDesign } from "./factory-line-designs";

/** Loads stand on top of the crates that the crane serves. */
export const CRANE_STORE_Z = STORE.heightM;

/** `fetch`: on the way to a crate. `carry`: goods hang from it. `back`: the hook goes up. */
export type CraneStage = "" | "fetch" | "carry" | "back";
/** A trip as it is saved. It changes only when goods change hands or somebody is in the way. */
export interface CraneRun {
  stage: CraneStage;
  restX: number;
  restY: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  startMicros: bigint;
  /** Since when it stands still in the middle of a trip, or 0. */
  pausedMicros: bigint;
}
export const craneTrip = (run: CraneRun): CraneTrip => ({
  rest: [run.restX, run.restY],
  from: { at: [run.fromX, run.fromY], z: CRANE_STORE_Z },
  to: { at: [run.toX, run.toY], z: CRANE_STORE_Z },
});
/** Seconds of the trip that are over. */
export const craneSeconds = (run: CraneRun, nowMicros: bigint) =>
  Math.max(0, Number((run.pausedMicros || nowMicros) - run.startMicros) / 1e6);
/** When the next thing happens in a trip that goes on: goods taken, goods put down, hook up. */
export function craneNext(crane: Crane, run: CraneRun): bigint {
  const { held, free, end } = craneTimes(crane, craneTrip(run)),
    at = run.stage === "fetch" ? held : run.stage === "carry" ? free : end;
  return run.startMicros + BigInt(Math.round(at * 1e6));
}
/** The server says when goods changed hands; until then the hook waits for it. */
function tripSeconds(
  run: CraneRun,
  { held, free }: CraneTimes,
  nowMicros: bigint,
) {
  const seconds = craneSeconds(run, nowMicros);
  return run.stage === "fetch"
    ? Math.min(seconds, held)
    : run.stage === "carry"
      ? Math.min(seconds, free)
      : seconds;
}
export type CranePart = "rest" | "travel" | "down" | "grip" | "up" | "release";
/** What it is doing in its trip, also while it stands still in the middle of it. */
export function cranePart(
  crane: Crane,
  run: CraneRun,
  nowMicros: bigint,
): CranePart {
  if (!run.stage) return "rest";
  const times = craneTimes(crane, craneTrip(run)),
    { over, down, held, up, there, lowered, free, end } = times,
    t = tripSeconds(run, times, nowMicros);
  if (run.stage === "fetch" && t >= down) return "grip";
  if (run.stage === "carry" && t >= lowered) return "release";
  if (t >= end) return "rest";
  if (t < over || (t >= up && t < there)) return "travel";
  if (t < down || (t >= there && t < lowered)) return "down";
  return t < held ? "grip" : t >= lowered && t < free ? "release" : "up";
}
/** Where the hook is now and what it holds. */
export function craneNow(
  crane: Crane,
  run: CraneRun,
  nowMicros: bigint,
): CranePose {
  if (!run.stage) return craneAtRest(crane, [run.restX, run.restY]);
  const trip = craneTrip(run),
    pose = cranePose(
      crane,
      trip,
      tripSeconds(run, craneTimes(crane, trip), nowMicros),
    );
  return {
    ...pose,
    holds: run.stage === "carry",
    moving: pose.moving && !run.pausedMicros,
  };
}
/** How its lamps burn. `note`: why it stands still. */
export const cranePhase = (
  on: boolean,
  powered: boolean,
  run: Pick<CraneRun, "stage">,
  note: string,
): CranePhase =>
  !powered
    ? "off"
    : note === "people" || note === "full"
      ? "error"
      : run.stage
        ? "processing"
        : on
          ? "idle"
          : "on";

/** So close to the hook nobody may stand while it is low or carries something. */
export const CRANE_CLEAR_M = 1.15;
/** Is somebody below the load, or where it is about to be? */
export function craneBlocked(
  crane: Crane,
  run: CraneRun,
  nowMicros: bigint,
  people: Iterable<StationPoint>,
): boolean {
  const poses = [0n, 400_000n, 800_000n]
    .map((later) =>
      craneNow(
        crane,
        { ...run, pausedMicros: 0n },
        atOf(run, nowMicros) + later,
      ),
    )
    .filter(({ holds, hookM }) => holds || hookM < 2.6);
  if (!poses.length) return false;
  for (const [x, y] of people)
    if (
      poses.some(({ at }) => Math.hypot(at[0] - x, at[1] - y) < CRANE_CLEAR_M)
    )
      return true;
  return false;
}
const atOf = (run: CraneRun, nowMicros: bigint) =>
  run.pausedMicros || nowMicros;

/** The line and store of an end of an order: `<line design>/<store>`. */
export function craneStore(
  crane: Pick<Crane, "room">,
  id: string,
): { designId: string; storeId: string; at: StationPoint } | undefined {
  const cut = id.lastIndexOf("/"),
    designId = id.slice(0, cut),
    storeId = id.slice(cut + 1),
    design = lineDesign(designId),
    store = design?.layout.stores.find((s) => s.id === storeId);
  if (!design || !store || !("room" in design.place)) return undefined;
  if (design.place.room !== crane.room) return undefined;
  return {
    designId,
    storeId,
    at: [design.origin[0] + store.x, design.origin[1] + store.y],
  };
}
/** Why a crane cannot do this, or undefined. */
export function craneOrderFault(
  crane: Crane,
  { from, to }: CraneOrder,
): string | undefined {
  if (from === to) return "Choose two different crates";
  for (const id of [from, to]) {
    const store = craneStore(crane, id);
    if (!store) return "No such crate below the crane";
    if (!craneReaches(crane, store.at))
      return "The crane does not reach that far";
  }
  return undefined;
}
export const CRANE_ORDERS_MAX = 8;
export const craneOf = (plan: StationPlan, id: string) =>
  plan.cranes?.find((crane) => crane.id === id);
