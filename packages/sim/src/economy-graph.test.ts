import { FIELD_RAW_MATERIALS } from "@sidereal/content/asteroid-fields";
import { isContraband } from "@sidereal/content/contraband";
import {
  INVENTORY_DEFINITIONS,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import { STATION_TRADE } from "@sidereal/content/station-trade";
import { uniqueQuality } from "@sidereal/content/item-rolls";
import { materialWorth } from "@sidereal/content/item-sources";
import { blueprintOf } from "@sidereal/content/research";
import {
  isReplaced,
  shopGoods,
  shopOffers,
  STATION_SHOPS,
} from "@sidereal/content/station-shops";
import { expect, it } from "vitest";
import {
  economyRules,
  economyThings,
  type EconomyRules,
  freeMoney,
  keptProducts,
  madeByPlayers,
  NO_USE_YET,
} from "./economy-graph";

const things = economyThings();
const of = (id: string) => things.find((t) => t.id === id)!;

it("gives every thing a source and a use, all the way from rock to the end", () => {
  // New and on one of these lists? Give it a recipe, a rock or a find (`item-sources.ts`), or say what it
  // is good for (`economy-graph.ts`).
  expect(things.filter((t) => !t.reached).map((t) => t.id)).toEqual([]);
  expect(
    things
      .filter((t) => !t.needed)
      .map((t) => t.id)
      .sort(),
  ).toEqual(Object.keys(NO_USE_YET).sort());
  expect(things.length).toBeGreaterThan(1_500);
});
it("lets a player have every item but first models and duty clothes", () => {
  const made = new Set(madeByPlayers()),
    sold = new Set(
      STATION_SHOPS.flatMap(shopOffers).map((offer) => offer.definitionId),
    );
  // New and on this list? Then no shop, crate, rock or machine gives it, whatever its recipe says.
  expect(
    INVENTORY_DEFINITIONS.filter(
      (d) =>
        !made.has(d.id) &&
        !sold.has(d.id) &&
        !isReplaced(d) &&
        // Duty clothes: no shop carries them.
        (shopGoods(d) || !d.wardrobeId) &&
        !of(d.id).sources.some((kind) => kind !== "made"),
    ).map((d) => d.id),
  ).toEqual([]);
});
it("follows the chains of mining and quantum fuel", () => {
  expect(FIELD_RAW_MATERIALS.length).toBeGreaterThan(5);
  expect(of("raw-scrap")).toMatchObject({
    ...{ needed: true, uses: ["iron-ingot", "copper-cathode"] },
  });
  for (const id of FIELD_RAW_MATERIALS.filter((id) => id !== "raw-scrap"))
    expect(of(id), id).toMatchObject({ sources: ["mined"], needed: true });
  expect(of("quantum-canister")).toMatchObject({
    ...{ sources: ["made"], reached: true },
    uses: ["Fuels a jump drive"],
  });
  expect(of("phase-quartz-lattice").uses).toContain("quantum-canister");
  expect(of("phase-quartz-lattice").uses).toContain("charged-crystal");
  expect(of("charged-crystal")).toMatchObject({
    sources: ["made"],
    reached: true,
  });
  expect(madeByPlayers()).toContain("charged-crystal");
  // The six goods of ships can all be made by a player with small machines.
  for (const id of ["alloy-sheet", "metal-frame", "wire", "glass"].concat([
    "pressure-seal",
    "hull-paint",
  ]))
    expect(madeByPlayers(), id).toContain(id);
  // So can a repair drone, a small engine and a small reactor (#422): every step back to the rock
  // is a thing in the hand, and a small machine makes it.
  const step = (id: string) => {
    expect(inventoryDefinition(id), id).toBeDefined();
    const { recipe } = keptProducts().get(id)!;
    if (!recipe) return;
    expect(madeByPlayers(), id).toContain(id);
    Object.keys(recipe.inputs).forEach(step);
  };
  for (const id of ["repair-drone", "part.ion-drive.sm", "part.reactor.sm"])
    step(id);
  // And a gun, its rounds, boots, a suit chest and a pack (#1436), but not what is won, smuggled, needs a
  // blueprint, or is kept back by a faction's quartermaster.
  for (const id of [
    ...["pistol", "ammo-mag-sidearm", "ship-ammo-missile-std"],
    ...["wardrobe-basic-deck-boots", "field-pack"],
    // Food, drinks, medicine and air out of ice and carbon (#1437).
    ...["food-noodle-bowl", "drink-tea", "medkit", "medgun", "liquid-oxygen"],
    ...["liquid-hydrogen"],
  ])
    step(id);
  const made = new Set(madeByPlayers());
  const others = INVENTORY_DEFINITIONS.filter(
    (d) =>
      uniqueQuality(d.id) ||
      isContraband(d.id) ||
      blueprintOf(d.id) ||
      /-(picket|cordon|sapper)-(rare|superior)$|-(unique|security)-/.test(d.id),
  );
  expect(others.length).toBeGreaterThan(20);
  expect(others.filter((d) => made.has(d.id)).map((d) => d.id)).toEqual([]);
  // Whatever a rock can hold can be carried away.
  for (const id of FIELD_RAW_MATERIALS)
    expect(inventoryDefinition(id), id).toBeDefined();
});

const rules = economyRules();
it("leaves no way to earn from nothing, whatever is bought, made, taken apart and sold", () => {
  expect(rules.buy.size).toBeGreaterThan(500);
  expect(rules.sell.size).toBeGreaterThan(500);
  expect(rules.apart.length).toBeGreaterThan(50);
  // Ore and metal by the kilogram are among it.
  expect(rules.sell.get("iron-ore")).toBeCloseTo(0.55);
  expect(rules.sell.get("iron-ingot")).toBeLessThan(1);
  // Made goods without a use of their own for a player: at most 0.75 of their material (#1045).
  for (const id of ["liquid-hydrogen", "shield-pack"]) {
    const material = materialWorth({ id })!;
    expect(rules.sell.get(id), id).toBeGreaterThan(material / 2);
    expect(rules.sell.get(id), id).toBeLessThanOrEqual(material * 0.75);
  }
  expect(freeMoney(rules)).toEqual([]);
});
it("pays more only for goods from elsewhere, so no station alone is a way to earn (#1441)", () => {
  for (const planId of ["keystone", "tumbe"]) {
    const here = economyRules(planId),
      { lacks } = STATION_TRADE[planId]!;
    expect(freeMoney(here), planId).toEqual([]);
    for (const [id, { pays }] of Object.entries(lacks))
      expect(here.sell.get(id), id).toBeCloseTo(pays);
  }
  // Carried from one to the other these four earn, and nothing else does.
  const sell = new Map(rules.sell);
  for (const planId of ["keystone", "tumbe"])
    for (const id of Object.keys(STATION_TRADE[planId]!.lacks))
      sell.set(id, economyRules(planId).sell.get(id)!);
  expect(
    freeMoney({ ...rules, sell }).map((line) => line.split(":")[0]),
  ).toEqual(
    expect.arrayContaining([
      ...["iron-ingot", "glass"],
      ...["water-ice", "polymer-resin"],
    ]),
  );
  expect(freeMoney({ ...rules, sell })).toHaveLength(4);
});
it("finds each kind of leak", () => {
  const leak = (change: Partial<EconomyRules>) =>
    freeMoney({ ...rules, ...change }).join();
  // A shop that pays more for plates than ingots cost.
  expect(leak({ sell: new Map([["alloy-sheet", 4]]) })).toContain(
    "alloy-sheet: made for",
  );
  // A part that falls into more than it is made of.
  expect(
    leak({ apart: [{ id: "alloy-sheet", gives: { "iron-ingot": 2 } }] }),
  ).toContain("falls into");
  // A skill that gives a fifth more goods for the same metal, twice round.
  const melt = { id: "iron-ingot", output: 12, inputs: { "alloy-sheet": 10 } };
  expect(leak({ make: [...rules.make, melt] })).toContain("without end");
  // A recycler that loses nothing: scrap it, make it again, and there is more of it.
  const whole = { id: "iron-ingot", output: 12, inputs: { "raw-scrap": 7 } };
  expect(leak({ make: [...rules.make, whole] })).toContain("without end");
  // A shop that pays for the oxygen as well, which comes out beside the hydrogen.
  const air = new Map([...rules.sell, ["liquid-oxygen", 0.1]]);
  expect(leak({ sell: air })).toContain("and liquid-hydrogen: made for");
  expect(leak({ resell: [{ id: "medkit", paid: 40, gets: 41 }] })).toContain(
    "medkit: bought for",
  );
});
