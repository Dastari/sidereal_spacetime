import { expect, it } from "vitest";
import { every } from "./test-every";

it("goes on after a fault and names every item that failed", async () => {
  const seen: number[] = [];
  const odd = (_name: string, n: number) => {
    seen.push(n);
    expect(n % 2).toBe(1);
  };
  const items: [string, number][] = [
    ["one", 1],
    ["two", 2],
    ["three", 3],
    ["four", 4],
  ];
  const report = /2 of 4 failed\ntwo, 2: [^]*\nfour, 4: /;
  expect(() => every(items, odd)).toThrow(report);
  expect(seen).toEqual([1, 2, 3, 4]);
  await expect(
    every(items, async (name, n) => {
      await Promise.resolve();
      odd(name, n);
    }),
  ).rejects.toThrow(report);
  // A list that went empty would prove nothing.
  expect(() => every([], () => {})).toThrow(/nothing/);
});
