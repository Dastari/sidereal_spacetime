import { expect, it } from "vitest";
import { ARSENAL_PARTS } from "./crew-arsenal";
import { CREW_STUDY } from "./crew-study";
import { crewWardrobeItem } from "./crew-wardrobe";
import { npcIn, npcsIn, npcsOf } from "./npcs";
import { STATION_PLANS } from "./station-plan";
import { STATION_POSTS } from "./station-posts";
import { STATION_OUTFITS } from "./station-wardrobe";

it("dresses nobody on a station like somebody else there", () => {
  for (const { id } of STATION_PLANS) {
    const worn = npcsOf(id).map(({ outfit }) => outfit);
    expect(new Set(worn).size, id).toBe(worn.length);
    for (const outfit of worn) expect(STATION_OUTFITS).toHaveProperty(outfit);
  }
});

it("dyes only colours that the piece has", () => {
  const wrong = Object.entries(STATION_OUTFITS).flatMap(
    ([id, { equipped, dyes }]) =>
      Object.entries(dyes).flatMap(([slot, dye]) => {
        const part = crewWardrobeItem(equipped[slot]!)!.study!.id,
          has = (ARSENAL_PARTS[part] ?? CREW_STUDY.parts[part])!.palette;
        return Object.keys(dye)
          .filter((colour) => !(colour in has))
          .map((colour) => `${id} ${part} ${colour}`);
      }),
  );
  expect(wrong).toEqual([]);
});

it("marks the guards of the port with a red plate and strip that nobody else has", () => {
  const port = npcsOf("nelcynda"),
    mark = (npc: (typeof port)[number]) =>
      JSON.stringify([
        npc.look.equippedComponents.shoulders,
        npc.look.dyes?.shoulders,
        npc.look.dyes?.belt,
      ]),
    guards = port.filter(({ trade }) => trade === "watch");
  expect(guards).toHaveLength(3);
  expect(new Set(guards.map(mark)).size).toBe(1);
  expect(port.filter((npc) => mark(npc) === mark(guards[0]!))).toEqual(guards);
});

it("dresses the people of a published plan by their work, and in what somebody chose for them", () => {
  const post = STATION_POSTS.find(
      ({ id, planId }) => id === "loader" && planId === "nelcynda",
    )!,
    plan = {
      id: "nelcynda",
      people: {
        posts: [
          post,
          { ...post, id: "new-1" },
          { ...post, id: "new-2" },
          { ...post, id: "new-guard", trade: "watch" as const },
          { ...post, id: "chosen", clothes: "travel-gala" },
        ],
        keepers: [],
      },
    },
    outfit = (id: string) => npcIn(plan, `nelcynda.${id}`)!.outfit;
  expect(outfit("loader")).toBe("port-loader");
  expect(outfit("chosen")).toBe("travel-gala");
  expect(outfit("new-guard")).toMatch(/^port-guard/);
  for (const id of ["new-1", "new-2"])
    expect(outfit(id)).toMatch(/^port-(?!guard)/);
  const all = npcsIn(plan).map((npc) => npc.outfit);
  expect(new Set(all).size).toBe(all.length);
});
