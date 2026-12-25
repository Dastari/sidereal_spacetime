import { expect, test } from "vitest";
import { connectGates, gatePlaceProblems } from "./gate-place";

const name = (id: string) => id.toUpperCase();

test("a gate keeps its distance from worlds, stations and other gates, but not from itself", () => {
  const at = (x: number, look = "ring") =>
    gatePlaceProblems(
      { id: "a", x, y: 0, heading: 1, look },
      {
        // Far below, it is in nobody's way.
        worlds: [
          { name: "Moon", x: 5000, y: 0, height: 0, radius: 200 },
          { name: "Star", x: 0, y: 0, height: -9000, radius: 200 },
        ],
        gates: [
          { id: "a", name: "Itself", x: 0, y: 0 },
          { id: "b", name: "Other gate", x: -3000, y: 0 },
        ],
        stations: [{ name: "Post", distanceM: ({ x }) => 2600 - x }],
      },
    );
  expect(at(0)).toEqual([]);
  expect(at(-2100)).toEqual([
    "Other gate is too near. 100 m more room is needed",
  ]);
  expect(at(2200)).toEqual(["Post is too near. 100 m more room is needed"]);
  expect(at(4400).join()).toContain("Moon is too near");
  expect(at(0, "bogus")).toEqual(["It needs a look"]);
});

test("gates lead to each other in pairs, and who is left alone leads nowhere", () => {
  const now = new Map([
      ["a", "b"],
      ["b", "a"],
      ["c", "d"],
      ["d", "c"],
    ]),
    after = (wishes: [string, string][]) =>
      Object.fromEntries(connectGates(now, new Map(wishes), name));
  expect(after([["a", "c"]])).toEqual({ a: "c", c: "a", b: "", d: "" });
  expect(after([["b", ""]])).toEqual({ a: "", b: "", c: "d", d: "c" });
  // Taken apart and joined anew in one step.
  expect(
    after([
      ["b", ""],
      ["a", "b"],
    ]),
  ).toMatchObject({ a: "b", b: "a" });
  expect(() => after([["a", "a"]])).toThrow("itself");
  expect(() => after([["a", "x"]])).toThrow("not there");
  expect(() =>
    after([
      ["a", "c"],
      ["b", "c"],
    ]),
  ).toThrow("cannot both lead to C");
  expect(() =>
    after([
      ["a", "c"],
      ["c", "b"],
    ]),
  ).toThrow("C leads to B");
});
