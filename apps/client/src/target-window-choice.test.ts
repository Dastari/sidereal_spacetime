import { afterEach, expect, it, vi } from "vitest";
import { targetWindowChoice } from "./target-window-choice";

afterEach(() => vi.unstubAllGlobals());

it("remembers the card or the whole window for each character, and works without storage", () => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  });
  const of = (id: string) => targetWindowChoice(() => id);
  expect(of("a").read()).toBe(false);
  of("a").save(true);
  expect(of("a").read()).toBe(true);
  expect(of("b").read()).toBe(false);
  const blocked = () => {
    throw new Error("blocked");
  };
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
  const choice = of("a");
  choice.save(true);
  expect(typeof choice.read()).toBe("boolean");
});
