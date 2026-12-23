import { expect, it } from "vitest";
import {
  callStationLift,
  restingLift,
  sendStationLift,
  stationLiftDoor,
  stationLiftHeight,
  stationLiftRideSeconds,
  stationLiftSpec,
  stepStationLift,
  type StationLiftSense,
  type StationLiftState,
} from "./station-lift";

const spec = stationLiftSpec("lift", [1, 2, 3], 5);
const empty: StationLiftSense = { blocked: false, riders: 0 };
class Run {
  now = 0n;
  writes = 0;
  stops: number[] = [];
  heights: number[] = [];
  constructor(
    public state: StationLiftState = restingLift(2),
    readonly s = spec,
  ) {}
  call(deck: number, inside = false) {
    this.state = callStationLift(this.s, this.state, deck, inside, this.now);
  }
  for(seconds: number, sense = empty) {
    for (let t = 0; t < seconds * 20; t++) {
      this.now += 50_000n;
      const step = stepStationLift(this.s, this.state, sense, this.now);
      if (step.state !== this.state) this.writes++;
      if (step.arrived !== undefined) this.stops.push(step.arrived);
      this.state = step.state;
      this.heights.push(stationLiftHeight(this.s, this.state, this.now));
    }
    return this;
  }
}

it("comes when called, opens, and shuts again when nobody gets in", () => {
  const lift = new Run();
  lift.call(1);
  lift.for(12);
  expect(lift.stops).toEqual([1]);
  expect(lift.state).toMatchObject({ phase: "idle", to: 1, calls: 0 });
  // leave, arrive, open, close, rest: never one write per step
  expect(lift.writes).toBe(5);
});

it("moves smoothly: never faster than its speed, no jump at either end", () => {
  const lift = new Run(restingLift(1));
  lift.call(3);
  lift.for(9);
  const steps = lift.heights.slice(1).map((h, i) => h - lift.heights[i]!);
  expect(Math.max(...steps)).toBeLessThanOrEqual(2.4 / 20 + 1e-9);
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
  const change = steps.slice(1).map((s, i) => Math.abs(s - steps[i]!));
  expect(Math.max(...change)).toBeLessThan(0.01);
  expect(lift.heights.at(-1)).toBe(10);
});

it("finishes its direction before it turns round", () => {
  const lift = new Run(restingLift(1));
  lift.call(3);
  lift.for(0.5);
  lift.call(1);
  lift.call(2);
  lift.for(40);
  expect(lift.stops).toEqual([2, 3, 1]);
});

it("does not stop for a call it can no longer brake for, but comes back", () => {
  const lift = new Run(restingLift(1));
  lift.call(3);
  lift.for(stationLiftRideSeconds(spec, 1, 2) - 0.3);
  const height = stationLiftHeight(spec, lift.state, lift.now);
  lift.call(2);
  lift.for(0.05);
  expect(stationLiftHeight(spec, lift.state, lift.now)).toBeGreaterThan(height);
  lift.for(40);
  expect(lift.stops).toEqual([3, 2]);
});

it("never shuts on a body and never leaves with the doors open", () => {
  const lift = new Run();
  lift.call(2);
  lift.for(2);
  lift.call(3, true);
  lift.for(20, { blocked: true, riders: 1 });
  expect(lift.state.phase).toBe("open");
  lift.for(0.4, { blocked: false, riders: 1 });
  expect(lift.state.phase).toBe("closing");
  const open = stationLiftDoor(spec, lift.state, 2, lift.now);
  lift.for(0.05, { blocked: true, riders: 1 });
  expect(lift.state.phase).toBe("opening");
  expect(stationLiftDoor(spec, lift.state, 2, lift.now)).toBeGreaterThanOrEqual(
    open - 0.06,
  );
  lift.for(15, { blocked: false, riders: 1 });
  expect(lift.stops).toEqual([3]);
});

it("traps nobody: an occupied cabin without a call keeps its doors open", () => {
  const lift = new Run();
  lift.for(30, { blocked: false, riders: 1 });
  expect(lift.state.phase).toBe("open");
  const full = new Run();
  full.call(2);
  full.call(3);
  full.for(30, { blocked: false, riders: 11 });
  expect(full.stops).toEqual([]);
  expect(full.state.phase).toBe("open");
});

it("arrives after the server was away in the middle of a ride", () => {
  const lift = new Run();
  lift.call(3);
  lift.for(1.5);
  expect(lift.state.phase).toBe("moving");
  const stored = structuredClone(lift.state);
  const after = new Run(stored);
  after.now = lift.now + 3_600_000_000n;
  after.for(1, { blocked: false, riders: 2 });
  expect(after.stops).toEqual([3]);
  expect(stationLiftDoor(spec, after.state, 3, after.now)).toBe(1);
});

it("goods lifts are slower", () => {
  const goods = stationLiftSpec("goods-lift", [1, 2], 5);
  expect(stationLiftRideSeconds(goods, 1, 2)).toBeGreaterThan(
    1.5 * stationLiftRideSeconds(spec, 1, 2),
  );
});

it("without power stops at the next deck, lets everybody out and stays open", () => {
  const aboard = { blocked: false, riders: 2 },
    dead = { ...aboard, dead: true };
  const lift = new Run(restingLift(1));
  lift.call(3);
  lift.for(1, aboard);
  expect(lift.state).toMatchObject({ phase: "moving", to: 3 });
  lift.for(60, dead);
  expect(lift.stops).toEqual([2]);
  expect(lift.state).toMatchObject({ phase: "open", to: 2, calls: 0 });
  lift.for(60, { ...dead, riders: 0 });
  expect(lift.state.phase).toBe("open");
  expect(lift.writes).toBeLessThan(6);
  // Never a jump on the way.
  lift.heights.reduce((a, b) => (expect(Math.abs(b - a)).toBeLessThan(0.2), b));

  // Too late to brake for deck 2.
  const late = new Run(restingLift(1));
  late.call(3);
  const ride = stationLiftRideSeconds(spec, 1, 3);
  while (late.state.phase !== "moving") late.for(0.05, aboard);
  late.for(ride * 0.6, aboard);
  late.for(20, dead);
  expect(late.stops).toEqual([3]);

  // Power is back: it shuts and goes to work again.
  lift.call(1);
  lift.for(20);
  expect(lift.stops).toEqual([2, 1]);
});
it("without power an empty lift stays shut and forgets its calls", () => {
  const lift = new Run(restingLift(2));
  lift.call(1);
  lift.for(20, { ...empty, dead: true });
  expect(lift.stops).toEqual([]);
  expect(lift.state).toMatchObject({ phase: "idle", calls: 0 });
});
it("fetches goods first, wherever the cabin stands and whoever else called", () => {
  const goods = stationLiftSpec("goods-lift", [1, 2, 3], 5);
  for (const start of goods.decks)
    for (const from of goods.decks)
      for (const to of goods.decks)
        for (const other of [undefined, 1, 2, 3])
          for (const ridden of [0, 1.5]) {
            if (from === to) continue;
            const lift = new Run(restingLift(start), goods);
            if (other) lift.call(other);
            lift.for(ridden);
            const atFrom =
              lift.state.phase !== "moving" && lift.state.to === from;
            lift.state = sendStationLift(
              goods,
              lift.state,
              from,
              to,
              lift.now,
            )!;
            lift.for(80);
            const fetched = atFrom ? -1 : lift.stops.indexOf(from);
            expect(fetched >= 0 || atFrom).toBe(true);
            expect(lift.stops.slice(fetched + 1)).toContain(to);
            expect(lift.state).toMatchObject({ phase: "idle", calls: 0 });
          }
  expect(sendStationLift(goods, restingLift(1), 1, 7, 0n)).toBeUndefined();
});
