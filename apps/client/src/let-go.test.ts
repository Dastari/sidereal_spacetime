import { expect, it } from "vitest";
import { LET_GO, TRANSIT_SPEED, transitStep } from "@sidereal/sim/supercruise";
import { bodyEndsSupercruise, letGoMark } from "./let-go";

const envelope = {
    ...{ forward: 6, reverse: 2.5, left: 1, right: 1 },
    ...{ angularPositive: 1, angularNegative: 1, cruiseSpeed: 150 },
  } as Parameters<typeof letGoMark>[1],
  ship = { x: 500, y: -900, vx: 0, vy: 0, heading: 0.6 };

it("marks the place where the field really ends, and the moment for a goal", () => {
  const mark = letGoMark(ship, envelope, {
    field: { speed: TRANSIT_SPEED, ending: "" },
  })!;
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
    letGoMark(ship, envelope, {
      field: { speed: TRANSIT_SPEED, ending: "" },
      goal: {
        x: mark.x - Math.sin(ship.heading) * beyondM,
        y: mark.y + Math.cos(ship.heading) * beyondM,
      },
    })!.lines;
  expect(says(60_000_000)).toEqual(["Let go in 5 min"]);
  expect(says(700_000)).toEqual(["Let go in 3 s"]);
  expect(says(50_000)).toEqual(["Let go now"]);
  expect(says(-150_000)).toEqual(["Flies past the goal"]);
});

it("marks where ordinary flight stops, also out of a slide, and a rock before it", () => {
  const { heading } = ship,
    going = (speed: number, turn = 0) => ({
      ...ship,
      vx: -Math.sin(heading + turn) * speed,
      vy: Math.cos(heading + turn) * speed,
    }),
    away = (at?: { x: number; y: number }) =>
      Math.hypot(at!.x - ship.x, at!.y - ship.y);
  const stop = letGoMark(going(150), envelope, { stopMark: true })!;
  expect(letGoMark(going(150), envelope, {})).toBeUndefined();
  expect(stop).toMatchObject({ label: "Stops" });
  expect(letGoMark(going(150), envelope, { rockDistanceM: 712 })).toMatchObject(
    { alert: true, lines: ["Rock in the way · 712 m"] },
  );
  expect(away(stop)).toBeGreaterThan(600);
  // The side jets, eight times as strong down to 31.5 m/s: 150² / (2 × 8 m/s²), and the rest at 1 m/s².
  const slide = letGoMark(going(150, Math.PI / 2), envelope, {
    stopMark: true,
  });
  expect(away(slide)).toBeCloseTo(1_970, -1);
  expect(letGoMark(going(8), envelope, { stopMark: true })).toBeUndefined();

  const lines = (part: number) => {
    const rock = {
      x: ship.x + (stop.x - ship.x) * part,
      y: ship.y + (stop.y - ship.y) * part,
      radius: 30,
    };
    return letGoMark(going(150), envelope, { rocks: [rock], radiusM: 20 })
      ?.lines;
  };
  expect(lines(0.8)).toEqual(["Rock in the way"]);
  // Told three seconds, 450 m, before it is too late to brake.
  expect(lines(1.3)).toEqual(["Rock in the way"]);
  expect(lines(1.8)).toBeUndefined();
  expect(lines(-0.3)).toBeUndefined();

  // Off-plane rocks (above or below the flight plane) cannot collide and must not warn (#3169).
  const offPlane = {
    x: ship.x + (stop.x - ship.x) * 0.8,
    y: ship.y + (stop.y - ship.y) * 0.8,
    height: -60,
    radius: 15,
  };
  expect(
    letGoMark(going(150), envelope, { rocks: [offPlane], radiusM: 20 }),
  ).toBeUndefined();
  expect(
    letGoMark(going(150), envelope, {
      rocks: [{ ...offPlane, height: 0 }],
      radiusM: 20,
    })?.lines,
  ).toEqual(["Rock in the way"]);
});

it("only treats radiating stars as ending supercruise by themselves, not planets or moons (#3169)", () => {
  expect(
    bodyEndsSupercruise({ kind: "planet", appearance: "temperate-r001" }),
  ).toBe(false);
  expect(
    bodyEndsSupercruise({ kind: "moon", appearance: "rocky-moon-r002" }),
  ).toBe(false);
  expect(
    bodyEndsSupercruise({
      kind: "star",
      appearance: "star-yellow-r001",
      star: { radiationM: 0 },
    }),
  ).toBe(false);
  expect(
    bodyEndsSupercruise({
      kind: "star",
      appearance: "star-yellow-r001",
    }),
  ).toBe(true);
});
