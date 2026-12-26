import { expect, test } from "vitest";
import { prefabById } from "./prefabs";
import { TALENTS } from "./progression";
import { skillPart, skillPartsOf } from "./skill-parts";

const partsOf = (id: string) =>
  skillPartsOf(prefabById(id)!.mounts.map((m) => m.component));

test("a ship has what is fitted to it, and a shield only with both of its parts", () => {
  expect(partsOf("fed.s.wren-plan")).toEqual(["guns"]);
  expect(partsOf("fed.m.wayfarer-plan")).toContain("shield");
  expect(skillPartsOf(["shield-generator.sm"])).toEqual([]);
});

test("every part that a skill needs and a shop sells names the shop", () => {
  for (const { uses } of TALENTS)
    if (uses && uses !== "drone-bay")
      expect([uses, skillPart(uses).help]).toEqual([
        uses,
        expect.stringMatching(/For sale at \w/),
      ]);
});
