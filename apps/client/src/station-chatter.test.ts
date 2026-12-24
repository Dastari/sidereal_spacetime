import { afterEach, expect, it, vi } from "vitest";
import { readStationChatter, writeStationChatter } from "./station-chatter";

afterEach(() => vi.unstubAllGlobals());

it("lets people talk until the player wants silence, and remembers it", () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  expect(readStationChatter()).toBe(true);
  writeStationChatter(false);
  expect(readStationChatter()).toBe(false);
  writeStationChatter(true);
  expect(readStationChatter()).toBe(true);
});

it("still works when the browser blocks storage", () => {
  const blocked = () => {
    throw Error("blocked");
  };
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
  expect(readStationChatter()).toBe(true);
  expect(() => writeStationChatter(false)).not.toThrow();
});
