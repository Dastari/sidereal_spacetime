import { expect, it } from "vitest";
import { STATION_SHOPS } from "./station-shops";
import {
  NPC_MANNERS,
  hearPeople,
  isSourcedName,
  type NpcManner,
  type NpcReaction,
  npcIn,
  npcProfile,
  npcsOf,
  postNpc,
  servesShop,
  shopNpc,
} from "./npcs";
import { STATION_PLANS } from "./station-plan";
import { STATION_POSTS } from "./station-posts";
import PEOPLE from "./people-names.json";
import {
  NPC_OCCASIONS,
  NPC_REMARKS,
  npcRemark,
  readNpcRemarks,
} from "./npc-remarks";
import { shopKeeperLook } from "./station-shop-keepers";

const all = STATION_PLANS.flatMap(({ id }) => npcsOf(id)),
  everybody = all.filter(({ trade }) => servesShop(trade)),
  posted = all.filter(({ trade }) => !servesShop(trade));

it("gives every shop one person with a name of their own and the known look", () => {
  expect(everybody).toHaveLength(STATION_SHOPS.length);
  expect(new Set(everybody.map((n) => n.id)).size).toBe(everybody.length);
  expect(new Set(everybody.map((n) => n.name)).size).toBe(everybody.length);
  for (const shop of STATION_SHOPS)
    expect(shopNpc(shop, { id: shop.planId })!.look).toEqual(
      shopKeeperLook(shop.id, shop.fitout),
    );
  for (const manner of NPC_MANNERS)
    expect(everybody.some((n) => n.manner === manner)).toBe(true);
});

it("takes names and looks from a published plan, for this plan only", () => {
  const [post, mate] = STATION_POSTS,
    plan = {
      id: "keystone",
      people: {
        posts: [{ ...post!, name: "Emma Nyman" }],
        keepers: [{ shopId: "general", name: "Liam Devi", clothes: "blue" }],
      },
    };
  expect(postNpc(post!, plan)!.name).toBe("Emma Nyman");
  expect(postNpc(mate!, plan)).toBeUndefined();
  const keeper = npcIn(plan, "keystone.general")!;
  expect(keeper).toMatchObject({ name: "Liam Devi", manner: "grumpy" });
  expect(keeper.look.equippedComponents.uniform).toBe("blue");
  expect(npcProfile("keystone.general")!.name).toBe("Oliver Shevchuk");
  // The browser asks by id alone, once it has the plan.
  hearPeople(plan);
  expect(npcProfile("keystone.general")!.name).toBe("Liam Devi");
  hearPeople({ id: "keystone" });
  expect(npcProfile("keystone.general")!.name).toBe("Oliver Shevchuk");
  expect(isSourcedName("Emma Nyman")).toBe(true);
  expect(isSourcedName("Emma Stardust")).toBe(false);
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
    all.map(({ id }) => id).sort(),
  );
  for (const { name, look } of all) {
    const [given, family] = name.split(" ") as [string, string],
      from = (first[look.bodyType] as Record<string, string>)[given];
    expect(from, name).toBeDefined();
    expect(lands[family], name).toBeDefined();
    expect(lands[family], name).not.toBe(from);
  }
  for (const i of [0, 1])
    expect(new Set(all.map(({ name }) => name.split(" ")[i])).size).toBe(
      all.length,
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

it("nobody who is friendly to players grumbles at them, and nobody wary is sweet", () => {
  const words = (manner: NpcManner, reaction: NpcReaction) =>
    everybody.flatMap((npc) =>
      Array.from({ length: 60 }, (_, i) =>
        npcRemark({ ...npc, manner, reaction }, "greet", i * 20_000)!,
      ).flatMap((r) => r.manners ?? []),
    );
  expect(new Set(words("grumpy", "friendly"))).toEqual(new Set(["gentle"]));
  expect(words("cheerful", "wary")).toContain("grumpy");
  expect(words("cheerful", "wary")).not.toContain("cheerful");
});

it("asks nobody in where there is no room, and claims nothing about the player", () => {
  const kiosk = {
      ...everybody.find((n) => !n.indoors)!,
      manner: "cheerful" as const,
    },
    said = (npc: typeof kiosk, on: "greet" | "leave") =>
      new Set(
        Array.from(
          { length: 400 },
          (_, i) => npcRemark(npc, on, i * 20_000)!.text,
        ),
      );
  expect(said({ ...kiosk, indoors: true }, "greet")).toContain(
    "Hello there! Come in, come in.",
  );
  expect([...said(kiosk, "greet")].join()).not.toMatch(/come in/i);
  // What a passer-by cannot know: clothes, looks, weapons, the state of a suit.
  for (const { id, on, text } of NPC_REMARKS)
    if (on !== "buy")
      expect(text, id).not.toMatch(
        /you look|you have the|your (jacket|suit|weapon|gun)|you bought/i,
      );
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

it("has somebody with a role, clothes and words of their own at every post", () => {
  expect(posted).toHaveLength(STATION_POSTS.length);
  expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
  const generic = new Set(
    NPC_REMARKS.filter((r) => !r.trades).map(({ id }) => id),
  );
  for (const post of STATION_POSTS) {
    const npc = postNpc(post, { id: post.planId })!;
    expect(npc).toMatchObject({ role: post.role, trade: post.trade });
    expect(npc.look.bodyType).toBe(post.bodyType);
    for (const on of ["greet", "browse", "leave", "idle"] as const)
      for (let i = 0; i < 40; i++) {
        const said = npcRemark(npc, on, i * 20_000)!;
        // They sell nothing, so they do not talk like a shop.
        expect(generic, said.id).not.toContain(said.id);
      }
    expect(npcRemark(npc, "buy", 0)).toBeUndefined();
    if (post.mate) {
      const mate = STATION_POSTS.find(
        (p) => p.id === post.mate && p.planId === post.planId,
      )!;
      expect(mate.mate).toBe(post.id);
      expect(mate.trade).toBe(post.trade);
    }
  }
});
