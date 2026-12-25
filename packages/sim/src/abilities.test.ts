import { expect, test } from "vitest";
import { ABILITIES, TALENTS, talentLive } from "@sidereal/content/progression";
import { REPAIR_RECIPES } from "@sidereal/content/industry-core";
import {
  placeAbility,
  readyAbilities,
  shiftShieldCharge,
  stoppedReload,
} from "./abilities";
import { repairRecipe } from "./manufacturing";
import { SHIELD_SECTORS } from "./combat-damage";

test("every button belongs to a node that can be bought, and every mastery to its path skill", () => {
  const byId = new Map(TALENTS.map((n) => [n.id, n]));
  for (const { id } of ABILITIES)
    expect(talentLive(byId.get(id)!), id).toBe(true);
  for (const node of TALENTS)
    if (node.masters)
      expect(node).toMatchObject({
        id: node.masters + "+",
        needs: [node.masters],
        cost: 2,
        branch: byId.get(node.masters)!.branch,
      });
});

test("three foot skills are ready at a time and a chosen one changes places", () => {
  const owned = new Set([
    "brace",
    "slow-dose",
    "jury-rig",
    "map-swap",
    "redline+",
  ]);
  const ready = readyAbilities(owned, [], "foot");
  expect(ready).toHaveLength(3);
  expect(readyAbilities(owned, [], "helm")).toEqual(["redline+"]);
  const next = placeAbility(ready, "map-swap", 0);
  expect(readyAbilities(owned, next, "foot")).toEqual([
    "map-swap",
    ready[1],
    ready[2],
  ]);
  expect(placeAbility(["a", "b", "c"], "c", 0)).toEqual(["c", "b", "a"]);
  // A skill that was taken back leaves its place to the others.
  owned.delete("map-swap");
  expect(readyAbilities(owned, next, "foot")).not.toContain("map-swap");
});

test("a stopped reload keeps whole rounds only", () => {
  expect(stoppedReload(0, 30, 1, 0.5)).toBe(15);
  expect(stoppedReload(10, 30, 5, 0.6)).toBe(20);
  expect(stoppedReload(0, 30, 10, 0.3)).toBe(0);
});

test("moved shield charge is never more than fits, and none is made or lost", () => {
  const before = Array.from({ length: SHIELD_SECTORS }, (_, i): number =>
    i ? 80 : 90,
  );
  const after = shiftShieldCharge(before, 100, 0);
  expect(after[0]).toBe(100);
  expect(after[SHIELD_SECTORS / 2]).toBe(70);
  expect(after.reduce((a, b) => a + b)).toBe(before.reduce((a, b) => a + b));
});

test("a hurried batch is faster and dearer, a slow one gives more", () => {
  const { inputs, seconds, output } = REPAIR_RECIPES["patch-kit"];
  const rush = repairRecipe("patch-kit", "rush"),
    thrift = repairRecipe("patch-kit", "thrift");
  expect([rush.seconds, rush.output]).toEqual([seconds / 2, output]);
  for (const [part, n] of Object.entries(inputs))
    expect(rush.inputs[part]).toBe(n + 1);
  expect([thrift.seconds, thrift.output, thrift.inputs]).toEqual([
    seconds * 2,
    output + 1,
    inputs,
  ]);
});
