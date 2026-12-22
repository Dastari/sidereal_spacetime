import { afterEach, expect, it, vi } from "vitest";
import { readReducedFlash, writeReducedFlash } from "./reduced-flash";

afterEach(() => vi.unstubAllGlobals());

it("remembers either choice, and knows when none was made", () => {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  expect(readReducedFlash()).toBeUndefined();
  writeReducedFlash(true);
  expect(readReducedFlash()).toBe(true);
  writeReducedFlash(false);
  expect(readReducedFlash()).toBe(false);
});

it("still works when the browser blocks storage", () => {
  const blocked = () => {
    throw Error("blocked");
  };
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
  expect(readReducedFlash()).toBeUndefined();
  expect(() => writeReducedFlash(true)).not.toThrow();
});
