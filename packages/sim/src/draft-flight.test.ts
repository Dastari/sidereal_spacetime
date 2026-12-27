import { it, expect } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  compileDraftFlight,
  atDraftHelm,
  stepDraftFlight,
} from "./draft-flight";
it("flies a Wren on its own drives and destroys only the copy on impact", () => {
  const doc = prefabById("fed.s.wren")!;
  const model = compileDraftFlight(
    doc,
    defaultPrefabComponentCatalog().revision,
  );
  const s = atDraftHelm(model, 300);
  const input = {
    throttle: 1,
    turn: 0,
    fire: false,
    target: 0,
    aimX: 0,
    aimY: 0,
    boost: false,
    cruise: false,
  };

  let end,
    i = 0;
  while (s.frame.hull === 100 && i++ < 300)
    expect(stepDraftFlight(model, s, input, 1)).toBeUndefined();
  expect(s.frame.hull).toBeGreaterThan(0);
  expect(s.frame.hull).toBeLessThan(100);
  expect(s.frame.motion.vy).toBeLessThan(0);
  while (!end && i++ < 600) end = stepDraftFlight(model, s, input, 1);

  expect(end).toContain("destroyed");
  expect(s.frame.motion.y).toBeGreaterThan(70);
  const another = atDraftHelm(model, 300);
  stepDraftFlight(model, another, { ...input, fire: true, throttle: 0 }, 60);
  expect(another.frame.health[0]).toBe(0);
  expect(another.frame.rounds).toBeLessThan(s.frame.rounds);
  expect(another.frame.fuel).toBe(model.fuel.capacityL);
  expect(s.frame.fuel).toBeLessThan(another.frame.fuel);
  expect(another.frame.powerKw).toBeGreaterThan(0);
  expect(another.frame.result.hits).toBeGreaterThan(0);
  stepDraftFlight(model, another, { ...input, throttle: 0 }, 101);
  expect(another.frame.health[0]).toBe(100);
  expect(another.frame.result.hits).toBeLessThanOrEqual(
    another.frame.result.fired,
  );
  stepDraftFlight(model, another, { ...input, turn: 1 }, 20);
  expect(another.frame.motion.heading).toBeGreaterThan(0);
  const speed = Math.hypot(another.frame.motion.vx, another.frame.motion.vy);
  stepDraftFlight(model, another, { ...input, throttle: 0 }, 40);
  expect(
    Math.hypot(another.frame.motion.vx, another.frame.motion.vy),
  ).toBeLessThan(speed);
  stepDraftFlight(model, another, { ...input, throttle: 0 }, 140);
  expect(another.frame.result.stop?.metres).toBeGreaterThan(0);
  expect(another.frame.result.turn).toBeGreaterThan(0);
});

it("flies the same Wren past the ordinary reverse limit on the actual reverse nozzles", () => {
  const model = compileDraftFlight(
    prefabById("fed.s.wren-plan")!,
    defaultPrefabComponentCatalog().revision,
  );
  const run = (boost: boolean) => {
    const s = atDraftHelm(model, 300);
    const input = {
      throttle: -1,
      turn: 0,
      fire: false,
      target: 0,
      aimX: 0,
      aimY: 0,
      boost,
      cruise: false,
    };
    expect(stepDraftFlight(model, s, input, 10)).toBeUndefined();
    const loss = -s.frame.motion.vy;
    if (boost) {
      expect(s.frame.boosting).toBe(true);
      expect(s.engine.heat).toBeGreaterThan(0);
      expect(
        model.actuators.some(
          (a, i) => Math.cos(a.rotation) < -0.999 && s.frame.jets[i]! > 0,
        ),
      ).toBe(true);
    }
    expect(stepDraftFlight(model, s, input, 150)).toBeUndefined();
    return { loss, speed: -s.frame.motion.vy };
  };
  const normal = run(false),
    lit = run(true);
  expect(normal.speed).toBeLessThanOrEqual(12.01);
  expect(lit.speed).toBeGreaterThan(12.1);
  expect(lit.loss).toBeGreaterThan(normal.loss * 1.3);
});
