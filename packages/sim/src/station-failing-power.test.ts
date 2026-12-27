import {
  MOOD_LAMPS,
  TUMBE_PLAN,
  type StationPlan,
} from "@sidereal/content/station-plan";
import { expect, test } from "vitest";
import {
  DIP,
  TRIP,
  circuitLight,
  dipLengthS,
  failingPicture,
  stationCircuits,
  stationDip,
  stationTrip,
  tripLengthS,
} from "./station-failing-power";

/** The outpost, as if nobody had looked after it for twenty years. */
const PLAN: StationPlan = {
  ...TUMBE_PLAN,
  failingPower: { dipEveryS: 240 },
  rooms: TUMBE_PLAN.rooms.map((room, i) => ({
    ...room,
    mood: {
      ambient: 0.13,
      lamp: MOOD_LAMPS[i % MOOD_LAMPS.length]!,
      wall: "patched",
      flicker: i % 2 ? 1 : 2,
    },
  })),
};
const { circuits } = stationCircuits(PLAN);

test("a station that somebody maintains has no failing lamps", () => {
  expect(stationCircuits(TUMBE_PLAN).circuits).toEqual([]);
  expect(stationDip(TUMBE_PLAN, 5e9)).toBeUndefined();
  expect(circuitLight(TUMBE_PLAN, undefined, 5e9)).toBe(1);
});

test("the light sags softly, stays bright enough and changes less than three times a second", () => {
  expect(circuits.length).toBeGreaterThan(4);
  const from = 1_798_300_000_000,
    STEP = 50;
  for (const circuit of [undefined, ...circuits]) {
    let last = circuitLight(PLAN, circuit, from),
      way = 0;
    const turns: number[] = [];
    for (let t = STEP; t < 900_000; t += STEP) {
      const light = circuitLight(PLAN, circuit, from + t);
      expect(light).toBeGreaterThan(0.1);
      expect(light).toBeLessThanOrEqual(1);
      // A third of a second for a strong change at least.
      expect(Math.abs(light - last)).toBeLessThan(0.11);
      const now = Math.sign(Math.round((light - last) * 1e6));
      if (now && now !== way) {
        turns.push(t);
        way = now;
      }
      last = light;
    }
    for (let i = 6; i < turns.length; i++)
      expect(turns[i]! - turns[i - 6]!).toBeGreaterThan(1000);
  }
});

test("a broken screen goes dark for a few seconds, softly, and comes back", () => {
  const from = 1_798_300_000_000;
  let last = failingPicture(PLAN, from),
    dark = 0;
  for (let t = 50; t < 900_000; t += 50) {
    const light = failingPicture(PLAN, from + t);
    expect(Math.abs(light - last)).toBeLessThan(0.2);
    if (light < 0.2) dark += 0.05;
    last = light;
  }
  expect(dark).toBeGreaterThan(30);
  expect(dark).toBeLessThan(100);
  expect(failingPicture(TUMBE_PLAN, from)).toBe(1);
});

test("a dip reaches every room and ends in all of them, one after the other", () => {
  const { beginMs, at } = stationDip(PLAN, 1_798_300_000_000)!;
  expect(at).toBeGreaterThanOrEqual(0);
  const low = beginMs + (DIP.sagS + DIP.lowS / 2) * 1000;
  for (const circuit of [undefined, ...circuits])
    expect(circuitLight(PLAN, circuit, low)).toBeLessThan(0.4);
  const end = beginMs + dipLengthS(circuits.length) * 1000;
  expect(circuitLight(PLAN, undefined, end)).toBe(1);
});

test("between two dips one switchboard trips, and its relays pull in one by one", () => {
  const every = PLAN.failingPower!.dipEveryS,
    tripped = new Set<string>();
  for (let n = 0; n < 40; n++) {
    // A moment that belongs to dip n, and the trip after it.
    const dip = stationDip(PLAN, 1_798_300_000_000 + n * every * 1000)!,
      trip = stationTrip(PLAN, dip.beginMs + 1)!,
      start = dip.beginMs + 1 - trip.at * 1000,
      after = (s: number) => start + s * 1000,
      next = dip.beginMs + every * 500;
    tripped.add(trip.section);
    // It never runs into a dip.
    expect(start).toBeGreaterThan(
      dip.beginMs + dipLengthS(circuits.length) * 1000,
    );
    expect(after(tripLengthS)).toBeLessThan(next);
    const own = circuits.find(({ section }) => section === trip.section)!,
      light = (s: number) => circuitLight(PLAN, own, after(s)),
      back = TRIP.sagS + TRIP.darkS;
    expect(light(back - 0.5)).toBeLessThan(0.25);
    for (let relay = 0; relay < TRIP.relays - 1; relay++)
      expect(light(back + (relay + 0.9) * TRIP.stepS)).toBeLessThan(0.8);
  }
  expect(tripped.size).toBeGreaterThan(2);
});
