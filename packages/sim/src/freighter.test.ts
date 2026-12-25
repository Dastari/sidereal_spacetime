import { expect, test } from "vitest";
import {
  arrivesInS,
  FREIGHTER,
  freighterAt,
  freighterWay,
  HANDOVER_S,
  wayLeft,
} from "./freighter";

test("its place follows from the time, and it goes round the station on every metre", () => {
  const station = { x: 0, y: 0, radius: 400 },
    from = { x: 3_000, y: 60 },
    to = { x: -700, y: 0 },
    way = freighterWay(from, to, [station]);
  expect(way.length).toBeGreaterThan(2);
  const starts = wayLeft(way) / FREIGHTER.speedMps + FREIGHTER.spareS;
  expect(arrivesInS(wayLeft(way))).toBeCloseTo(starts + HANDOVER_S);
  expect(freighterAt(way, starts + HANDOVER_S + 1)).toBeUndefined();
  let last = freighterAt(way, starts + HANDOVER_S - 0.01)!;
  expect(Math.hypot(last.x - from.x, last.y - from.y)).toBeLessThan(1);
  for (let s = starts - 1; s > FREIGHTER.checkS; s--) {
    const at = freighterAt(way, s + HANDOVER_S)!;
    expect(Math.hypot(at.x, at.y)).toBeGreaterThan(station.radius);
    expect(Math.hypot(at.x - last.x, at.y - last.y)).toBeLessThan(
      FREIGHTER.speedMps + 0.1,
    );
    last = at;
  }
  // Before the berth takes it over it waits at the end.
  expect(last).toMatchObject(to);
  expect(freighterAt(way, HANDOVER_S)).toBeUndefined();
});
