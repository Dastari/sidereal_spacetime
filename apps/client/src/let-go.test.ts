import { expect, it } from "vitest";
import { LET_GO, TRANSIT_SPEED, transitStep } from "@sidereal/sim/supercruise";
import { letGoMark } from "./let-go";

const envelope = {
    ...{ forward: 6, reverse: 2.5, left: 1, right: 1 },
    ...{ angularPositive: 1, angularNegative: 1, cruiseSpeed: 150 },
  } as Parameters<typeof letGoMark>[1],
  ship = { x: 500, y: -900, vx: 0, vy: 0, heading: 0.6 };

it("marks the place where the field really ends, and the moment for a goal", () => {
  const mark = letGoMark(ship, envelope, { speed: TRANSIT_SPEED, ending: "" })!;
  let at = { ...ship, speed: TRANSIT_SPEED as number, reason: "" };
  const course = { initialHeading: ship.heading };
  while (!at.reason)
    at = {
      ...at,
      ...transitStep(at, { ...course, speed: at.speed }, 150, 0, 20, [], {
        ending: LET_GO,
        reverse: envelope.reverse,
      }),
    };
  expect(Math.hypot(mark.x - at.x, mark.y - at.y)).toBeLessThan(100);

  const says = (beyondM: number) =>
    letGoMark(
      ship,
      envelope,
      { speed: TRANSIT_SPEED, ending: "" },
      {
        x: mark.x - Math.sin(ship.heading) * beyondM,
        y: mark.y + Math.cos(ship.heading) * beyondM,
      },
    )!.lines;
  expect(says(700_000)).toEqual(["Let go in 3 s"]);
  expect(says(50_000)).toEqual(["Let go now"]);
  expect(says(-150_000)).toEqual(["Flies past the goal"]);
});

it("marks the stop of ordinary flight only while the brakes can do it", () => {
  const { heading } = ship,
    going = (speed: number, turn = 0) => ({
      ...ship,
      vx: -Math.sin(heading + turn) * speed,
      vy: Math.cos(heading + turn) * speed,
    });
  const stop = letGoMark(going(150), envelope)!;
  expect(stop.label).toBe("Stops");
  expect(Math.hypot(stop.x - ship.x, stop.y - ship.y)).toBeGreaterThan(600);
  expect(letGoMark(going(8), envelope)).toBeUndefined();
  expect(letGoMark(going(150, 1.2), envelope)).toBeUndefined();
});
