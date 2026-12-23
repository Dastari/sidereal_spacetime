import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { check, modelsToCheck, pivotFault } from "./asset-check/models";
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

it("knows a piece on the floor from a piece on a wall", () => {
  const board = {
      min: [-1, -0.03, 1] as [number, number, number],
      max: [1, 0.05, 2] as [number, number, number],
    },
    footprint = [2, 0.1] as const;
  expect(pivotFault(board, { stands: "wall", footprint })).toBeUndefined();
  expect(pivotFault(board, { stands: true, footprint })).toBe("floats 1.00 m");
  expect(
    pivotFault(
      { min: [-1, -0.33, 1], max: [1, -0.25, 2] },
      { stands: "wall", footprint },
    ),
  ).toBe("back 0.30 m in front of the wall");
  // Three legs: not even on every side, but inside the place it declares.
  const camera = {
    min: [-0.27, -0.313, 0] as [number, number, number],
    max: [0.27, 0.168, 1.3] as [number, number, number],
  };
  expect(
    pivotFault(camera, { stands: true, footprint: [0.7, 0.7] }),
  ).toBeUndefined();
  expect(pivotFault(camera, { stands: true })).toBe(
    "pivot 0.07 m off to the front or back",
  );
});

const RULES = "https://wiki.sidereal.dastari.net/Art",
  HELP = `
These models break a rule of the art bible: anything can be moved, turned or tipped over.
- a side ("back", "underside"): the model has a hole there. Close it with a few plain plates.
- "pivot": on the floor, the origin is the middle of the footprint at height 0. On a wall, it is the middle of the place the piece takes there. Size and solid shape come from station_furnish/pieces.json; a piece without a solid shape that starts above the floor counts as hung on a wall.
- "ports": a port or a place for goods is not where the content says.
Rule F3 and the others: ${RULES}/Art%20Bible/Furniture%20and%20Props
How this check works: ${RULES}/Asset%20Check
Repair the model. If that would move pieces already placed, file an issue and put the model in scripts/asset-check/known-open.json with its number, like "fence.gate.2".
`;

/**
 * Anything can be moved, turned or tipped over one day (owner, 2026-12-23), so a
 * model is closed from every side, stands on the middle of its footprint and has
 * its ports where the content says. `known-open.json` lists what does not yet.
 * Repair a model and take it off the list; what goes on it needs an issue ("#810").
 */
it("adds no model that is open, off its pivot or has a port in the wrong place", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
    known = JSON.parse(
      readFileSync(`${root}/scripts/asset-check/known-open.json`, "utf8"),
    ) as Record<string, string[]>,
    { models, missing } = modelsToCheck(root, false),
    there = new Set(models.map(({ id }) => id));
  const why = new Map<string, string>();
  const faults = Object.fromEntries(
    models.flatMap((model) => {
      const found = check(model);
      if (!found) return [];
      const list = [
        ...found.open.map(([side]) => side),
        ...(found.pivot ? ["pivot"] : []),
        ...(found.ports ? ["ports"] : []),
      ];
      why.set(model.id, [found.pivot, found.ports].filter(Boolean).join(", "));
      return list.length ? [[model.id, list]] : [];
    }),
  );
  const added = Object.entries(faults).flatMap(([id, list]) =>
    list
      .filter((fault) => !known[id]?.includes(fault))
      .map((fault) => `${id}: ${fault}`),
  );
  const details = added.map((line) => {
    const [id] = line.split(": ");
    return why.get(id!) ? `${line} (${why.get(id!)})` : line;
  });
  expect(added, `${HELP}\n${details.join("\n")}\n`).toEqual([]);
  const repaired = Object.entries(known).flatMap(([id, list]) =>
    there.has(id) || !missing.length
      ? list
          .filter(
            (fault) => !fault.startsWith("#") && !faults[id]?.includes(fault),
          )
          .map((fault) => `${id}: ${fault}`)
      : [],
  );
  expect(
    repaired,
    "these are repaired: take them off scripts/asset-check/known-open.json",
  ).toEqual([]);
}, 120_000);
