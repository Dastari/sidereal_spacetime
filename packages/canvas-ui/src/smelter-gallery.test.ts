import { expect, test } from "vitest";
import { createSmelterSample } from "./smelter-gallery";
test("manual production preserves player material through standby, cancellation and recipe changes", () => {
  const m = createSmelterSample();
  m.load();
  m.adjust(1);
  m.start();
  m.tick();
  expect(m.state()).toMatchObject({ loaded: 54, remaining: 2 });
  m.pause();
  m.tick();
  expect(m.history.at(-1)?.power).toBe(0);
  m.choose(2);
  expect(m.state().id).toBe("iron-ingot");
  m.pause();
  for (let i = 0; i < 8; i++) m.tick();
  expect(m.state()).toMatchObject({ done: 8, remaining: 1, loaded: 44 });
  m.unload();
  m.collect();
  m.collect();
  expect(m.bag["iron-ore"]).toBe(110);
  expect(m.bag["iron-ingot"]).toBe(8);
  m.choose(1);
  m.load();
  m.choose(2);
  expect(m.bag["nickel-ore"]).toBe(120);
  expect(m.state().id).toBe("copper-cathode");
});

test("rolling minute counts only completed batches and forgets expired samples", () => {
  const m = createSmelterSample();
  m.load();
  m.start();
  for (let t = 0; t < 8; t++) m.tick();
  expect(m.history.at(-1)?.minuteOutput).toBe(8);
  for (let t = 0; t < 60; t++) m.tick();
  expect(m.history).toHaveLength(60);
  expect(m.history.at(-1)?.minuteOutput).toBe(0);
});
