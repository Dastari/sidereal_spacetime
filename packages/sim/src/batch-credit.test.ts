import { expect, test } from "vitest";
import { addLoad, takeLoads, trimLoads, type PartLoads } from "./batch-credit";

const recipe = { sheet: 1, seal: 1 };

test("each batch goes to whoever loaded most of its parts, oldest parts first", () => {
  const loads: PartLoads = {};
  addLoad(loads, "sheet", "ann", 1);
  addLoad(loads, "seal", "ann", 1);
  addLoad(loads, "sheet", "bo", 2);
  addLoad(loads, "seal", "bo", 1);
  addLoad(loads, "seal", "bo", 1);
  expect(takeLoads(loads, { sheet: 3, seal: 3 }, recipe)).toBe("ann");
  expect(takeLoads(loads, { sheet: 2, seal: 2 }, recipe)).toBe("bo");
  expect(takeLoads(loads, { sheet: 1, seal: 1 }, recipe)).toBe("bo");
  expect(loads).toEqual({});
  expect(takeLoads(loads, { sheet: 1, seal: 1 }, recipe)).toBeUndefined();
});

test("a larger share wins over an earlier one", () => {
  const loads: PartLoads = {};
  addLoad(loads, "sheet", "ann", 1);
  addLoad(loads, "seal", "bo", 3);
  expect(takeLoads(loads, { sheet: 1, seal: 3 }, { sheet: 1, seal: 3 })).toBe(
    "bo",
  );
});

test("stock of unknown origin is used first and earns nobody anything", () => {
  const loads: PartLoads = {};
  addLoad(loads, "sheet", "ann", 1);
  addLoad(loads, "seal", "ann", 1);
  expect(takeLoads(loads, { sheet: 2, seal: 2 }, recipe)).toBeUndefined();
  expect(takeLoads(loads, { sheet: 1, seal: 1 }, recipe)).toBe("ann");
});

test("parts taken out again are forgotten, newest first", () => {
  const loads: PartLoads = {};
  addLoad(loads, "sheet", "ann", 2);
  addLoad(loads, "sheet", "bo", 2);
  trimLoads(loads, "sheet", 3);
  expect(loads.sheet).toEqual([
    { by: "ann", n: 2 },
    { by: "bo", n: 1 },
  ]);
  trimLoads(loads, "sheet", 0);
  expect(loads).toEqual({});
});
