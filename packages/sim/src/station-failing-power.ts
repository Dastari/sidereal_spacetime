/**
 * The light of a station that nobody maintains unless it breaks. Every lamp circuit sags now and then,
 * one of them runs at half light for a while, and every few minutes a real dip goes through the whole
 * station. Between two dips one switchboard trips and comes back relay by relay. Everything follows
 * from the shared clock, so all players see the same and there is no row for it. Only light sags:
 * doors, lifts, air, shops and jobs never notice.
 *
 * Made for eyes: no strong change is faster than a third of a second, and there are never more than
 * three of them in a second.
 */
import type { StationPlan, StationRoom } from "@sidereal/content/station-plan";
import { stationSections } from "./station-sections";

export interface StationCircuit {
  id: string;
  /** The switchboard that feeds it. */
  section: string;
  /** How often it sags by itself: 1 now and then, 2 all the time. */
  strength: 1 | 2;
  /** Its place in the row in which the light comes back after a dip. */
  order: number;
}
/** A dip through the station: it sags, burns low, and comes back room by room. */
export const DIP = { sagS: 1.2, lowS: 3.2, stepS: 0.55, riseS: 0.9 } as const;
/** Between two dips one switchboard trips by itself: all it feeds goes dark, then its relays pull in one
 * after the other, each with a share of the light. */
export const TRIP = {
  sagS: 1.2,
  darkS: 4.5,
  relays: 3,
  stepS: 1.6,
  riseS: 0.45,
  low: 0.2,
} as const;
/** When it trips, as a share of the time between two dips: always well clear of both. */
const TRIP_AT = 0.27;
/** What is left of the light at the bottom of a dip, and in a room that runs at half light. */
const DIP_LOW = 0.3,
  BROWN = 0.62;
/** However many of them fall together, a room never goes black. */
const DARKEST = 0.12;
/** One circuit at a time is brown, for this long. */
const BROWN_S = 420,
  BROWN_FADE_S = 4;
const SAGS = {
  1: { everyS: 17, depth: 0.3 },
  2: { everyS: 7, depth: 0.42 },
} as const;

const circuitsOf = new WeakMap<
  StationPlan,
  { circuits: StationCircuit[]; ofRoom: ReadonlyMap<string, string> }
>();
const circuitId = (section: string, room: StationRoom) =>
  `${section}/${room.mood!.lamp}`;
/** Rooms of one switchboard with the same lamps hang on one wire. */
export function stationCircuits(plan: StationPlan) {
  let found = circuitsOf.get(plan);
  if (found) return found;
  const sections = stationSections(plan),
    circuits = new Map<string, StationCircuit>(),
    ofRoom = new Map<string, string>();
  for (const room of plan.rooms) {
    const section = sections?.ofRoom.get(room.id);
    if (!section || !room.mood?.flicker) continue;
    const id = circuitId(section, room),
      known = circuits.get(id);
    ofRoom.set(room.id, id);
    circuits.set(id, {
      id,
      section,
      strength: known?.strength === 2 ? 2 : room.mood.flicker,
      order: known?.order ?? circuits.size,
    });
  }
  circuitsOf.set(plan, (found = { circuits: [...circuits.values()], ofRoom }));
  return found;
}

/** 0..1, the same for everybody. */
function chance(seed: number, n: number) {
  let h = Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(n + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32;
}
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const seedOf = (id: string) =>
  [...id].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

/** The dip that runs now or ran last: seconds since it began, and its number. */
export function stationDip(plan: StationPlan, nowMs: number) {
  const every = plan.failingPower?.dipEveryS;
  if (!every) return undefined;
  const now = nowMs / 1000,
    seed = seedOf(plan.id),
    // Somewhere in its turn, so that nobody can set a watch by it, and never close to the next.
    begins = (n: number) => (n + 0.5 * chance(seed, n)) * every;
  let n = Math.floor(now / every);
  if (begins(n) > now) n--;
  return { n, at: now - begins(n), beginMs: begins(n) * 1000 };
}
/** Seconds from the start of a dip until all light is back. */
export const dipLengthS = (circuits: number) =>
  DIP.sagS + DIP.lowS + circuits * DIP.stepS + DIP.riseS;

export const tripLengthS =
  TRIP.sagS + TRIP.darkS + (TRIP.relays - 1) * TRIP.stepS + TRIP.riseS;

/** The switchboard that trips after the last dip, and the seconds since it did (below 0: still to come). */
export function stationTrip(plan: StationPlan, nowMs: number) {
  const dip = stationDip(plan, nowMs),
    { circuits } = stationCircuits(plan);
  if (!dip || !circuits.length) return undefined;
  const boards = [...new Set(circuits.map(({ section }) => section))];
  return {
    section:
      boards[Math.floor(chance(seedOf(plan.id) + 11, dip.n) * boards.length)]!,
    at: dip.at - TRIP_AT * plan.failingPower!.dipEveryS,
  };
}
/** What a board that tripped still gives, so many seconds later. */
function trippedLight(at: number) {
  let light = 1 - (1 - TRIP.low) * smooth(at / TRIP.sagS);
  for (let relay = 0; relay < TRIP.relays; relay++)
    light +=
      ((1 - TRIP.low) / TRIP.relays) *
      smooth((at - TRIP.sagS - TRIP.darkS - relay * TRIP.stepS) / TRIP.riseS);
  return light;
}

/** The part of its light that a circuit gives now; `circuit` is left out for rooms on the main wire,
 * which only the big dip reaches. */
export function circuitLight(
  plan: StationPlan,
  circuit: StationCircuit | undefined,
  nowMs: number,
) {
  const now = nowMs / 1000;
  let light = 1;
  if (circuit) {
    const seed = seedOf(circuit.id),
      { everyS, depth } = SAGS[circuit.strength],
      turn = Math.floor(now / everyS),
      // A third of the turns stay quiet.
      deep = depth * Math.max(0, chance(seed, turn) * 1.5 - 0.5),
      into = now - turn * everyS - 0.5 - chance(seed + 1, turn) * (everyS - 5),
      hold = 0.3 + 1.4 * chance(seed + 2, turn);
    light -=
      deep * smooth(into / 0.4) * (1 - smooth((into - 0.4 - hold) / 0.6));
    // The brown room.
    const { circuits } = stationCircuits(plan),
      brown = Math.floor(now / BROWN_S),
      t = now - brown * BROWN_S;
    if (
      circuits[Math.floor(chance(seedOf(plan.id) + 5, brown) * circuits.length)]
        ?.id === circuit.id
    )
      light *=
        1 -
        (1 - BROWN) *
          smooth(t / BROWN_FADE_S) *
          smooth((BROWN_S - t) / BROWN_FADE_S);
    const trip = stationTrip(plan, nowMs);
    if (trip?.section === circuit.section) light *= trippedLight(trip.at);
  }
  const dip = stationDip(plan, nowMs);
  if (dip) {
    const back =
      DIP.sagS + DIP.lowS + (circuit ? circuit.order + 1 : 0) * DIP.stepS;
    light *=
      1 -
      (1 - DIP_LOW) *
        smooth(dip.at / DIP.sagS) *
        (1 - smooth((dip.at - back) / DIP.riseS));
  }
  return Math.max(DARKEST, light);
}
/** A broken screen loses its picture for a few seconds and starts again: what is left of its light. */
const PICTURE = { everyS: 45, goneS: 3.4, fadeS: 0.45, left: 0.12 } as const;
export function failingPicture(plan: StationPlan, nowMs: number) {
  if (!plan.failingPower) return 1;
  const now = nowMs / 1000,
    { everyS, goneS, fadeS, left } = PICTURE,
    turn = Math.floor(now / everyS),
    into =
      now -
      turn * everyS -
      chance(seedOf(plan.id) + 9, turn) * (everyS - goneS - 1);
  return (
    1 -
    (1 - left) *
      smooth(into / fadeS) *
      (1 - smooth((into - goneS + fadeS) / fadeS))
  );
}
/** For eyes that asked for less flashing: a tired but steady light. */
export const STEADY_FAILING_LIGHT = 0.92;
