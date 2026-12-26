import { expect, test } from "vitest";
import {
  radiationNews,
  radiationStep,
  secondsToRadiation,
} from "./stellar-radiation";

const star = { id: "s", x: 1000, y: 0, reachM: 6000, perS: 60 };
const ship = (x: number, vx = 0, vy = 0) => ({ x, y: 0, vx, vy });

test("a ship is told well before the ring, at any speed, and not when it passes by", () => {
  for (const speed of [50, 200, 900]) {
    let x = -200_000;
    while (radiationNews(ship(x, speed), star) !== "warn") x += speed / 10;
    expect(secondsToRadiation(ship(x, speed), star)).toBeGreaterThan(
      speed > 50 ? 28 : 19,
    );
  }
  expect(radiationNews(ship(-9000, 0, 200), star)).toBe("forget");
  expect(radiationNews(ship(-9000, -200), star)).toBe("forget");
});
test("nothing is taken in the first twenty seconds, however the ship got there", () => {
  expect(radiationStep(ship(1000), star, 19.9)).toBeUndefined();
  expect(radiationStep(ship(1000), star, 20)!.shieldHp).toBe(120);
});
test("it is worse the nearer, and only deep inside do parts wear", () => {
  const at = (metres: number) => radiationStep(ship(1000 + metres), star, 60);
  expect(at(6000)).toBeUndefined();
  expect(at(5900)!.shieldHp).toBeLessThan(0.1);
  expect(at(4000)!.shieldHp).toBeLessThan(at(1000)!.shieldHp / 5);
  expect(at(3100)!.wearShare).toBe(0);
  expect(at(2000)!.wearShare).toBeGreaterThan(0);
});
