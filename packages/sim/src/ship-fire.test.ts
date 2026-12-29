import {
  COMPARTMENT_PRESSURE,
  stepCompartmentPressure,
  isBreathablePressure,
} from "./compartment-pressure";
import { test, expect } from "vitest";
import {
  PREFAB_SHIPS,
  SHIP_PLANS,
  STATION_PLANS,
  RETIRED_SHIPS,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { canOccupyDeck } from "./construction-collision";
import { prefabWalkFrame } from "./prefab-construction";
import { fireHolders } from "./fire-holders";
import { FIRE, burn, flameWidth, sprayHits } from "./ship-fire";

test("pressure and absence put fires out and the nozzle must point at the fire", () => {
  expect(burn(0.3, 101, 0, 1)).toBeGreaterThan(0.3);
  expect(burn(0.3, 0, 0, 1)).toBe(0);
  expect(burn(1, 101, FIRE.unattended, 1)).toBe(0);
  expect(sprayHits(0, 2, 0, 1, 3)).toBe(true);
  expect(sprayHits(0, -2, 0, 1, 3)).toBe(false);
  expect(sprayHits(0, 2, 0, 1, 1)).toBe(false);
  // The edge of a large fire counts as well, beside a small one it does not.
  expect(sprayHits(1.8, 2, 0, 1, 3, flameWidth(1))).toBe(true);
  expect(sprayHits(1.8, 2, 0, 1, 3, flameWidth(0.2))).toBe(false);
});
test("two wall holders with an approach on crewed plans", () => {
  const catalog = defaultPrefabComponentCatalog();
  const missing = [
    ...PREFAB_SHIPS,
    ...SHIP_PLANS,
    ...RETIRED_SHIPS,
    ...STATION_PLANS,
  ]
    .filter((doc) => {
      const frame = prefabWalkFrame(doc, catalog);
      const usable = fireHolders(doc, catalog).filter((h) =>
        h.approachesM.some((position) =>
          canOccupyDeck(
            frame,
            { shipId: frame.shipId, deckId: frame.deckId, position },
            0.3,
          ),
        ),
      );
      return usable.length !== 2;
    })
    .map((doc) => doc.id);
  expect(missing).toEqual([]);
});

test("thirty seconds to react and ten to fetch a bottle, but two minutes of ignoring a fire is dangerous", () => {
  function incident(powered: boolean, startSpraying = Infinity) {
    let pressure: number = COMPARTMENT_PRESSURE.nominalKpa,
      strength = FIRE.ignition,
      damage = 0,
      sprayed = 0,
      unsafe = 0;
    for (let age = 1; age <= 120; age++) {
      strength = burn(strength, pressure, 0, 1);
      if (!strength) return { age, damage, sprayed, unsafe, strength };
      pressure = stepCompartmentPressure(
        pressure - FIRE.air * strength,
        false,
        true,
        1,
        powered,
      );
      if (!isBreathablePressure(pressure) && !unsafe) unsafe = age;
      damage += FIRE.injury * strength;
      if (age >= startSpraying) {
        // Half the pulses miss.
        sprayed++;
        strength = Math.max(0, strength - FIRE.suppression / 2);
        if (!strength) return { age, damage, sprayed, unsafe, strength };
      }
    }
    return { age: 120, damage, sprayed, unsafe, strength };
  }
  for (const power of [false, true]) {
    const fought = incident(power, 40);
    expect(fought.strength).toBe(0);
    expect(fought.age).toBeLessThan(FIRE.spreadOpen);
    expect(fought.sprayed).toBeLessThan(FIRE.duration);
    expect(fought.damage).toBeLessThan(50);
    expect(fought.unsafe).toBe(0);
  }
  const fed = incident(true),
    isolated = incident(false);
  expect(fed.strength).toBe(1);
  expect(fed.damage).toBeGreaterThan(100);
  expect(2 * FIRE.spreadOpen).toBeLessThanOrEqual(120);
  expect(FIRE.spreadClosed).toBeGreaterThan(120);
  expect(isolated.unsafe).toBeGreaterThan(FIRE.spreadOpen);
  expect(isolated.unsafe).toBeLessThanOrEqual(120);
  expect(isolated.age).toBeGreaterThan(100);
});

test("one full bottle puts out six full fires", () => {
  expect(FIRE.duration * FIRE.suppression).toBeGreaterThanOrEqual(6);
});
