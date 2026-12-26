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
  const input = { throttle: 1, turn: 0, fire: false, target: 0 };

  let end,
    i = 0;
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
  stepDraftFlight(model, another, { ...input, turn: 1 }, 20);
  expect(another.frame.motion.heading).toBeGreaterThan(0);
  const speed = Math.hypot(another.frame.motion.vx, another.frame.motion.vy);
  stepDraftFlight(model, another, { ...input, throttle: 0 }, 40);
  expect(
    Math.hypot(another.frame.motion.vx, another.frame.motion.vy),
  ).toBeLessThan(speed);
});
