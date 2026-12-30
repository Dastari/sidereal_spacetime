import { expect, test } from "vitest";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { repairPartMaterials } from "@sidereal/content/ship-materials";
import { STATION_SHOPS } from "@sidereal/content/station-shops";
import type { Bill } from "@sidereal/content/industry-core";
import type { BuildQueueStep } from "./ship-build-queue";
import { shipPart } from "@sidereal/content/ship-part-items";
import { repairOffer, replacementOf } from "./ship-repair-offer";
import { askPrice, tradedShelves } from "./station-economy";

/** Any part that a shop sells. */
const PART = shipPart(
  tradedShelves(STATION_SHOPS[0]!.planId).find((s) =>
    shipPart(s.offer.definitionId),
  )!.offer.definitionId,
)!.id;
const step = (label: string, materialBill: Bill) =>
  ({ label, materialBill }) as BuildQueueStep;
const shelf = (id: string, quantity: number) => ({
  shelf: tradedShelves(STATION_SHOPS[0]!.planId).find(
    (s) => s.offer.definitionId === id && !s.shop.faction,
  )!,
  quantity,
});
const scratch = step("scratch", { "alloy-sheet": 10 }),
  hole = step("hole", { "alloy-sheet": 10, glass: 2 }),
  engine = step("engine", { "metal-frame": 50 });
const work = [scratch, hole, engine];
const broken = (s: BuildQueueStep) => s !== scratch;
const shelves = [
  shelf("alloy-sheet", 15),
  shelf("glass", 5),
  shelf("metal-frame", 40),
];
const names = (offer: ReturnType<typeof repairOffer>) =>
  offer.steps.map((s) => s.label);

test("short shelves: what is broken comes first, a piece is mended whole or not at all", () => {
  const offer = repairOffer(work, {
    broken,
    own: {},
    shelves,
    credits: Infinity,
  });
  expect(names(offer)).toEqual(["hole"]);
  expect(offer.excluded).toEqual([
    { step: engine, missing: ["metal-frame"] },
    { step: scratch, missing: ["alloy-sheet"] },
  ]);
  expect(offer.short).toEqual(["alloy-sheet", "metal-frame"]);
  expect(
    offer.bought.map((b) => [b.shelf.offer.definitionId, b.quantity]),
  ).toEqual(
    expect.arrayContaining([
      ["alloy-sheet", 10],
      ["glass", 2],
    ]),
  );
  // An almost empty shelf asks more than a full one, never less than the plain price.
  expect(offer.credits).toBeGreaterThan(12 * 4);
});

test("a lost part is replaced by a finished one when the metal for it is short", () => {
  const thruster = {
    ...step("thruster", { "iron-ingot": 900 }),
    repair: { kind: "component", componentId: PART },
  } as BuildQueueStep;
  const terms = { own: {}, credits: Infinity };
  const metal = shelf("iron-ingot", 100),
    part = shelf(replacementOf(thruster)!, 1);
  const bought = (lost: boolean) =>
    repairOffer([thruster], {
      ...{ ...terms, broken: () => lost },
      shelves: [metal, part],
    });
  expect(bought(true)).toMatchObject({
    credits: askPrice(part.shelf, 1),
    required: { [part.shelf.offer.definitionId]: 1 },
    short: [],
  });
  // A scratch is no reason to throw a part away.
  expect(bought(false)).toMatchObject({ steps: [], short: ["iron-ingot"] });
});

test("own material is used first and costs nothing", () => {
  const offer = repairOffer(work, {
    broken,
    own: { "alloy-sheet": 5, "metal-frame": 50, glass: 2 },
    shelves,
    credits: 0,
  });
  // The engine is free, the rest needs money.
  expect(names(offer)).toEqual(["engine"]);
  expect(offer).toMatchObject({ credits: 0, bought: [], poor: true });
  expect(offer.excluded).toEqual([
    { step: hole, missing: [] },
    { step: scratch, missing: [] },
  ]);
  const all = repairOffer(work, {
    broken,
    own: { "alloy-sheet": 5, "metal-frame": 50, glass: 2 },
    shelves,
    credits: 1000,
  });
  expect(names(all)).toEqual(["scratch", "hole", "engine"]);
  expect(all.bought).toMatchObject([{ quantity: 15 }]);
  expect(all.required).toEqual({
    "alloy-sheet": 20,
    glass: 2,
    "metal-frame": 50,
  });
});

test("a skipped expensive job leaves material for a different job in the actual quote", () => {
  const terms = {
    broken,
    own: {},
    shelves: [shelf("alloy-sheet", 10), shelf("glass", 2)],
  };
  const cheaper = repairOffer([scratch], { ...terms, credits: Infinity });
  const now = repairOffer([hole, scratch], {
    ...terms,
    credits: cheaper.credits,
  });
  expect(names(now)).toEqual(["scratch"]);
  expect(now.excluded).toEqual([{ step: hole, missing: [] }]);
  expect(
    repairOffer([hole, scratch], { ...terms, credits: Infinity }).excluded,
  ).toEqual([{ step: scratch, missing: ["alloy-sheet"] }]);
});

test("a damaged LG reactor may need more copper than a normal full Keystone shelf", () => {
  const id = "reactor.lg",
    spec = defaultPrefabComponentCatalog().get(id)!;
  const full = repairPartMaterials(id, spec.massKg);
  const bill = Object.fromEntries(
    Object.entries(full).map(([id, n]) => [id, Math.ceil(n * 0.75)]),
  );
  const reactor = step(spec.label, bill);
  const terms = {
    broken: () => false,
    credits: Infinity,
    shelves: tradedShelves(KEYSTONE_PLAN.id)
      .filter(
        ({ shop, offer }) =>
          !shop.faction &&
          offer.quality === "common" &&
          offer.definitionId in bill,
      )
      .map((shelf) => ({ shelf, quantity: shelf.offer.full })),
  };
  expect(bill["copper-cathode"]).toBe(1425);
  expect(
    repairOffer([reactor, reactor], { ...terms, own: {} }).excluded,
  ).toEqual(Array(2).fill({ step: reactor, missing: ["copper-cathode"] }));
  expect(
    repairOffer([reactor], { ...terms, own: { "copper-cathode": 445 } })
      .excluded,
  ).toEqual([]);
});
