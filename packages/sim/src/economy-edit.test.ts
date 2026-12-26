import {
  LINE_MATERIALS_PER_M,
  STRUCTURE_MATERIALS,
} from "@sidereal/content/ship-materials";
import { craneMaterials } from "@sidereal/content/gantry-materials";
import { HOLD_CRANE } from "@sidereal/content/gantry";
import { keptProducts } from "./economy-graph";
import { reactorPreview } from "./economy-edit";
import {
  setEconomyFactors,
  withEconomyFactors,
  type EconomyFactors,
} from "@sidereal/content/economy-factors";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { materialWorth } from "@sidereal/content/item-sources";
import { chitPrice, startingCredits } from "@sidereal/content/currencies";
import { WATCH_FARES } from "@sidereal/content/jump-gates";
import { STATION_JOBS } from "@sidereal/content/station-jobs";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { afterEach, expect, it } from "vitest";
import {
  applyEconomyEdits,
  economyFaults,
  economyGoods,
  economyLines,
  economyMoves,
  goodPrice,
  goodShelf,
  readEconomyEdits,
  shelfAsks,
  shelfPays,
  shelvesOf,
  type EconomyEdit,
} from "./economy-edit";
import { gateFare } from "./jump-gate";
import { askPrice, payPrice, planShelves } from "./station-economy";
import { jobPay } from "./station-jobs";

afterEach(() => setEconomyFactors({}));
const after = (...edits: EconomyEdit[]) => applyEconomyEdits({}, edits);
/** An ordinary good that a station sells, dear enough that a tenth shows. */
const ware = planShelves(KEYSTONE_PLAN.id).find(
  ({ kind, offer, shop }) =>
    kind === "ordinary" && !shop.faction && offer.price >= 100,
)!.offer.definitionId;
const shelf = () => shelvesOf(KEYSTONE_PLAN.id, ware)[0]!;

it("moves the base, and the shelf goes on moving the price on top of it", () => {
  const { full, price } = shelf().offer,
    was = [0, full, full * 2].map((n) => askPrice(shelf(), n));
  const dearer = after({ of: { good: ware }, field: "price", to: 2 });
  withEconomyFactors(dearer, () => {
    expect(shelf().offer.price / price).toBeCloseTo(2, 1);
    const now = [0, full, full * 2].map((n) => askPrice(shelf(), n));
    now.forEach((n, i) => expect(n / was[i]!).toBeCloseTo(2, 1));
  });
  const fuller = after({ of: { good: ware }, field: "stock", to: 2 });
  withEconomyFactors(fuller, () => {
    expect(shelf().offer.full).toBe(full * 2);
    expect(askPrice(shelf(), full * 2)).toBe(price);
  });
  // Nothing of a question stays.
  expect(shelf().offer.price).toBe(price);
});
it("never pays more than the rule allows, however strongly a good reacts", () => {
  for (const to of [0, 1, 3])
    withEconomyFactors(after({ of: { all: true }, field: "swing", to }), () => {
      const { offer } = shelf();
      for (const quantity of [0, offer.full / 2, offer.full, offer.full * 2]) {
        const of = { quantity, full: offer.full, swing: offer.swing };
        expect(Number(payPrice(10_000n, of))).toBeLessThanOrEqual(5_500);
        expect(askPrice(shelf(), quantity)).toBeGreaterThan(
          Number(payPrice(BigInt(offer.price), of)),
        );
      }
      if (!to) expect(askPrice(shelf(), 0)).toBe(offer.price);
    });
});
it("changes one, a class or everything, and says each move so that it can be taken back", () => {
  const { class: kind } = economyGoods().get(ware)!;
  const next = after(
    { of: { all: true }, field: "price", times: 1.1 },
    { of: { class: kind }, field: "price", times: 2 },
    { of: { good: ware }, field: "price", to: 1 },
  );
  expect(next[ware]).toBeUndefined();
  const moves = economyMoves({}, next);
  // Pay and fees are changed on their own.
  const goods = [...economyGoods().values()].filter((g) => g.class !== "sums");
  expect(Object.keys(moves)).toHaveLength(goods.length - 1);
  const other = [...economyGoods().values()].find(
    (g) => g.class === kind && g.id !== ware,
  )!;
  expect(moves[other.id]).toEqual({ price: [1, 2.2] });
  const lines = economyLines({}, next);
  expect(lines[0]).toMatch(/goods change$/);
  expect(lines.at(-1)).toMatch(/stay the same in whole credits$/);
  const back = Object.entries(moves).map(([good, { price }]): EconomyEdit => ({
    ...{ of: { good }, field: "price", to: price![0] },
  }));
  expect(applyEconomyEdits(next, back)).toEqual({});
});
it("refuses what makes money out of nothing, and asks about what is only unwise", () => {
  const made = [...economyGoods().keys()].find((id) => {
    const d = inventoryDefinition(id);
    return d && goodShelf(id)?.offer.price && (materialWorth(d) ?? 0) > 5;
  })!;
  const cheap = economyFaults(
    {},
    after({ of: { good: made }, field: "price", to: 0.05 }),
    [],
  );
  expect([...cheap.refused, ...cheap.warnings].join()).toMatch(
    economyGoods().get(made)!.name,
  );
  // Everything made dearer while its material stays as it is: buy the material, sell the thing.
  const metals = after({ of: { class: "metal" }, field: "price", to: 0.05 });
  expect(economyFaults({}, metals, []).refused.join()).toMatch(
    "makes money out of nothing",
  );
  // What is wrong already does not stand in the way of putting it right.
  expect(economyFaults(metals, {}, []).refused).toEqual([]);
  // The same step for everything keeps every rule. If not, something has a price that is not in
  // `economyGoods`, or one that does not follow its factor.
  for (const times of [0.5, 1.2, 3])
    expect(
      economyFaults({}, after({ of: { all: true }, field: "price", times }), [])
        .refused,
    ).toEqual([]);
}, 30_000);
it("believes nothing that a client says", () => {
  const edit = { of: { good: ware }, field: "price", to: 2 };
  expect(readEconomyEdits([{ ...edit, extra: 1 }])).toEqual([edit]);
  for (const bad of [
    [],
    [{ ...edit, field: "magic" }],
    [{ ...edit, of: { good: "nothing" } }],
    [{ ...edit, to: -1 }],
    [{ ...edit, to: "2" }],
  ])
    expect(() => readEconomyEdits(bad)).toThrow();
  const far: EconomyFactors = after({
    of: { good: ware },
    field: "price",
    to: 900,
  });
  expect(far[ware]!.price).toBe(20);
  expect(goodPrice(ware)).toBeGreaterThan(0);
});
it("says the prices that the shops use", () => {
  const at = (planId: string, id: string) => shelvesOf(planId, id)[0]!;
  // Keystone lacks ice and pays the most for the first kilogram; it does not sell any.
  expect(shelfPays(at("keystone", "water-ice"), 0)).toBeCloseTo(3.6);
  expect(
    shelfAsks(at("tumbe", "iron-ingot"), at("tumbe", "iron-ingot").offer.full),
  ).toBe(7);
  const { offer } = shelf();
  expect(shelfAsks(shelf(), 0)).toBe(askPrice(shelf(), 0));
  expect(shelfPays(shelf(), offer.full) ?? 0).toBeLessThan(offer.price * 0.55);
});

it("changes pay and fees on their own, and asks before somebody gets much more", () => {
  const [job] = STATION_JOBS,
    pay = `sum:${job!.id}:credits`,
    of = (good: string, to: number) =>
      ({ of: { good }, field: "price", to }) as const,
    next = after(
      of(pay, 1.5),
      of("sum:chit", 2),
      of("sum:gate-fare", 0.5),
      of("sum:new-character", 2),
    ),
    before = chitPrice(1_000);
  withEconomyFactors(next, () => {
    expect(goodPrice(pay)).toBe(job!.pay.credits * 1.5);
    expect(jobPay(job!, 0n).credits).toBe(BigInt(job!.pay.credits * 1.5));
    expect(chitPrice(1_000)).toBe(before / 2);
    expect(startingCredits()).toBe(1_000);
    const fare = (size: "S" | "M" | "L") =>
      gateFare(WATCH_FARES, size, "somewhere", 1e6).fare;
    expect([fare("S"), fare("M"), fare("L")]).toEqual([0, 50, 150]);
  });
  expect(economyFaults({}, next, [])).toEqual({ refused: [], warnings: [] });
  expect(economyFaults({}, after(of(pay, 3)), []).warnings.join()).toMatch(
    `Pay, patrol around the station: ${job!.pay.credits * 3} credits`,
  );
  // All goods a tenth dearer is no rise in pay, and a sum has no shelf.
  const all = after({ of: { all: true }, field: "price", times: 1.1 });
  expect(all[pay]).toBeUndefined();
  expect(after({ of: { class: "sums" }, field: "stock", to: 2 })).toEqual({});
});

it("checks candidate recipes for mass and money loops, then drops the trial", () => {
  const change = (id: string, to: number) =>
    after({ of: { good: "setting:" + id }, field: "price", to });
  const recipe = keptProducts().get("iron-ingot")!;
  expect(recipe.recipe).toMatchObject({
    output: 8,
    seconds: 8,
    inputs: { "iron-ore": 10 },
    waste: { slag: 2 },
  });
  expect(
    economyFaults({}, change("make:iron-ingot:output", 2), []).refused.join(),
  ).toContain("kg");
  const fast = change("make:iron-ingot:seconds", 0.5);
  withEconomyFactors(fast, () =>
    expect(recipe.recipe).toMatchObject({ seconds: 4, energyKj: 240 }),
  );
  expect(recipe.recipe!.seconds).toBe(8);
  const reactor = reactorPreview({});
  expect(reactor.kg).toBeGreaterThanOrEqual(600);
  expect(reactorPreview(change("patrol-wait", 2)).hours).toBeCloseTo(
    reactor.hours * 2,
    1,
  );
});

it("reweighs structure without inflating it and restores line and crane bills with the snapshot", () => {
  const edit = (id: string, to: number) =>
    ({ of: { good: "setting:" + id }, field: "price", to }) as const;
  const floor = () => STRUCTURE_MATERIALS.floor(100);
  const frame = () => craneMaterials(HOLD_CRANE)["metal-frame"]!;
  const frames = frame();
  expect(floor()).toEqual({ "alloy-sheet": 46, "metal-frame": 30 });
  withEconomyFactors(
    after(
      edit("structure-floor:metal-frame", 1.5),
      edit("service-data:wire", 2),
      edit("crane-" + HOLD_CRANE.kind + ":metal-frame", 2),
    ),
    () => {
      expect(floor()).toEqual({ "alloy-sheet": 38, "metal-frame": 38 });
      expect(LINE_MATERIALS_PER_M.data.wire).toBe(1);
      expect(frame()).toBeGreaterThan(frames);
    },
  );
  expect(frame()).toBe(frames);
  expect(LINE_MATERIALS_PER_M.data.wire).toBe(0.5);
  for (const [id, to, message] of [
    ["quality-price:rare", 3, "quality"],
    ["workshop:input", 0.2, "waste"],
    ["workshop:factor3", 0.25, "technology"],
  ] as const)
    expect(economyFaults({}, after(edit(id, to)), []).refused.join()).toContain(
      message,
    );
});
