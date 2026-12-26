import { expect, test } from "vitest";
import { pilotedShip } from "./pilot-test-support";
import { FED_WAYFARER_PIN } from "./prefab-ship-pins";

test("turning at the helm keeps the cruise; braking ends it", () => {
  const ship = pilotedShip("cruise-turn");
  const speed = () => Math.hypot(ship.motion().vx, ship.motion().vy);
  const input = () => ship.db.input.characterId.find(ship.characterId)!;
  const fly = (ticks: number, throttle: number, turn: number) => {
    for (let i = 0; i < ticks; i++) {
      ship.intent(throttle, turn, throttle > 0);
      ship.stepWorldTicks(1);
    }
  };
  ship.move({ heading: 0, omega: 0, vx: 0, vy: 80 });
  fly(20, 1, 0.5);
  expect(ship.motion().heading).toBeGreaterThan(0.2);
  expect(input()).toMatchObject({ sprint: true, throttle: 1 });
  expect(speed()).toBeGreaterThan(79);
  // The velocity comes round to the bow. Before, the ship slowed down to 30 m/s first.
  const { heading } = ship.motion(),
    side = () =>
      Math.abs(
        ship.motion().vx * Math.cos(heading) +
          ship.motion().vy * Math.sin(heading),
      );
  const drift = side();
  fly(60, 1, 0);
  expect(side()).toBeLessThan(drift - 3);
  expect(speed()).toBeGreaterThan(75);
  fly(20, -1, 0);
  expect(input().sprint).toBe(false);
  expect(speed()).toBeLessThan(75);
});

test("a heavy ship stands soon after its turn and its slide end", () => {
  const ship = pilotedShip("heavy-hand", FED_WAYFARER_PIN, 51);
  const deg = Math.PI / 180,
    hold = (ticks: number, turn: number) => {
      for (let i = 0; i < ticks; i++) {
        ship.intent(0, turn, false);
        ship.stepWorldTicks(1);
      }
      return ship.motion();
    };
  // Four seconds of D, then nothing. It used to swing on by 150 degrees.
  const go = hold(80, 0.999),
    { heading, omega } = hold(80, 0);
  expect(go.omega).toBeGreaterThan(30 * deg);
  expect(Math.abs(omega)).toBeLessThan(2 * deg);
  const swing = Math.atan2(
    Math.sin(heading - go.heading),
    Math.cos(heading - go.heading),
  );
  expect(swing).toBeGreaterThan(20 * deg);
  expect(swing).toBeLessThan(47 * deg);
  // Sideways at 120 m/s and the cruise is off: about 5 m/s² instead of 0.7.
  ship.move({ heading: 0, omega: 0, vx: 120, vy: 0 });
  expect(hold(100, 0).vx).toBeLessThan(100);
}, 60_000);
