import { expect, it } from "vitest";
import { createKnownKeys } from "./known-keys";

it("knows a key after its second use, also next time, and half of the keys to walk are enough", () => {
  const kept = new Map<string, string>(),
    store = {
      getItem: (id: string) => kept.get(id) ?? null,
      setItem: (id: string, text: string) => void kept.set(id, text),
    },
    keys = createKnownKeys(store),
    walk = ["forward", "left", "back", "right"] as const;
  expect(keys.use("interact")).toBe(false);
  expect(keys.learned(["interact"])).toBe(false);
  expect(keys.use("interact")).toBe(true);
  expect(keys.use("interact")).toBe(false);
  expect(keys.learned(["interact"])).toBe(true);
  for (const id of ["forward", "forward", "left"] as const) keys.use(id);
  expect(keys.learned(walk)).toBe(false);
  keys.use("left");
  expect(keys.learned(walk)).toBe(true);
  const later = createKnownKeys(store);
  expect(later.learned(["interact"])).toBe(true);
  expect(later.learned(["view"])).toBe(false);
  // A browser that keeps nothing still counts.
  const none = createKnownKeys({
    getItem: () => {
      throw new Error("closed");
    },
    setItem: () => {
      throw new Error("closed");
    },
  });
  none.use("view");
  expect(none.use("view")).toBe(true);
});
