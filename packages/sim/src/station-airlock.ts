/**
 * Going out of a station in a space suit and coming back in (issue #490). The plan's berths of kind
 * `eva` are outside airlocks for people: no ship is held there. Client and server ask the same rules.
 */
import type {
  StationBerth,
  StationPlan,
  StationPoint,
} from "@sidereal/content/station-plan";
import {
  berthFrame,
  worldToStation,
  type BerthFrame,
  type StationPose,
} from "./station-docking";
import { stationDockDeck } from "./station-structure";

export const STATION_AIRLOCK = {
  /** To each side of the middle of the hatch, half its width and a step more (m). */
  sideM: 2.5,
  /** From the wall, for somebody inside and for somebody floating (m). */
  insideM: 3,
  outsideM: 5,
  /** Somebody floating faster than this must slow down first (m/s). */
  maxSpeedMs: 3,
  /** Where people stand and float after the crossing, from the wall (m). */
  standM: 1.4,
  floatM: 1.6,
  /** They leave the hatch slowly and stop by themselves (m/s). */
  driftMs: 0.8,
} as const;

export const stationAirlocks = (plan: StationPlan) =>
  plan.berths.filter(({ kind }) => kind === "eva");

/** Metres along the wall and out from it. */
const offsets = (f: BerthFrame, [x, y]: StationPoint) => {
  const dx = x - f.at[0],
    dy = y - f.at[1];
  return {
    side: dx * f.along[0] + dy * f.along[1],
    out: dx * f.out[0] + dy * f.out[1],
  };
};
const from = (f: BerthFrame, out: number): StationPoint => [
  f.at[0] + f.out[0] * out,
  f.at[1] + f.out[1] * out,
];

/** The airlock somebody on the station stands at. Position in the station frame. */
export function airlockFromInside(
  plan: StationPlan,
  at: { deck: number; x: number; y: number },
): StationBerth | undefined {
  if (at.deck !== stationDockDeck(plan)) return;
  return stationAirlocks(plan).find((lock) => {
    const { side, out } = offsets(berthFrame(plan, lock), [at.x, at.y]);
    return (
      Math.abs(side) <= STATION_AIRLOCK.sideM &&
      out <= 0 &&
      out >= -STATION_AIRLOCK.insideM
    );
  });
}
/** The airlock somebody in a suit floats in front of. Position in the world. */
export function airlockFromOutside(
  plan: StationPlan,
  pose: StationPose,
  body: { x: number; y: number },
): StationBerth | undefined {
  const at = worldToStation(pose, [body.x, body.y]);
  return stationAirlocks(plan).find((lock) => {
    const { side, out } = offsets(berthFrame(plan, lock), at);
    return (
      Math.abs(side) <= STATION_AIRLOCK.sideM &&
      out >= -0.5 &&
      out <= STATION_AIRLOCK.outsideM
    );
  });
}
/** Where the crossing ends, and which way is out. Station frame. */
export function airlockCrossing(plan: StationPlan, lock: StationBerth) {
  const f = berthFrame(plan, lock);
  return {
    deck: stationDockDeck(plan),
    stand: from(f, -STATION_AIRLOCK.standM),
    float: from(f, STATION_AIRLOCK.floatM),
    out: f.out,
  };
}
