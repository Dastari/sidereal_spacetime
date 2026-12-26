import { expect, test } from "vitest";
import { shipSkillParts, skillNote } from "./progress";

test("the line above the action bar says whom or what the own running skill works on", () => {
  const people: Record<string, string> = { b: "Ada", c: "Bo", d: "Cy" },
    parts: Record<string, string> = { r1: "Reactor", s1: "Shield generator" };
  const note = (characterId: string, ability: string, target: string) =>
    skillNote(
      [{ characterId, ability, target }],
      "a",
      () => false,
      (id) => people[id],
      (id) => parts[id],
      () => 0.617,
    );
  expect(note("a", "cover-me", "b")).toBe("Half of what hits ADA lands on you");
  expect(note("a", "cover-me", "b,c,d")).toBe(
    "Half of what hits 3 people lands on you",
  );
  expect(note("a", "push-it", "r1,s1")).toBe(
    "At 125% and wearing out: REACTOR 62%, SHIELD GENERATOR 62%",
  );
  expect(note("a", "map-swap", "sol")).toBe(
    "People within 4 m can take your map now",
  );
  // Somebody else's skill is theirs to know.
  expect(note("b", "cover-me", "a")).toBeUndefined();
});

test("a part that was taken out of the ship does not count for a skill, and a new one does", () => {
  const mounts = [
      { id: "gen", component: "shield-generator.sm" },
      { id: "top", component: "shield-emitter.sm" },
      { id: "gun", component: "autocannon.sm" },
    ],
    slot = (mountId: string, componentDefinitionId: string) => ({
      ...{ mountId, componentDefinitionId },
      socketedItemId: componentDefinitionId && "item",
    });
  expect(shipSkillParts(mounts, [])).toEqual(["shield", "guns"]);
  expect(
    shipSkillParts(mounts, [slot("gen", ""), slot("gun", "flak-cannon.sm")]),
  ).toEqual(["flak", "guns"]);
});
