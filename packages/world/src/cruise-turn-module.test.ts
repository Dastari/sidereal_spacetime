import { expect, test } from "vitest";
import { pilotedShip } from "./pilot-test-support";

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
