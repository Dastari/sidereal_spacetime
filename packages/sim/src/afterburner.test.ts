import { describe, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { compilePrefabFlight } from "./prefab-handling";
import { PREFAB_FLIGHT_PROFILE } from "./prefab-flight";
import { pilotDesiredMotion, solveFlight } from "./ifcs";
import { letGoPoint } from "./supercruise";
import {
  AFTERBURNER,
  CRUISE_BRAKE,
  cruiseBrakes,
  overdrive,
  overdriveLoad,
  pushJets,
  stepEngineHeat,
  type OverdriveMode,
} from "./afterburner";

const run = (heat: number, load: number, mode: OverdriveMode, until = 4000) => {
  let s = { heat, locked: false },
    ticks = 0;
  while (!s.locked && ticks < until) {
    s = stepEngineHeat(s, load, mode);
    ticks++;
  }
  return { ...s, seconds: ticks / 20 };
};
describe("engine heat", () => {
  it("settles under ordinary thrust and trips only under the burner", () => {
    const normal = run(0, 1, "");
    expect(normal.locked).toBe(false);
    expect(normal.heat).toBeGreaterThan(0.4);
    expect(normal.heat).toBeLessThan(0.46);
    const cold = run(0, 1, "burn"),
      warm = run(normal.heat, 1, "burn");
    expect(cold.seconds).toBeGreaterThan(9);
    expect(cold.seconds).toBeLessThan(12);
    expect(warm.seconds).toBeLessThan(cold.seconds);
  });
  it("stays locked until cooled, then rests at exactly zero", () => {
    let s = { heat: 1, locked: true },
      ticks = 0;
    while (s.locked) {
      s = stepEngineHeat(s, 0, "");
      ticks++;
    }
    expect(ticks / 20).toBeGreaterThan(4);
    expect(s.heat).toBeLessThanOrEqual(0.6);
    for (let i = 0; i < 2000; i++) s = stepEngineHeat(s, 0, "");
    expect(s).toEqual({ heat: 0, locked: false });
  });
});
it("charges a lit main drive more than its extra impulse", () => {
  expect(overdriveLoad(1.8, "", true)).toEqual({ fuel: 1, energy: 1 });
  expect(overdriveLoad(1.8, "burn", true).fuel).toBeCloseTo(2.88);
  expect(overdriveLoad(0, "burn", true).fuel).toBeCloseTo(0.8);
  expect(overdriveLoad(1.8, "burn", true).energy).toBe(AFTERBURNER.energy);
  expect(overdriveLoad(3, "burn", false)).toEqual({ fuel: 1, energy: 1 });
  expect(overdriveLoad(6, "brake", false)).toEqual({ fuel: 6, energy: 1 });
});
it("brakes above the ordinary limit, ahead and against a slide, never backwards", () => {
  const of = (heading: number, vx: number, vy: number) =>
    cruiseBrakes({ heading, vx, vy }, 30);
  expect(of(0, 0, 90)).toEqual(["reverse"]);
  expect(of(0, 0, 31)).toEqual([]);
  expect(of(0, 90, 40)).toEqual(["reverse", "left"]);
  // The bow points along -x, the ship still flies along +y: to its right.
  expect(of(Math.PI / 2, 0, 90)).toEqual(["left"]);
  expect(of(-Math.PI / 2, 0, 90)).toEqual(["right"]);
  expect(of(Math.PI, 0, 90)).toEqual([]);
});
it.each(["fed.m.wayfarer-plan", "fed.l.albatross-plan"])(
  "%s stops a slide with its side jets, where the mark says, without spinning",
  (id) => {
    const { mass, actuators, envelope } = compilePrefabFlight(
      prefabById(id)!,
      defaultPrefabComponentCatalog(),
    );
    const base = {
      ...{ actuators, envelope, profile: PREFAB_FLIGHT_PROFILE },
      maxForwardSpeed: 30,
    };
    for (const vx of [150, -150]) {
      const from = { x: 0, y: 0, vx, vy: 0, heading: 0, omega: 0 },
        mark = letGoPoint(from, 200, envelope)!;
      let s: Parameters<typeof solveFlight>[0] = from,
        n = 0;
      for (; Math.abs(s.vx) > 0.5 && n < 9000; n++) {
        const brakes = cruiseBrakes(s, 30),
          c = brakes.length
            ? overdrive(base, "brake", mass.massKg, brakes)
            : base,
          still = { vx: 0, vy: 0, angularVelocity: 0 };
        s = solveFlight(
          s,
          still,
          mass,
          c.actuators,
          true,
          c.profile,
          c.envelope,
        ).motion;
        expect(Math.abs(s.omega)).toBeLessThan(0.01);
      }
      expect(n).toBeLessThan(9000);
      expect(Math.sign(s.x)).toBe(Math.sign(vx));
      expect(mark.x / s.x).toBeGreaterThan(0.9);
      expect(mark.x / s.x).toBeLessThan(1.15);
    }
  },
  20_000,
);
it.each(["fed.s.wren", "fed.l.bastion", "fed.l.albatross-fleet"])(
  "%s leaves cruise faster and gains thrust through its own engines",
  (id) => {
    const d = compilePrefabFlight(
      prefabById(id)!,
      defaultPrefabComponentCatalog(),
    );
    const base = {
      actuators: d.actuators,
      envelope: d.envelope,
      profile: PREFAB_FLIGHT_PROFILE,
      maxForwardSpeed: 30,
    };
    const step = (
      s: Parameters<typeof solveFlight>[0],
      mode: OverdriveMode,
      throttle: number,
      limit: number,
    ) => {
      const c = overdrive(base, mode, d.mass.massKg);
      return solveFlight(
        s,
        pilotDesiredMotion(s, { throttle, turn: 0 }, limit, 12, 1.1),
        d.mass,
        c.actuators,
        true,
        c.profile,
        c.envelope,
      ).motion;
    };
    const rest = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, omega: 0 };
    const stop = (assist: boolean) => {
      let s = { ...rest, vy: d.envelope.cruiseSpeed! },
        n = 0;
      while (s.vy > 31.5 && n < 60_000) {
        s = step(s, assist ? "brake" : "", 0, 30);
        n++;
      }
      expect(Math.abs(s.omega)).toBeLessThan(1e-3);
      return n / 60;
    };
    const before = stop(false),
      after = stop(true);
    const expected = Math.min(
      CRUISE_BRAKE.thrust,
      CRUISE_BRAKE.acceleration / d.envelope.reverse,
    );
    expect(after).toBeLessThan((before / expected) * 1.35);
    const boosted = step(rest, "burn", 1, 60).vy,
      plain = step(rest, "", 1, 60).vy;
    expect(boosted).toBeGreaterThan(plain * 1.3);
    expect(boosted).toBeLessThan(plain * AFTERBURNER.thrust * 1.001);
  },
  20_000,
);

// The jets of a Wren turn it faster than its computer allows; those of a Bastion do not.
it.each(["fed.s.wren-plan", "fed.l.bastion-plan"])(
  "Light Touch: %s brakes and turns a tenth harder, and starts no faster",
  (id) => {
    const d = compilePrefabFlight(
        prefabById(id)!,
        defaultPrefabComponentCatalog(),
      ),
      base = {
        actuators: d.actuators,
        envelope: d.envelope,
        profile: PREFAB_FLIGHT_PROFILE,
        maxForwardSpeed: 30,
      };
    const gain = (vy: number, throttle: number, turn: number) => {
      const [plain, light] = [1, 1.1].map((scale) => {
        const c = pushJets(base, scale),
          s = { x: 0, y: 0, vx: 0, vy, heading: 0, omega: 0 };
        const { motion } = solveFlight(
          s,
          pilotDesiredMotion(s, { throttle, turn }, 30, 12, 1.1),
          d.mass,
          c.actuators,
          true,
          c.profile,
          c.envelope,
        );
        return turn ? motion.omega : motion.vy - vy;
      });
      return light! / plain!;
    };
    expect(gain(20, 0, 0)).toBeCloseTo(1.1, 2);
    expect(gain(0, 0, 1)).toBeCloseTo(1.1, 2);
    expect(gain(0, 1, 0)).toBeCloseTo(1, 2);
  },
);
