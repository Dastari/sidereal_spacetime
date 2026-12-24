import { every } from "@sidereal/content/test-every";
import { describe, expect, it } from "vitest";
import {
  KEYSTONE_PLAN as plan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { PREFAB_FLIGHT_PROFILE as profile } from "@sidereal/sim/prefab-flight";
import { pilotDesiredMotion, solveFlight } from "@sidereal/sim/ifcs";
import { compilePrefabFlight } from "@sidereal/sim/prefab-handling";
import {
  berthFrame,
  captureProblem,
  fitBerth,
  shipDockProfile,
  type StationMotion,
} from "@sidereal/sim/station-docking";
import { STARTER_CATALOG, STARTER_PREFAB } from "./native-starter-smoke";
import { HELD, steer } from "./station-pilot";

const flight = compilePrefabFlight(STARTER_PREFAB, STARTER_CATALOG);
const profileAtBerth = shipDockProfile(
  prefabEvaModel(STARTER_PREFAB, STARTER_CATALOG),
  STARTER_PREFAB.sizeClass,
);

/** The two ways in of the smoke test: where the ship starts, and the line up to the berth. */
const WAYS: Record<string, { from: StationPoint; line: StationPoint[] }> = {
  H2: { from: [-110, 84], line: [[-165, 84]] },
  N2: {
    from: [44, 186],
    line: [
      [-165, 186],
      [80, 186],
      [110, 154.5],
    ],
  },
};

/**
 * One way in with the ship's real flight computer, 20 steps in a second. The pilot sees the ship as it
 * was `lateS(now)` ago, and a command arrives `tripS` after it was given.
 */
function flyIn(
  berthId: string,
  lateS: (now: number) => number,
  { looksAtAge = true, tripS = 0.05 } = {},
) {
  const { from, line } = WAYS[berthId]!,
    frame = berthFrame(
      plan,
      plan.berths.find(({ id }) => id === berthId)!,
    ),
    found = fitBerth(plan, berthId, profileAtBerth);
  if (!found.ok) throw Error(found.code);
  const { pose } = found.fit,
    way: StationPoint[] = [...line, [pose.x, pose.y]];
  let ship: StationMotion = {
    ...{ x: from[0], y: from[1], vx: 0, vy: 0 },
    ...{ heading: -Math.PI / 2, omega: 0 },
  };
  const seen = [ship],
    commands: { at: number; throttle: number; turn: number }[] = [];
  let stick = { throttle: 0, turn: 0 },
    next = 0;
  for (let tick = 0; tick < 90 * 20; tick++) {
    const now = tick / 20;
    if (!captureProblem(frame, found.fit, ship)) return { seconds: now, ship };
    if (now >= next) {
      const back = Math.min(tick, Math.round(lateS(now) * 20)),
        age = looksAtAge ? back / 20 + HELD * tripS : 0;
      commands.push({
        at: now + tripS,
        ...steer(seen[tick - back]!, way, 16, pose.heading, age),
      });
      next = now + tripS + 0.08;
    }
    while (commands[0] && commands[0].at <= now) stick = commands.shift()!;
    for (let part = 0; part < 3; part++)
      ship = solveFlight(
        ship,
        pilotDesiredMotion(ship, stick, 30, 12, profile.maxAngularSpeed),
        flight.mass,
        flight.actuators,
        true,
        profile,
        flight.envelope,
      ).motion;
    seen.push(ship);
  }
  return { seconds: Infinity, ship };
}

describe.each(["H2", "N2"])("the test pilot on the way to %s", (berthId) => {
  it("arrives with readings up to 3 s late", () =>
    every([0, 0.1, 0.3, 0.5, 1, 1.2, 1.5, 2, 3], (late) => {
      expect(flyIn(berthId, () => late).seconds).toBeLessThan(75);
    }));
  it("arrives when a command takes up to 2 s", () =>
    every([0.5, 1, 2], (tripS) => {
      expect(flyIn(berthId, () => 0.2, { tripS }).seconds).toBeLessThan(75);
    }));
  it("arrives when now and then no reading comes for seconds", () =>
    every(
      [
        [10, 3],
        [7, 3],
        [4, 2],
      ],
      (period, stall) => {
        const late = (now: number) =>
          now % period! < stall! ? now % period! : 0;
        expect(flyIn(berthId, late).seconds).toBeLessThan(75);
      },
    ));
});

// Release 18, second try: the ship stood before H2 at x 40.7, y 83.2 and turned with -1.1 rad/s.
it("a pilot who takes a late reading for a fresh one ends in a spin", () => {
  const { seconds, ship } = flyIn("H2", () => 1.2, { looksAtAge: false });
  expect(seconds).toBe(Infinity);
  expect(Math.hypot(ship.x - 40, ship.y - 83)).toBeLessThan(5);
  expect(Math.abs(ship.omega)).toBeGreaterThan(0.5);
});
