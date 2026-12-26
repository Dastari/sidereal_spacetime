import {
  setEconomyFactors,
  economySettings,
  withEconomyFactors,
} from "@sidereal/content/economy-factors";
import { orderChoice } from "@sidereal/content/material-grades";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { stepFactory, type Plant, manualRoom, loadManual } from "./factory";
import { limitsAt, resolveWork, workChoices } from "./factory-orders";
import type { Floor } from "./factory-floor";
/** The game as it will be with every technology of ship parts open: nothing without a source or a use,
 * no way to earn from nothing, and a clear word when a better reactor gets too hot. */
import { expect, it, vi } from "vitest";
vi.mock("@sidereal/content/technology-open", () => ({ OPEN_TECHNOLOGY: 5 }));

import { FIELD_RAW_MATERIALS } from "@sidereal/content/asteroid-fields";
import { costNow, itemSources } from "@sidereal/content/item-sources";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import { PART_PLANS, PLAN_STUDY } from "@sidereal/content/part-plans";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipPart } from "@sidereal/content/ship-part-items";
import { shopOffers, STATION_SHOPS } from "@sidereal/content/station-shops";
import {
  technologyOf,
  technologyPartId,
  type Technology,
} from "@sidereal/content/technology";
import {
  economyRules,
  economyThings,
  freeMoney,
  madeByPlayers,
} from "./economy-graph";
import { shipBuildCatalogFor } from "./prefab-catalog";
import { newBuildProblem } from "./ship-build-check";

setEconomyFactors({ "setting:workshop:technology": { price: 5 } });
const things = economyThings();
const of = (id: string) => things.find((t) => t.id === id)!;

it("has a source and a use for the new materials and every better part", () => {
  expect(things.filter((t) => !t.reached).map((t) => t.id)).toEqual([]);
  expect(FIELD_RAW_MATERIALS).toContain("titanium-ore");
  expect(of("titanium-ore")).toMatchObject({
    ...{ sources: ["mined"], uses: ["titanium-sponge"], needed: true },
  });
  expect(madeByPlayers()).toContain("titanium-sponge");
  expect(itemSources({ id: "charged-crystal" })).toEqual([
    expect.objectContaining({
      ...{ kind: "made", facility: "plasma storm" },
      inputs: { "phase-quartz-lattice": 4 },
    }),
  ]);
  for (const id of ["titanium-sponge", "charged-crystal"])
    expect(of(id).uses, id).toContain("part.reactor.t5.sm");
  // The numbers of the page.
  expect(costNow("titanium-sponge")).toBeGreaterThanOrEqual(14);
  expect(costNow("titanium-sponge")).toBeLessThanOrEqual(16);
  const more = costNow("charged-crystal") - costNow("phase-quartz-lattice");
  expect(more).toBeGreaterThan(0);
  expect(more).toBeLessThanOrEqual(10);
  // What a plan costs to study can be had as well.
  expect(PART_PLANS.length).toBeGreaterThan(50);
  for (const { bill } of Object.values(PLAN_STUDY))
    for (const id of Object.keys(bill)) expect(of(id).reached, id).toBe(true);
});

it("sells a few parts of technology 2 at twice the price, and no better ones", () => {
  const offers = STATION_SHOPS.flatMap(shopOffers).flatMap((offer) => {
    const part = shipPart(offer.definitionId);
    return part ? [{ ...offer, part, technology: technologyOf(part.id) }] : [];
  });
  const better = offers.filter((o) => o.technology > 1);
  expect(better.length).toBeGreaterThan(5);
  for (const { technology, price, full, part } of better) {
    expect(technology, part.id).toBe(2);
    const plain = offers.find(
      (o) => o.part.id === part.id.replace(".t2.", "."),
    )!;
    expect(Number(price) / Number(plain.price), part.id).toBeCloseTo(2, 1);
    expect(full, part.id).toBeLessThanOrEqual(Math.ceil(plain.full / 4));
  }
  // The rest exists as items, and has to be made or found.
  const kinds = INVENTORY_DEFINITIONS.flatMap(({ id }) => shipPart(id) ?? []);
  expect(new Set(kinds.map((p) => technologyOf(p.id))).size).toBe(5);
});

it("leaves no way to earn from nothing", () => {
  expect(freeMoney(economyRules())).toEqual([]);
  for (const planId of ["keystone", "tumbe"])
    expect(freeMoney(economyRules(planId)), planId).toEqual([]);
});

it("says which radiator a better reactor needs, and takes both together", () => {
  const catalog = shipBuildCatalogFor(defaultPrefabComponentCatalog().revision),
    fitted = (change: Readonly<Record<string, Technology>>) => {
      const ship = structuredClone(WREN_PLAN);
      for (const m of ship.mounts) {
        const t = change[m.component.split(".")[0]!];
        if (t) m.component = technologyPartId(m.component, t);
      }
      return newBuildProblem(WREN_PLAN, ship, catalog);
    };
  const said = fitted({ reactor: 4 });
  expect(said).toMatch(
    /reactor.* makes \d+ kW more heat than your radiators carry away\. First put in (a radiator|radiators) of technology \d, or one more$/i,
  );
  const enough = Number(/of technology (\d)/.exec(said!)![1]) as Technology;
  expect(fitted({ reactor: 4, radiator: enough })).toBeUndefined();
  if (enough > 2)
    expect(
      fitted({ reactor: 4, radiator: (enough - 1) as Technology }),
    ).toBeDefined();
});

it("quotes a real T5 reactor, rejects changes and consumes the tooling once across loads", () => {
  const catalog = manufacturingCatalog(),
    p = catalog.get("component:reactor.t5.sm")!;
  const floor = {
    catalog,
    state: { layout: { machines: [{ id: "parts", technology: 5 }] } },
  } as unknown as Floor;
  const [work] = workChoices(p, catalog, limitsAt(floor, "parts", []));
  const chosen = orderChoice(work);
  const cap = economySettings.get("setting:workshop:technology")!;
  withEconomyFactors({ [cap.id]: { price: cap.factor(1) } }, () => {
    expect(() => resolveWork(floor, "parts", chosen, [])).toThrow();
    expect(() => resolveWork(floor, "parts", "titanium-sponge", [])).toThrow();
    expect(
      STATION_SHOPS.flatMap(shopOffers).some(
        (o) => technologyOf(o.definitionId) > 1,
      ),
    ).toBe(false);
  });
  expect(() => resolveWork(floor, "parts", p.id, [])).toThrow();
  expect(() =>
    resolveWork(floor, "parts", chosen.replace("4740", "1"), []),
  ).toThrow();
  expect(resolveWork(floor, "parts", chosen, [])).toEqual(work);
  const recipe = work.recipe!;
  expect(recipe.inputs).toMatchObject({
    "copper-cathode#G3": 4740,
    "nickel-ingot#G3": 1201,
    "charged-crystal#G3": 63,
  });
  const plant: Plant = {
    size: "sm",
    target: p.id,
    work,
    facility: recipe.facility,
    input: {},
    output: {},
  };
  for (const [id, n] of Object.entries(recipe.inputs)) {
    let left = n;
    while (left) {
      const take = Math.min(left, manualRoom(plant, recipe.inputs, id));
      expect(take).toBeGreaterThan(0);
      loadManual(plant, recipe.inputs, id, take);
      left -= take;
    }
  }
  const step = () =>
    stepFactory(catalog, { parts: plant }, [], {
      parts: { powerKj: 1e6, coolingKj: 1e6, fuelKj: 1e6 },
    });
  step();
  expect(plant.job?.escrow).toEqual(recipe.inputs);
  expect(plant.staged).toBeUndefined();
  plant.job!.remainingMs = 1000;
  step();
  step();
  expect(plant.output).toEqual({ [p.id]: 1 });
  expect(plant.job).toBeUndefined();
});
