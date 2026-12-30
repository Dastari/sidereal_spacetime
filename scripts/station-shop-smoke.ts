/**
 * Station shops (#490) over a real websocket: a tester walks to a kiosk on the
 * Wharf, takes test credits and buys. The wallet, bag and shelf move together,
 * and no order is served twice, at an old price, or away from the counter.
 */
import assert from "node:assert/strict";
import { OPENING_STOCK } from "../packages/content/src/economy-private";
import { KEYSTONE_PLAN } from "../packages/content/src/station-plan";
import { shopLayout } from "../packages/content/src/station-shop-layout";
import { shopOffers, stationShop } from "../packages/content/src/station-shops";
import { waitUntil } from "./smoke-wait";
import { tables } from "../packages/net/src/generated";
import {
  openingAmount,
  planShelves,
} from "../packages/sim/src/station-economy";
import { wingToStation } from "../packages/sim/src/station-structure";
import type { StationPlayer } from "./station-smoke";
import { STARTING_CREDITS } from "../packages/content/src/currencies";
import { KEYSTONE_FURNISH } from "../packages/content/src/station-furnish";
const KEYSTONE = { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH };

export async function stationShopSmoke(
  p: StationPlayer,
  wait: (fn: () => boolean, message: string) => Promise<void>,
) {
  const { c } = p;
  let applied = false;
  c.subscriptionBuilder()
    .onApplied(() => (applied = true))
    .subscribe([
      tables.visibleStationShops,
      tables.visibleShopShelves,
      tables.visibleStationDeliveries,
      tables.ownRepairOffer,
      tables.ownStationRepairOffer,
      tables.ownStationRepairReport,
      tables.ownResaleOffers,
      tables.ownBulkOffers,
      tables.ownCharacterWallet,
      tables.ownInventoryState,
      tables.ownInventoryItems,
      tables.ownCurrencies,
      tables.ownCurrencyChanges,
      tables.ownJobs,
    ]);
  await wait(() => applied, "shop views");
  // Fresh character, no repair orders. Both generations of clients can subscribe.
  assert.deepEqual([...c.db.ownStationRepairReport.iter()], []);
  assert.deepEqual(
    [...c.db.ownStationRepairOffer.iter()].map(({ shipId }) => shipId),
    [...c.db.ownRepairOffer.iter()].map(({ shipId }) => shipId),
  );
  const shop = stationShop("kiosk-2")!;
  const layout = shopLayout(KEYSTONE, shop)!;
  const wing = KEYSTONE_PLAN.wings.find((w) => w.id === layout.wing)!;
  const desk = wingToStation(wing, layout.desks[0]!.at);
  /** One credit for goods this kiosk does not sell. */
  const price = (id: string) =>
    BigInt(shopOffers(shop).find((o) => o.definitionId === id)?.price ?? 1);
  const credits = () => [...c.db.ownCharacterWallet.iter()][0]!.credits;
  const carried = (id: string) =>
    [...c.db.ownInventoryItems.iter()]
      .filter((i) => i.definitionId === id)
      .reduce((n, i) => n + i.quantity, 0);
  let n = 0;
  const run = `shop-smoke-${Date.now()}`;
  const order = (definitionId: string, over = {}) => ({
    shopId: shop.id,
    definitionId,
    quality: "common",
    quantity: 1,
    expectedUnitPrice: price(definitionId),
    expectedRevision: [...c.db.ownInventoryState.iter()][0]!.revision,
    operationId: `${run}-${++n}`,
    ...over,
  });

  await wait(
    () => [...c.db.visibleStationShops.iter()].some((s) => s.testCredits),
    "a tester is offered test credits",
  );
  await assert.rejects(c.reducers.buyShopItem(order("medkit")), /counter/);
  await p.walkTo([
    [p.at()[0], desk[1]],
    [desk[0], desk[1]],
  ]);
  // Keep the subscription through departure (stationStateLeakSmoke).
  // Newly placed stations get their first dispatches on the next minute tick.
  await waitUntil(
    () => c.db.visibleStationDeliveries.count() > 0n,
    "shop dispatch reports",
    80_000,
  );
  const here = new Set(
    [...c.db.visibleStationShops.iter()].map((s) => s.shopId),
  );
  for (const delivery of c.db.visibleStationDeliveries.iter())
    for (const [id] of JSON.parse(delivery.short || "[]"))
      assert.ok(here.has(id), "no shortages from other rooms");
  // What a new character begins with is not enough for this many.
  const begins = BigInt(STARTING_CREDITS),
    tooMany = Number(begins / price("medkit")) + 1;
  assert.equal(credits(), begins);
  await assert.rejects(
    c.reducers.buyShopItem(order("medkit", { quantity: tooMany })),
    /credits/i,
  );
  await c.reducers.claimTestAllowance({ operationId: `${run}-allowance` });
  // It fills the wallet up to this, whatever was in it.
  const purse = 25_000n;
  await wait(() => credits() === purse, "test credits");

  const medkits = carried("medkit");
  const onShelf = () =>
    [...c.db.visibleShopShelves.iter()].find(
      (s) => s.shopId === shop.id && s.definitionId === "medkit",
    )?.quantity;
  // A new station gets its shelves within a minute, or with the first sale.
  const before =
    onShelf() ??
    openingAmount(
      [...c.db.ownStationVisit.iter()][0]!.stationId,
      planShelves(shop.planId).find(
        (s) => s.shop.id === shop.id && s.offer.definitionId === "medkit",
      )!,
      OPENING_STOCK,
    );
  const first = order("medkit");
  await c.reducers.buyShopItem(first);
  await wait(
    () => credits() === purse - price("medkit"),
    "the wallet goes down",
  );
  await wait(() => carried("medkit") === medkits + 1, "the medkit is carried");
  await wait(() => onShelf() === before - 1, "the shelf went down");
  // The same order sent again is the same sale.
  await c.reducers.buyShopItem(first);
  await assert.rejects(
    c.reducers.buyShopItem(
      order("medkit", { expectedUnitPrice: price("medkit") - 1n }),
    ),
    /price/i,
  );
  await assert.rejects(
    c.reducers.buyShopItem(order("medkit", { quantity: 0 })),
  );
  await assert.rejects(c.reducers.buyShopItem(order("rifle")));
  const drink = order("drink-water");
  await c.reducers.buyShopItem(drink);
  const spent = price("medkit") + price("drink-water");
  await wait(() => credits() === purse - spent, "the drink is paid once");
  // Each change is written down once, with what was paid.
  await wait(
    () => [...c.db.ownCurrencyChanges.iter()].length === 4,
    "the record of the wallet",
  );
  assert.deepEqual(
    [...c.db.ownCurrencyChanges.iter()]
      .sort((a, b) => Number(a.createdMicros - b.createdMicros))
      .map((r) => [r.currency, r.reason, r.delta]),
    [
      ["credits", "new-character", begins],
      ["credits", "test-allowance", purse - begins],
      ["credits", "shop-buy", -price("medkit")],
      ["credits", "shop-buy", -price("drink-water")],
    ],
  );
  // Ore is bought at the counter that takes it, and only what is there.
  assert.equal(c.db.ownBulkOffers.count(), 0n);
  await assert.rejects(
    c.reducers.sellBulkGoods({
      shopId: "hull-and-paint",
      definitionId: "iron-ore",
      quantity: 10,
      expectedCredits: 1n,
      operationId: `${run}-ore`,
    }),
    /counter/,
  );
  // A patrol is handed out and paid at its own counter only, and nobody grants themselves money.
  const job = { jobId: "patrol-federation", operationId: `${run}-job` };
  await assert.rejects(c.reducers.takeStationJob(job), /counter/);
  await assert.rejects(c.reducers.claimStationJob(job), /counter/);
  await assert.rejects(
    c.reducers.dropStationJob({ jobId: job.jobId }),
    /no such job/,
  );
  await assert.rejects(
    c.reducers.operatorGrantCurrency({
      operationId: `${run}-grant`,
      characterId: "me",
      currency: "chits:federation",
      amount: 5n,
    }),
  );
  assert.equal(c.db.ownJobs.count(), 0n);
  assert.equal(c.db.ownCurrencies.count(), 0n);
  assert.equal(carried("medkit"), medkits + 1);
  assert.equal(carried("drink-water"), 1);
  return { spent: Number(spent), servedOnce: true };
}
