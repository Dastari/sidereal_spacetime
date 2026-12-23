import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { check, modelsToCheck } from "./asset-check/models";
import { seenFromEverySide } from "./asset-check/solid";

/** A cube without the sides named. */
function cube(...without: string[]) {
  const sides: Record<string, number[][]> = {
    front: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    back: [
      [1, 1, 0],
      [0, 1, 0],
      [0, 1, 1],
      [1, 1, 1],
    ],
    left: [
      [0, 1, 0],
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
    ],
    right: [
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [1, 0, 1],
    ],
    top: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    underside: [
      [0, 1, 0],
      [1, 1, 0],
      [1, 0, 0],
      [0, 0, 0],
    ],
  };
  return Object.entries(sides)
    .filter(([name]) => !without.includes(name))
    .flatMap(([, corners]) => [0, 1, 2, 0, 2, 3].flatMap((i) => corners[i]!));
}
it("sees which side of a model is missing", () => {
  expect(seenFromEverySide(cube())).toMatchObject({ sides: [], worst: 0 });
  for (const side of ["front", "back", "left", "right", "top", "underside"])
    expect(seenFromEverySide(cube(side)).sides).toEqual([side]);
  const both = seenFromEverySide(cube("back", "underside"));
  expect([...both.sides].sort()).toEqual(["back", "underside"]);
  // A model that is inside out is open everywhere.
  const turned = cube().map(
    (_, i, t) =>
      t[
        Math.floor(i / 9) * 9 +
          [0, 2, 1][Math.floor((i % 9) / 3)]! * 3 +
          (i % 3)
      ]!,
  );
  expect(seenFromEverySide(turned).sides).toHaveLength(6);
});

/**
 * Anything can be moved, turned or tipped over one day (owner, 2026-12-23), so a
 * model is closed from every side, stands on the middle of its footprint and has
 * its ports where the content says. `known-open.json` lists what does not yet.
 * Repair a model and take it off the list; never put one on it.
 */
it("adds no model that is open, off its pivot or has a port in the wrong place", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
    known = JSON.parse(
      readFileSync(`${root}/scripts/asset-check/known-open.json`, "utf8"),
    ) as Record<string, string[]>,
    { models, missing } = modelsToCheck(root, false),
    there = new Set(models.map(({ id }) => id));
  const faults = Object.fromEntries(
    models.flatMap((model) => {
      const found = check(model);
      if (!found) return [];
      const list = [
        ...found.open.map(([side]) => side),
        ...(found.pivot ? ["pivot"] : []),
        ...(found.ports ? ["ports"] : []),
      ];
      return list.length ? [[model.id, list]] : [];
    }),
  );
  const added = Object.entries(faults).flatMap(([id, list]) =>
    list
      .filter((fault) => !known[id]?.includes(fault))
      .map((fault) => `${id}: ${fault}`),
  );
  expect(added, "repair these models").toEqual([]);
  const repaired = Object.entries(known).flatMap(([id, list]) =>
    there.has(id) || !missing.length
      ? list
          .filter((fault) => !faults[id]?.includes(fault))
          .map((fault) => `${id}: ${fault}`)
      : [],
  );
  expect(repaired, "these are repaired: take them off known-open.json").toEqual(
    [],
  );
}, 120_000);
