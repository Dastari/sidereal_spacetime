import { bite, rockGrid } from "@sidereal/sim/rock-pieces";
import { oreInCuts } from "@sidereal/sim/rock-sight";
import { expect, test } from "vitest";
import { partsNear, partsOf } from "./carved";
import { joinRocks, runRockJob, type PackedRock } from "./job";
import { madeFor, rockModel, veinOf } from "./models";

/** What a cut changes must lie in the parts that are made anew, or gaps open between them. */
test.each([
  [8, 3, "copper"],
  [13, 20, "crystal"],
  [27, 8, "iron"],
])(
  "a cut in a rock of %d m changes only the parts round it",
  (R, seed, ore) => {
    const { n, solid } = rockGrid(seed, R),
      radius = madeFor(R),
      model = rockModel({ seed, radius: R, appearance: ore }, 0.12 * radius),
      vein = veinOf(seed, R, model.ores[0] as "iron"),
      { parts } = partsOf(radius),
      left = solid.slice(),
      make = () =>
        runRockJob({
          ...{ kind: "parts", rock: model, left: left.slice(), parts },
          told: oreInCuts(vein, solid, left, n),
        }).map((rock) => rock && [...rock.positions, ...rock.colors].join());
    let before = make(),
      spared = 0;
    for (let i = 0; i < 6; i++) {
      const old = left.slice();
      bite(left, n, { x: 0.1, y: -1.5 }, { x: 0, y: 0 }, 5);
      const near = partsNear(
          parts,
          [...old.keys()].filter((k) => old[k] && !left[k]),
          model,
        ),
        now = make();
      now.forEach((rock, part) => {
        if (near.has(part)) return;
        spared++;
        expect(rock === before[part], `cut ${i}, part ${part}`).toBe(true);
      });
      before = now;
    }
    expect(spared).toBeGreaterThan(6);
  },
);

test("parts joined into one keep every corner", () => {
  const model = rockModel({ seed: 3, radius: 8, appearance: "iron" }, 1),
    { solid } = rockGrid(3, 8),
    made = runRockJob({
      ...{ kind: "parts", rock: model, left: solid.slice() },
      told: new Int8Array(solid.length).fill(-1),
      parts: partsOf(8).parts,
    }).filter((rock): rock is PackedRock => !!rock),
    all = joinRocks(made);
  let at = 0;
  for (const { positions, indices } of made)
    for (const corner of indices) {
      const to = all.indices[at++]!;
      expect(all.positions[3 * to + 1]).toBe(positions[3 * corner + 1]);
    }
  expect(at).toBe(all.indices.length);
});
