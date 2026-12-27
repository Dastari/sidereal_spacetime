import { ambienceLook, areaHazards } from "@sidereal/content/ambience";
import { newMapZone } from "@sidereal/content/zones";
import { expect, test } from "vitest";
import {
  areaHazard,
  HAZARD,
  hazardLoad,
  hazardNews,
  LIGHTNING,
  secondsToHazard,
  strikeDraw,
  strikeRock,
} from "./area-hazards";
import { shieldEndurance } from "./shield-endurance";
import { starHazard } from "./stellar-radiation";

const area = {
  ...newMapZone("storm"),
  ...{ shape: "ellipsoid" as const, x: 1000, y: 0, height: 0 },
  ...{ width: 6000, length: 6000, depth: 4000, feather: 900 },
};
const storm = areaHazard(area, areaHazards({ look: "plasma-storm" })!),
  star = starHazard({ id: "s", x: 1000, y: 0, reachM: 6000, perS: 60 });
const ship = (x: number, vx = 0, vy = 0) => ({ x, y: 0, vx, vy });

test.each([
  ["a storm", storm, 3000],
  ["a star", star, 6000],
])("%s: a ship is told well before the edge, at any speed", (_, h, half) => {
  for (const speed of [50, 200, 900]) {
    let x = -200_000;
    while (hazardNews(ship(x, speed), h) !== "warn") x += speed / 10;
    expect(secondsToHazard(ship(x, speed), h)).toBeGreaterThan(
      speed > 50 ? 28 : 19,
    );
  }
  const beside = 1000 - half - HAZARD.farM - 100;
  expect(hazardNews(ship(beside, 0, 60), h)).toBe("forget");
  expect(hazardNews(ship(beside, -200), h)).toBe("forget");
});
test("nothing is taken in the first twenty seconds, however the ship got there", () => {
  for (const h of [storm, star]) {
    expect(hazardLoad(ship(1000), h, 19.9)).toBeUndefined();
    expect(hazardLoad(ship(1000), h, 20)!.perM2S).toBeCloseTo(h.harm!.perM2S);
  }
});
test("a storm is weak at the edge and strong in its heart", () => {
  const at = (inside: number) =>
    hazardLoad(ship(-2000 + inside), storm, 60)?.perM2S ?? 0;
  expect(at(-1)).toBe(0);
  // The shields of a Wayfarer: they pass the edge for ever, and hold half a minute in the heart.
  const wayfarer = { chargePerM2: 2.5, rechargePerM2S: 0.0625 };
  const stands = (inside: number) =>
    shieldEndurance(wayfarer, { kind: "plasma", perM2S: at(inside) });
  expect(stands(600).holds).toBe(true);
  expect(stands(3000).failsInS).toBeGreaterThan(20);
  expect(stands(3000).failsInS).toBeLessThan(40);
  let before = 0;
  for (let m = 0; m <= 3000; m += 50) {
    expect(at(m)).toBeGreaterThanOrEqual(before);
    before = at(m);
  }
});
test("a star empties the shields of a Wayfarer as fast as before it was a hazard like others", () => {
  const field = 942 * 2.5;
  for (const metres of [4500, 3000, 1500, 0]) {
    const load = hazardLoad(ship(1000 + metres), star, 60)!,
      before = field / (60 * (1 - metres / 6000) ** 2),
      { failsInS } = shieldEndurance(
        { chargePerM2: 2.5, rechargePerM2S: 0.0625 },
        load,
      );
    expect(failsInS / before).toBeCloseTo(1, 1);
  }
  expect(star.wear(2900)).toBe(0);
  expect(star.wear(4000)).toBeGreaterThan(0);
});
test("who creeps along in the dark is a bad mark for lightning, and big rocks catch it", () => {
  const quiet = strikeDraw({
      ...{ speedMs: 10, lit: false, burn: 0, fired: false, dark: true },
    }),
    loud = strikeDraw({
      ...{ speedMs: 150, lit: true, burn: 1, fired: true, dark: false },
    });
  expect(loud / quiet).toBeGreaterThan(8);
  const rock = { x: 60, y: 0, radius: 20 },
    at = { x: 0, y: 0, radiusM: 15 };
  expect(strikeRock(at, [{ ...rock, radius: 5 }, rock], 0.1)).toBe(rock);
  expect(strikeRock(at, [rock], LIGHTNING.rockShare)).toBeUndefined();
  expect(strikeRock(at, [{ ...rock, x: 90 }], 0.1)).toBeUndefined();
});
test("a hazard that is set to nothing is none", () => {
  expect(areaHazards({ look: "grey-fog" })).toBeUndefined();
  expect(
    areaHazards({
      ...{ look: "plasma-storm" },
      hazards: { harm: { kind: "plasma", perM2S: 0, edge: 1 } },
    }),
  ).toBeUndefined();
  expect(ambienceLook("dark-field")!.ambience.hazards?.harm).toBeUndefined();
});

test("star intensity includes the recharge floor and scales wear, with an independent soft rim", () => {
  const base = { id: "s", x: 1000, y: 0, reachM: 6000, perS: 60 };
  const high = starHazard({ ...base, intensity: 3 });
  for (const x of [1000, 2400, 6950]) {
    expect(hazardLoad(ship(x), high, 20)!.perM2S).toBeCloseTo(
      3 * hazardLoad(ship(x), star, 20)!.perM2S,
    );
  }
  expect(high.wear(6000)).toBeCloseTo(3 * star.wear(6000));
  expect(starHazard({ ...base, rim: 0.3 }).share(300)).toBeLessThan(
    star.share(300),
  );
});
