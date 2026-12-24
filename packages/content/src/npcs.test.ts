import { expect, it } from "vitest";
import { STATION_SHOPS } from "./station-shops";
import { NPC_MANNERS, npcProfile, npcsOf, shopNpc } from "./npcs";
import PEOPLE from "./people-names.json";
import {
  NPC_OCCASIONS,
  NPC_REMARKS,
  npcRemark,
  readNpcRemarks,
} from "./npc-remarks";
import { shopKeeperLook } from "./station-shop-keepers";

const everybody = npcsOf("keystone");

it("gives every shop one person with a name of their own and the known look", () => {
  expect(everybody).toHaveLength(STATION_SHOPS.length);
  expect(new Set(everybody.map((n) => n.id)).size).toBe(everybody.length);
  expect(new Set(everybody.map((n) => n.name)).size).toBe(everybody.length);
  for (const shop of STATION_SHOPS)
    expect(shopNpc(shop)!.look).toEqual(shopKeeperLook(shop.id, shop.fitout));
  for (const manner of NPC_MANNERS)
    expect(everybody.some((n) => n.manner === manner)).toBe(true);
});

it("keeps people who they are", () => {
  // Players remember them: a change here renames somebody they know.
  expect(npcProfile("keystone.general")).toMatchObject({
    name: "Oliver Shevchuk",
    role: "Shopkeeper",
    manner: "grumpy",
  });
  expect(npcProfile("keystone.weapons")).toMatchObject({
    name: "Aisha Masuda",
    role: "Armourer",
    manner: "cheerful",
  });
});

it("takes every name from the sourced lists, one from each of two countries", () => {
  const first = { male: PEOPLE.male, female: PEOPLE.female },
    lands: Record<string, string> = PEOPLE.last;
  expect(Object.keys(PEOPLE.posts).sort()).toEqual(
    everybody.map(({ id }) => id).sort(),
  );
  for (const { name, look } of everybody) {
    const [given, family] = name.split(" ") as [string, string],
      from = (first[look.bodyType] as Record<string, string>)[given];
    expect(from, name).toBeDefined();
    expect(lands[family], name).toBeDefined();
    expect(lands[family], name).not.toBe(from);
  }
  for (const i of [0, 1])
    expect(new Set(everybody.map(({ name }) => name.split(" ")[i])).size).toBe(
      everybody.length,
    );
});

it("has something to say for everybody on every occasion, and not only one thing", () => {
  for (const npc of everybody)
    for (const on of NPC_OCCASIONS) {
      const first = npcRemark(npc, on, 0)!;
      expect(first, `${npc.id} ${on}`).toBeDefined();
      expect(npcRemark(npc, on, 0, [first.id])!.id).not.toBe(first.id);
    }
});

it("says the same to all who hear it at the same time", () => {
  const npc = everybody[0]!;
  expect(npcRemark(npc, "greet", 40_100)).toBe(npcRemark(npc, "greet", 59_900));
  const said = new Set(
    Array.from(
      { length: 30 },
      (_, i) => npcRemark(npc, "greet", i * 20_000)!.id,
    ),
  );
  expect(said.size).toBeGreaterThan(2);
});

it("leaves lines with conditions to the ones who know them", () => {
  const npc = everybody[0]!;
  expect(
    npcRemark(
      npc,
      "greet",
      0,
      [],
      [{ id: "a", on: "greet", text: "Drop it.", when: { drawn: true } }],
    ),
  ).toBeUndefined();
});

it("keeps to its people what is only true at their place (#917)", () => {
  const line = {
    id: "a",
    on: "browse",
    text: "In the Ship Hall.",
    npcs: ["keystone.power"],
  } as const;
  const says = (id: string) =>
    npcRemark(npcProfile(id)!, "browse", 0, [], [line]);
  expect(says("keystone.power")).toBe(line);
  expect(says("keystone.ship-hall")).toBeUndefined();
  expect(() =>
    readNpcRemarks({ remarks: [{ ...line, npcs: ["keystone.nobody"] }] }),
  ).toThrow(/nobody we know/);
});

it("refuses a line that nobody could say, by name", () => {
  const read = (row: object) => () => readNpcRemarks({ remarks: [row] });
  expect(read({ id: "a", on: "greet", text: "Hi." })).not.toThrow();
  expect(read({ id: "a", on: "party", text: "Hi." })).toThrow(/a: unknown/);
  expect(read({ id: "a", on: "greet", text: "x".repeat(81) })).toThrow(/a: 1/);
  expect(
    read({ id: "a", on: "greet", text: "Hi.", manners: ["furious"] }),
  ).toThrow(/furious/);
  expect(() =>
    readNpcRemarks({ remarks: [NPC_REMARKS[0], NPC_REMARKS[0]] }),
  ).toThrow(/of its own/);
});
