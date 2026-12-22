/**
 * What a person can step up to in a station (#490): fixtures with the side they
 * are reached from, and the armoury's crates with what is in each. Pure; the
 * server checks a request with the same numbers the client offers it by.
 */
import type { StationPlan, StationWing } from "@sidereal/content/station-plan";
import { fillArmoury, type ArmouryCrate } from "@sidereal/content/gear-sets";
import {
  stationFixtureSize,
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "./station-structure";

/** Free items belong to the developer station only, whoever builds crates elsewhere. */
const ARMOURY_PLANS: readonly string[] = ["keystone"];
/** From the body to the side of a crate or a console. */
export const FIXTURE_REACH_M = 1.8;

export interface PlacedFixture {
  id: string;
  kind: string;
  room: string;
  deck: number;
  wing: StationWing;
  /** Centre and half its footprint, on the wing's grid. */
  at: readonly [number, number];
  half: readonly [number, number];
}
export type PlacedCrate = PlacedFixture & ArmouryCrate;

export function placeFixture(
  plan: StationPlan,
  f: StationPlan["fixtures"][number],
): PlacedFixture {
  const [w, d] = stationFixtureSize(f) ?? [0, 0],
    half = f.rotationDeg % 180 ? [d / 2, w / 2] : [w / 2, d / 2];
  return {
    id: f.id,
    kind: f.kind,
    room: f.room,
    deck: f.deck,
    wing: plan.wings.find(({ id }) => id === f.wing)!,
    at: [f.at[0]!, f.at[1]!],
    half: [half[0]!, half[1]!],
  };
}

/** The spot beside a fixture that somebody reaches for: just off its nearest
 * side, for the thing itself stands in the way of its middle. */
export function fixtureSide(f: PlacedFixture, x: number, y: number) {
  const from = stationToWing(f.wing, [x, y]);
  const near = from.map((v, i) => {
    const half = f.half[i]! + 0.05;
    return Math.max(f.at[i]! - half, Math.min(f.at[i]! + half, v));
  });
  const [sx, sy] = wingToStation(f.wing, [near[0]!, near[1]!]);
  return { deck: f.deck, x: sx, y: sy };
}

const filled = new Map<string, Map<string, PlacedCrate>>();
export function armouryOf(station: CompiledStation) {
  const { plan } = station,
    key = `${plan.id}@${plan.revision}`;
  let crates = filled.get(key);
  if (!crates) {
    crates = new Map();
    if (ARMOURY_PLANS.includes(plan.id))
      for (const crate of fillArmoury(plan.fixtures))
        crates.set(crate.id, {
          ...placeFixture(
            plan,
            plan.fixtures.find(({ id }) => id === crate.id)!,
          ),
          ...crate,
        });
    filled.set(key, crates);
  }
  return crates;
}
