import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
vi.mock("./auth", () => ({ requireGame: () => {}, canReadGame: () => true }));
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationSections } from "@sidereal/sim/station-sections";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { shopOffers, stationShop } from "@sidereal/content/station-shops";
import { planShelves } from "@sidereal/sim/station-economy";
import { wingToStation } from "@sidereal/sim/station-structure";
import { issuePersonalKit } from "./personal-kit";
import {
  itemDefinitionTestTables,
  lifecycleTestTables,
} from "./lifecycle-test-tables";
import { gridCorner, WREN_PLAN_JSON } from "./grid-storage-test-fixture";
import { bringShipParts } from "./ship-build";
import {
  bulkDelivery,
  buyBulkGoods,
  ownBulkOffers,
  sellBulkGoods,
} from "./bulk-sale";
import { ownCargoResaleOffers, sellShipCargo } from "./ship-cargo-sale";
import { ownStationFreight } from "./station-freight";
import {
  buyShopItem,
  chooseStationShip,
  shopDelivery,
  claimTestAllowance,
  loadStationFreight,
  storeStationFreight,
  ownResaleOffers,
  sellShopItem,
  setStationShopOpen,
  visibleShopShelves,
  visibleStationShops,
} from "./station-shops";
import { fitSilencer } from "./silencers";
import { SECOND_HAND } from "@sidereal/content/economy-private";
import { buySecondHand, visibleSecondHand } from "./second-hand";
import { moveStock, setUpShelves, shopPurse } from "./station-economy";
import {
  deliverStationOrder,
  orderPeople,
  stepStationOrders,
  takeStationOrder,
  visibleStationOrders,
} from "./station-orders";
import { abandonQuest, ownQuests } from "./rules/quests";
import { ownStationWork } from "./rules/work";
import { bulkOffers } from "@sidereal/sim/station-shops";
import { changeMoney } from "./wallet";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
const KEYSTONE = { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH };

function table(primary: string, indexes: Record<string, string> = {}) {
  const rows = new Map<string, any>();
  const t: any = {
    rows,
    iter: () => [...rows.values()],
    insert: (r: any) => {
      if (rows.has(r[primary])) throw Error("duplicate " + r[primary]);
      rows.set(r[primary], { ...r });
      return r;
    },
    [primary]: {
      // As the database does: null, not undefined.
      find: (id: string) => rows.get(id) ?? null,
      update: (r: any) => rows.set(r[primary], { ...r }),
      delete: (id: string) => rows.delete(id),
    },
  };
  for (const [name, column] of Object.entries(indexes))
    t[name] = {
      filter: (v: any) =>
        [...rows.values()].filter((r) =>
          v?.isEqual
            ? v.isEqual(r[column])
            : v?.to
              ? r[column] > v.from.value && r[column] <= v.to.value
              : r[column] === v,
        ),
    };
  return t;
}
const owner = Identity.fromString("1".repeat(64));
const MINUTE = 60_000_000n;
const weapons = stationShop("weapons")!;
const priceOf = (id: string) =>
  shopOffers(weapons).find((o) => o.definitionId === id)!.price;

function fixture() {
  const mine = { by_character: "characterId" };
  const db: any = {
    ...lifecycleTestTables(),
    ...itemDefinitionTestTables(),
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    constructionFlightBinding: table("shipId"),
    stationPlanHost: table("stationId"),
    stationVisit: table("characterId", { by_station: "stationId" }),
    stationTester: table("owner"),
    stationSectionPower: table("id", { by_station: "stationId" }),
    constructionLocation: table("characterId"),
    inventoryItem: table("id", { ...mine, by_container: "containerId" }),
    inventoryContainer: table("id", {
      ...mine,
      by_ship: "shipId",
      by_parent_item: "parentItemId",
    }),
    inventoryItemMembership: table("itemId"),
    inventoryContainerScope: table("containerId"),
    inventoryState: table("characterId"),
    inventoryReceipt: table("id", mine),
    inventoryHotbar: table("id", mine),
    storageBinding: table("id", mine),
    weaponEnergy: table("itemId"),
    characterWallet: table("characterId"),
    characterCurrency: table("id", mine),
    currencyChange: table("id", mine),
    factionStance: table("key"),
    stationCommerceReceipt: table("id", { by_actor: "actorId" }),
    stationShopStock: table("id", { by_shop: "shopKey" }),
    stationShopState: table("shopKey"),
    stationEconomy: table("stationId"),
    stationDelivery: table("id"),
    stationTradeNews: table("stationId"),
    stationStockChange: table("id"),
    stationWork: table("characterId", { by_owner: "owner" }),
    ruleHealth: table("definition"),
    characterQuest: table("id", mine),
    characterJob: table("id", mine),
    stationOrder: table("id", {
      ...mine,
      by_station: "stationId",
      by_ends: "endsMicros",
    }),
    armouryCopy: table("itemId", mine),
    itemRoll: table("itemId"),
    itemOrigin: table("eventKey"),
    itemRollChain: table("id"),
    itemBinding: table("itemId", mine),
    stationSecondHand: table("itemId", { by_station: "stationId" }),
    stationDeliveryChoice: table("id"),
    gameShipAccess: table("shipId"),
    stationFreight: table("id", mine),
    stationFreightOrigin: table("freightId"),
    stationCargoRelease: table("containerId"),
    stationBerthClaim: table("shipId", { by_station: "stationId" }),
    ship: table("id"),
    inventoryContainerSlotPolicy: table("containerId"),
    shipCargoContainer: table("id", { by_ship: "shipId" }),
    constructionInstance: table("id"),
    instanceInventoryBinding: table("containerId", {
      by_instance: "instanceId",
    }),
    characterProgress: table("characterId"),
    characterSkill: table("key", mine),
  };
  db.character.insert({
    id: "me",
    owner,
    connected: true,
    shipId: "s1",
    localX: 0,
    localY: 0,
  });
  let n = 0;
  const ctx: any = {
    db,
    sender: owner,
    timestamp: { microsSinceUnixEpoch: MINUTE },
    env: { SIDEREAL_SHOP_TEST_PLAN: "keystone" } as object,
    newUuidV4: () => ({ toString: () => `id-${++n}` }),
  };
  issuePersonalKit(ctx, "me");
  /** Every shelf full, so that no test depends on the luck of the first day. */
  const fill = (stationId: string) => {
    setUpShelves(ctx, stationId, "keystone");
    const full = new Map(
      planShelves("keystone").map(({ shop, offer: o }) => [
        JSON.stringify([stationId, shop.id, o.definitionId, o.quality]),
        o.full,
      ]),
    );
    for (const row of db.stationShopStock.iter())
      if (full.has(row.id))
        db.stationShopStock.id.update({ ...row, quantity: full.get(row.id) });
  };
  fill("test:keystone");
  const refill = () => fill("test:keystone");
  const shelf = (shopId: string, definitionId: string, quality = "common") =>
    visibleShopShelves(ctx).find(
      (r) =>
        r.shopId === shopId &&
        r.definitionId === definitionId &&
        r.quality === quality,
    )?.quantity;
  let op = 0;
  const revision = () => db.inventoryState.characterId.find("me").revision;
  const buy = (
    shopId: string,
    definitionId: string,
    quantity: number,
    price: number,
    over = {},
  ) =>
    buyShopItem(ctx, {
      shopId,
      definitionId,
      quality: "common",
      quantity,
      ...(shopOffers(stationShop(shopId)!).some(
        (o) => o.definitionId === definitionId && o.freight,
      ) && {
        expectedShipId: JSON.parse(
          shopDelivery(ctx, { shopId, definitionId, quantity }),
        ).selectedShipId,
      }),
      expectedUnitPrice: BigInt(price),
      expectedRevision: revision(),
      operationId: `op-${++op}`,
      ...over,
    });
  const sell = (shopId: string, itemId: string, credits: bigint) =>
    sellShopItem(ctx, {
      shopId,
      itemId,
      expectedCredits: credits,
      expectedRevision: revision(),
      operationId: `op-${++op}`,
    });
  const items = (id: string) =>
    db.inventoryItem.iter().filter((i: any) => i.definitionId === id);
  return {
    ctx,
    db,
    buy,
    sell,
    items,
    fill,
    refill,
    shelf,
    revision,
    credits: () => db.characterWallet.characterId.find("me")?.credits ?? 0n,
    snapshot: () =>
      JSON.stringify(
        [db.inventoryItem, db.characterWallet, db.stationShopStock].map((t) =>
          t.iter(),
        ),
        (_, v) => (typeof v === "bigint" ? `${v}` : v),
      ),
  };
}
let f: ReturnType<typeof fixture>;
beforeEach(() => {
  f = fixture();
  claimTestAllowance(f.ctx, { operationId: "a" });
});

/** Keystone itself instead of the test place, which has no floor. */
function moor() {
  f.ctx.env = {};
  f.db.stationPlanHost.insert({
    stationId: "s1",
    planId: "keystone",
    planRevision: 3,
  });
  f.fill("s1");
}
/** Stand on the real station, in this room. */
const at = (room: string, point: readonly number[]) => {
  const spot = KEYSTONE_PLAN.rooms.find((r) => r.id === room)!;
  const wing = KEYSTONE_PLAN.wings.find((w) => w.id === spot.wing)!;
  const [localX, localY] = wingToStation(wing, [point[0]!, point[1]!]);
  f.db.character.id.update({
    ...f.db.character.id.find("me"),
    localX,
    localY,
  });
  f.db.stationVisit.characterId.update({
    characterId: "me",
    stationId: "s1",
    deck: spot.deck,
    z: 0,
  });
};

describe("station shops", () => {
  it("sells a rifle: credits, bag, pin, shelf and receipt change together", () => {
    f.buy("weapons", "rifle", 1, 720);
    const [rifle] = f.items("rifle");
    expect(rifle).toMatchObject({ characterId: "me", quantity: 1 });
    expect(f.credits()).toBe(24_280n);
    expect(f.db.inventoryItemPin.itemId.find(rifle.id).source).toBe("shop");
    expect(f.db.inventoryItemMembership.itemId.find(rifle.id)).toBeTruthy();
    expect(f.shelf("weapons", "rifle")).toBe(3);
    expect(f.db.stationCommerceReceipt.iter().at(-1)).toMatchObject({
      kind: "shop-buy",
      creditsDelta: -720n,
      targetId: rifle.id,
    });
  });
  it("does nothing the second time the same operation arrives", () => {
    const same = { operationId: "once", expectedRevision: f.revision() };
    f.buy("weapons", "rifle", 1, 720, same);
    const after = f.snapshot();
    f.buy("weapons", "rifle", 1, 720, same);
    expect(f.snapshot()).toBe(after);
    expect(() => f.buy("weapons", "smg", 1, 580, same)).toThrow(/reused/);
  });
  it("refuses a wrong price, an empty shelf, a thin wallet and a stale bag", () => {
    const before = f.snapshot();
    expect(() => f.buy("weapons", "rifle", 1, 1)).toThrow(/price/);
    expect(() => f.buy("weapons", "rifle", 5, 720)).toThrow(/that many/);
    expect(() => f.buy("weapons", "drink-tea", 1, 5)).toThrow(/not sell/);
    expect(() => f.buy("engines", "rifle", 1, 720)).toThrow(/not sell/);
    // The model is on the shelf, but not in that quality.
    expect(() =>
      f.buy("weapons", "rifle", 1, 720, { quality: "epic" }),
    ).toThrow(/not sell/);
    expect(() =>
      f.buy("weapons", "rifle", 1, 720, { expectedRevision: 99n }),
    ).toThrow(/revision/);
    f.db.characterWallet.characterId.update({
      ...f.db.characterWallet.characterId.find("me"),
      credits: 719n,
    });
    expect(() => f.buy("weapons", "rifle", 1, 720)).toThrow(/credits/);
    expect(f.items("rifle")).toHaveLength(0);
    expect(before).toContain("25000");
  });
  it("fills matching stacks first and starts new ones after that", () => {
    f.buy("kiosk-1", "drink-coffee", 3, 6);
    f.refill();
    f.buy("kiosk-1", "drink-coffee", 3, 6);
    expect(
      f
        .items("drink-coffee")
        .map((i: any) => i.quantity)
        .sort(),
    ).toEqual([2, 4]);
  });
  it("refuses what does not fit and leaves everything as it was", () => {
    f.db.characterWallet.characterId.update({
      ...f.db.characterWallet.characterId.find("me"),
      credits: 90_000n,
    });
    let refused = "";
    for (let i = 0; i < 40 && !refused; i++) {
      const before = f.snapshot();
      try {
        f.buy("general", "mining-drill", 1, 370);
        f.refill();
      } catch (error) {
        refused = (error as Error).message;
        expect(f.snapshot()).toBe(before);
      }
    }
    expect(refused).toMatch(/No room|Too heavy/);
    expect(f.credits()).toBe(
      90_000n - 370n * BigInt(f.items("mining-drill").length),
    );
  });
  it("sells iron by the stack until it is too heavy, and no shop takes it back", () => {
    const before = f.credits();
    f.buy("general", "iron-ingot", 10, 4);
    const [stack] = f.items("iron-ingot");
    expect(f.items("iron-ingot").map((i: any) => i.quantity)).toEqual([10]);
    expect(f.credits()).toBe(before - 40n);
    expect(ownResaleOffers(f.ctx).some((o) => o.itemId === stack.id)).toBe(
      false,
    );
    // One at a time onto a stack that has room left, in a pack that has no more.
    let refused = "";
    for (let i = 0; i < 20 && !refused; i++) {
      f.refill();
      const kept = f.snapshot();
      try {
        f.buy("general", "iron-ingot", 1, 4);
      } catch (error) {
        refused = (error as Error).message;
        expect(f.snapshot()).toBe(kept);
      }
    }
    expect(refused).toBe("Too heavy to carry");
  });
  it("sells a pack with its own empty storage and takes it back empty", () => {
    f.buy("general", "resource-canister", 1, 63);
    const [bought] = f
      .items("resource-canister")
      .filter(
        (i: any) => f.db.inventoryItemPin.itemId.find(i.id).source === "shop",
      );
    const inside = () =>
      f.db.inventoryContainer
        .iter()
        .filter((c: any) => c.parentItemId === bought.id);
    expect(inside()).toMatchObject([{ kind: "liquid", amountLitres: 0 }]);
    const offer = ownResaleOffers(f.ctx).find((o) => o.itemId === bought.id)!;
    // Worth 60, and five of six are on the shelf.
    expect(offer.credits).toBe(60n);
    f.sell("general", bought.id, 25n);
    expect(inside()).toHaveLength(0);
    expect(f.credits()).toBe(25_000n - 63n + 25n);
  });
  it("sells silencers beside the guns, and takes a gun back only without one", () => {
    f.buy("weapons", "silencer-short", 1, 90);
    const [silencer] = f.items("silencer-short");
    f.buy("weapons", "postern-ballistic", 1, priceOf("postern-ballistic"));
    const [gun] = f.items("postern-ballistic"),
      offer = () =>
        ownResaleOffers(f.ctx).find(({ itemId }) => itemId === gun.id);
    // A gun from the shelf has a place for one.
    fitSilencer(f.ctx, {
      gunId: gun.id,
      silencerId: silencer.id,
      expectedRevision: f.revision(),
      operationId: "fit",
    });
    expect(f.items("silencer-short")).toHaveLength(0);
    expect(offer()).toBeUndefined();
    expect(() => f.sell("weapons", gun.id, 1n)).toThrow(/silencer off first/);
    fitSilencer(f.ctx, {
      gunId: gun.id,
      silencerId: "",
      expectedRevision: f.revision(),
      operationId: "unfit",
    });
    expect(f.items("silencer-short").map((i: any) => i.id)).toEqual([
      silencer.id,
    ]);
    expect(offer()).toBeDefined();
    f.sell("weapons", gun.id, 1n);
    expect(f.items("postern-ballistic")).toHaveLength(0);
  });
  it("caps crafted resale at 0.75 of material even after fitting a silencer or rolling a gun", () => {
    f.buy("weapons", "silencer-short", 1, 90);
    const [silencer] = f.items("silencer-short");
    f.buy("weapons", "postern-ballistic", 1, priceOf("postern-ballistic"));
    const [gun] = f.items("postern-ballistic");
    const silencerPin = f.db.inventoryItemPin.itemId.find(silencer.id);
    f.db.inventoryItemPin.itemId.update({ ...silencerPin, source: "crafted" });
    const craftedWorth = ownResaleOffers(f.ctx).find(
      (o) => o.itemId === silencer.id,
    )!.credits;
    expect(craftedWorth).toBeLessThan(20n);
    // Fitting and removing the silencer cannot launder "crafted" back to full resale.
    fitSilencer(f.ctx, {
      gunId: gun.id,
      silencerId: silencer.id,
      expectedRevision: f.revision(),
      operationId: "fit-crafted",
    });
    fitSilencer(f.ctx, {
      gunId: gun.id,
      silencerId: "",
      expectedRevision: f.revision(),
      operationId: "unfit-crafted",
    });
    expect(
      ownResaleOffers(f.ctx).find((o) => o.itemId === silencer.id)!.credits,
    ).toBe(craftedWorth);
    // A rolled gun marked "crafted" on itemRoll is capped even if pin source is not "crafted".
    const fullGunWorth = ownResaleOffers(f.ctx).find(
      (o) => o.itemId === gun.id,
    )!.credits;
    const gunRoll = f.db.itemRoll.itemId.find(gun.id);
    f.db.itemRoll.itemId.update({ ...gunRoll, source: "crafted" });
    const craftedGunWorth = ownResaleOffers(f.ctx).find(
      (o) => o.itemId === gun.id,
    )!.credits;
    expect(craftedGunWorth).toBeLessThan(fullGunWorth);
    expect(craftedGunWorth).toBeLessThan(30n);
  });
  it("keeps a rare piece that a player sold in the corner, and sells exactly this one, once (#1438)", () => {
    f.buy("weapons", "postern-ballistic", 1, priceOf("postern-ballistic"));
    const [gun] = f.items("postern-ballistic"),
      roll = {
        ...f.db.itemRoll.itemId.find(gun.id),
        ...{ quality: "epic", itemLevel: 9, makerName: "Somebody" },
      };
    f.db.itemRoll.itemId.update(roll);
    expect(visibleSecondHand(f.ctx)).toEqual([]);
    let tries = 0;
    const before = BigInt(f.credits()),
      { credits: worth } = ownResaleOffers(f.ctx).find(
        (o) => o.itemId === gun.id,
      )!;
    f.sell("weapons", gun.id, 1n);
    const got = BigInt(f.credits()) - before,
      [piece] = visibleSecondHand(f.ctx);
    expect(f.items("postern-ballistic")).toEqual([]);
    expect(piece).toMatchObject({ itemId: gun.id, shopId: "weapons" });
    // Nobody gains by selling it and buying it back.
    expect(piece!.credits).toBe(worth);
    expect(got * 10n).toBeLessThanOrEqual(worth * 6n);
    const buy = (expectedCredits: bigint, operationId = `used-${++tries}`) =>
      buySecondHand(f.ctx, {
        ...{ shopId: "weapons", itemId: gun.id, expectedCredits, operationId },
        expectedRevision: f.revision(),
      });
    expect(() => buy(worth - 1n)).toThrow(/price/);
    buy(worth);
    expect(f.items("postern-ballistic").map((i: any) => i.id)).toEqual([
      gun.id,
    ]);
    expect(f.db.itemRoll.itemId.find(gun.id)).toEqual(roll);
    expect(f.db.inventoryItemPin.itemId.find(gun.id).source).toBe("shop");
    expect(f.credits()).toBe(before + got - worth);
    expect(visibleSecondHand(f.ctx)).toEqual([]);
    expect(() => buy(worth)).toThrow(/Somebody else/);
    // A full corner lets the oldest go, with everything that was known of it.
    f.sell("weapons", gun.id, 1n);
    for (let i = 1; i < SECOND_HAND.most; i++)
      f.db.stationSecondHand.insert({
        ...f.db.stationSecondHand.itemId.find(gun.id),
        ...{ itemId: `other-${i}`, soldMicros: BigInt(i) + MINUTE },
      });
    // One is gone from the shelf, so the next one costs a little more.
    f.buy("weapons", "postern-ballistic", 1, 99_999);
    const [next] = f.items("postern-ballistic");
    f.db.itemRoll.itemId.update({
      ...f.db.itemRoll.itemId.find(next.id),
      quality: "rare",
    });
    f.ctx.timestamp.microsSinceUnixEpoch += MINUTE;
    f.sell("weapons", next.id, 1n);
    const ids = f.db.stationSecondHand.iter().map((r: any) => r.itemId);
    expect(ids).toHaveLength(SECOND_HAND.most);
    expect(ids).toContain(next.id);
    expect(ids).not.toContain(gun.id);
    expect(f.db.itemRoll.itemId.find(gun.id)).toBeFalsy();
  });
  it("buys back what it sold for less, puts it on the shelf, and never issued goods", () => {
    f.buy("weapons", "rifle", 1, 720);
    const rifle = f.items("rifle")[0];
    // What it is worth. With three of four on the shelf a shop pays 0.4375 of that.
    expect(ownResaleOffers(f.ctx)).toEqual([
      { itemId: rifle.id, credits: 720n },
    ]);
    expect(() => f.sell("weapons", rifle.id, 316n)).toThrow(/price/);
    f.sell("weapons", rifle.id, 315n);
    expect(f.items("rifle")).toHaveLength(0);
    expect(f.db.inventoryItemPin.itemId.find(rifle.id)).toBeFalsy();
    expect(f.credits()).toBe(24_595n);
    expect(f.shelf("weapons", "rifle")).toBe(4);
    // To buy and sell again is no work. One that was found is.
    expect(f.db.characterProgress.iter()).toEqual([]);
    f.buy("weapons", "rifle", 1, 720);
    const found = f.items("rifle")[0];
    f.db.inventoryItemPin.itemId.update({
      ...f.db.inventoryItemPin.itemId.find(found.id),
      source: "created",
    });
    f.sell("weapons", found.id, 315n);
    expect(f.db.characterSkill.iter()).toMatchObject([
      { skill: "industry", experience: 31n },
    ]);
    const issued = f.items("carbine")[0];
    expect(() => f.sell("weapons", issued.id, 1n)).toThrow(/do not buy/);
  });
  it("makes a bought gun in the quality and at the level it was sold as", () => {
    const uncommon = shopOffers(weapons).find(
      (o) => o.definitionId === "rifle" && o.quality === "uncommon",
    )!;
    expect(uncommon).toMatchObject({ price: 1080, full: 2, level: 1 });
    const wrong = { quality: "uncommon" };
    expect(() => f.buy("weapons", "rifle", 1, 720, wrong)).toThrow(/price/);
    f.buy("weapons", "rifle", 2, 1080, { quality: "uncommon" });
    f.buy("weapons", "rifle", 1, 720);
    const rolls = f
      .items("rifle")
      .map((i: any) => f.db.itemRoll.itemId.find(i.id));
    expect(rolls).toMatchObject([
      {
        quality: "uncommon",
        itemLevel: 1,
        source: "shop",
        qualityChosen: true,
      },
      { quality: "uncommon", itemLevel: 1 },
      { quality: "common", itemLevel: 1 },
    ]);
    expect(rolls[0].seed).not.toBe(rolls[1].seed);
    // Each quality has its own shelf.
    expect(f.shelf("weapons", "rifle", "uncommon")).toBe(0);
    expect(f.shelf("weapons", "rifle")).toBe(3);
    // Ammunition cannot have a quality.
    f.buy("weapons", "ammo-mag-carbine", 1, 12);
    expect(f.db.itemRoll.iter()).toHaveLength(3);
  });
  it("pays for the quality and level of the item itself, and its roll goes with it", () => {
    f.buy("weapons", "rifle", 1, 1080, { quality: "uncommon" });
    const rifle = f.items("rifle")[0];
    expect(ownResaleOffers(f.ctx)).toEqual([
      { itemId: rifle.id, credits: 1080n },
    ]);
    f.sell("weapons", rifle.id, 513n);
    expect(f.db.itemRoll.iter()).toEqual([]);
    // Its receipt stays, so the same sale cannot make it again.
    expect(f.db.itemOrigin.iter()).toHaveLength(1);
    expect(f.shelf("weapons", "rifle", "uncommon")).toBe(2);

    // One that was found: a better one is worth more, and fills no shelf.
    f.buy("weapons", "rifle", 1, 720);
    const found = f.items("rifle")[0];
    f.db.itemRoll.itemId.update({
      ...f.db.itemRoll.itemId.find(found.id),
      quality: "rare",
      itemLevel: 11,
    });
    f.sell("weapons", found.id, 1728n);
    expect(f.shelf("weapons", "rifle")).toBe(3);
  });
  it("never buys a bound item, and says why", () => {
    f.buy("weapons", "rifle", 1, 720);
    const rifle = f.items("rifle")[0];
    f.db.itemBinding.insert({ itemId: rifle.id, characterId: "me" });
    expect(ownResaleOffers(f.ctx)).toEqual([]);
    expect(() => f.sell("weapons", rifle.id, 288n)).toThrow(/bound to you/);
    expect(f.items("rifle")).toHaveLength(1);
  });
  it("never pays for a free test item, nor adds bought goods to one", () => {
    const mark = (itemId: string) =>
      f.db.armouryCopy.insert({ itemId, characterId: "me" });
    f.buy("weapons", "rifle", 1, 720);
    const rifle = f.items("rifle")[0];
    mark(rifle.id);
    expect(ownResaleOffers(f.ctx)).toEqual([]);
    expect(() => f.sell("weapons", rifle.id, 288n)).toThrow(/Free test items/);
    expect(f.items("rifle")).toHaveLength(1);

    const price = Number(
      shopOffers(weapons).find((o) => o.definitionId === "ammo-mag-carbine")!
        .price,
    );
    f.buy("weapons", "ammo-mag-carbine", 1, price);
    const free = f.items("ammo-mag-carbine").at(-1);
    mark(free.id);
    f.buy("weapons", "ammo-mag-carbine", 1, price);
    expect(f.db.inventoryItem.id.find(free.id).quantity).toBe(free.quantity);
    expect(f.items("ammo-mag-carbine").length).toBeGreaterThan(1);
  });
  it("tops test credits up to a fixed amount, once", () => {
    expect(f.credits()).toBe(25_000n);
    expect(() => claimTestAllowance(f.ctx, { operationId: "b" })).toThrow(
      /full/,
    );
    f.buy("weapons", "rifle", 1, 720);
    claimTestAllowance(f.ctx, { operationId: "c" });
    expect(f.credits()).toBe(25_000n);
  });
  it("serves only near the counter or the display with that item", () => {
    const layout = shopLayout(KEYSTONE, weapons)!;
    moor();
    at("guns", layout.desks[0]!.at);
    f.buy("weapons", "rifle", 1, 720);
    const [x0, y0, x1, y1] = KEYSTONE_PLAN.rooms.find(
      (r) => r.id === "promw",
    )!.rect;
    at("promw", [(x0 + x1) / 2, (y0 + y1) / 2]);
    expect(visibleStationShops(f.ctx).map((s) => s.shopId)).toEqual([
      "noodle-bar",
      "freight",
    ]);
    expect(() => f.buy("weapons", "rifle", 1, 720)).toThrow(/counter/);
    at("guns", [92, 88.5]);
    expect(visibleStationShops(f.ctx)).toMatchObject([{ shopId: "weapons" }]);
    expect(() => f.buy("weapons", "rifle", 1, 720)).toThrow(/counter/);
    // On a real station only a tester gets test credits.
    expect(() => claimTestAllowance(f.ctx, { operationId: "d" })).toThrow(
      /testers/,
    );
    expect(visibleStationShops(f.ctx)[0]!.testCredits).toBe(false);
    f.db.stationTester.insert({ owner });
    expect(visibleStationShops(f.ctx)[0]!.testCredits).toBe(true);
    claimTestAllowance(f.ctx, { operationId: "d" });
    expect(f.credits()).toBe(25_000n);
  });
  it("shows and sells nothing where there is no shop", () => {
    f.ctx.env = {};
    expect(visibleStationShops(f.ctx)).toEqual([]);
    expect(ownResaleOffers(f.ctx)).toEqual([]);
    expect(() => f.buy("weapons", "rifle", 1, 720)).toThrow(/no shop/);
    expect(() => claimTestAllowance(f.ctx, { operationId: "e" })).toThrow(
      /no shop/,
    );
  });
  describe("goods in a docked ship", () => {
    const ENGINE = "part.ion-drive.sm";
    /** A docked ship of one's own with one crate on its cargo grid. */
    const dock = (maxMassKg = 1200, ship = "wren", phase = "docked") => {
      f.db.gameShipAccess.insert({
        shipId: ship,
        characterId: "me",
        lifecycle: "active",
      });
      f.db.ship.insert({ id: ship, owner, name: ship });
      f.db.constructionInstance.insert({
        id: ship,
        revision: 1n,
        documentJson: WREN_PLAN_JSON,
      });
      f.db.shipCargoContainer.insert({
        id: `crate-${ship}`,
        shipId: ship,
        deckId: "main",
        sizeClass: "cargo-crate-small",
        ...gridCorner(f.db, ship),
        quarterTurns: 0,
        revision: 1n,
      });
      f.db.stationBerthClaim.insert({
        shipId: ship,
        stationId: "test:keystone",
        phase,
      });
      f.db.inventoryContainer.insert({
        id: `crate-${ship}`,
        characterId: "",
        parentItemId: "",
        kind: "grid",
        name: "Hold",
        width: 8,
        height: 8,
        maxMassKg,
        shipId: ship,
        carried: false,
      });
      f.db.inventoryContainerScope.insert({
        containerId: `crate-${ship}`,
        rootContainerId: `crate-${ship}`,
        rootKind: "instance",
        instanceId: ship,
        revision: 1n,
      });
    };
    const load = (operationId: string, shipId = "wren") =>
      loadStationFreight(f.ctx, {
        freightId: ownStationFreight(f.ctx)[0]!.id,
        shipId,
        operationId,
      });

    describe("store a crate at Freight", () => {
      const args = {
        stationId: "test:keystone",
        shipId: "wren",
        crateId: "crate-wren",
        expectedRevision: 1n,
        operationId: "empty-wren",
      };
      const store = () => storeStationFreight(f.ctx, args);
      const quote = () =>
        JSON.parse(
          shopDelivery(f.ctx, {
            shopId: "freight",
            definitionId: "",
            quantity: 1,
          }),
        ).ships[0]?.crates[0];
      function add(
        id: string,
        source: string,
        quantity: number,
        x: number,
        grade = 2,
        definitionId = "iron-ore",
      ) {
        f.db.inventoryItem.insert({
          id,
          characterId: "",
          containerId: args.crateId,
          definitionId,
          equipmentSlot: "",
          x,
          y: 0,
          rotated: false,
          quantity,
          grade,
        });
        f.db.inventoryItemMembership.insert({
          itemId: id,
          containerId: args.crateId,
          rootContainerId: args.crateId,
          rootCharacterId: "",
          revision: 1n,
        });
        f.db.inventoryItemPin.insert({
          itemId: id,
          definitionId,
          itemRevision: 1n,
          weaponRevision: 0n,
          source,
          pinnedMicros: 0n,
        });
      }
      beforeEach(() => {
        dock();
        add("mine", "salvage", 5, 0);
      });
      it("quotes and moves only the chosen crate, with exact grades and origins, even on retry", () => {
        add("bought", "shop", 3, 1);
        add("made", "crafted", 4, 2);
        add("plain", "crafted", 2, 3, 1, "wire");
        const money = f.credits();
        expect(quote()).toMatchObject({
          crateId: args.crateId,
          revision: "1",
          kg: 14,
          goods: expect.arrayContaining([
            { key: "iron-ore#G2", quantity: 12, crafted: 4, salvaged: 5 },
            { key: "wire", quantity: 2, crafted: 2, salvaged: 0 },
          ]),
        });
        store();
        store();
        expect(
          f.db.inventoryItem.by_container.filter(args.crateId),
        ).toHaveLength(0);
        expect(f.db.inventoryItemMembership.itemId.find("mine")).toBeFalsy();
        expect(f.db.shipCargoContainer.id.find(args.crateId).revision).toBe(2n);
        expect(ownStationFreight(f.ctx)).toHaveLength(2);
        for (const row of ownStationFreight(f.ctx))
          loadStationFreight(f.ctx, {
            freightId: row.id,
            shipId: "wren",
            operationId: row.definitionId,
          });
        expect(ownStationFreight(f.ctx)).toEqual([]);
        expect(f.db.stationFreightOrigin.iter()).toHaveLength(0);
        expect(
          f
            .items("iron-ore")
            .map((i: any) => [
              f.db.inventoryItemPin.itemId.find(i.id).source,
              i.grade,
              i.quantity,
            ]),
        ).toEqual(
          expect.arrayContaining([
            ["crafted", 2, 4],
            ["salvage", 2, 5],
            ["shop", 2, 3],
          ]),
        );
        expect(f.credits()).toBe(money);
      });
      it("keeps a second character on the account and a departing ship out", () => {
        const access = f.db.gameShipAccess.shipId.find("wren");
        f.db.gameShipAccess.shipId.update({
          ...access,
          characterId: "someone-else",
        });
        expect(quote()).toBeUndefined();
        expect(store).toThrow(/Dock/);
        f.db.gameShipAccess.shipId.update(access);
        expect(quote()).toBeTruthy();
        f.db.stationBerthClaim.shipId.delete("wren");
        expect(store).toThrow(/Dock/);
        expect(f.items("iron-ore")).toHaveLength(1);
        expect(ownStationFreight(f.ctx)).toEqual([]);
      });
      it("rejects changed, bound and mixed crates without a partial move", () => {
        expect(() =>
          storeStationFreight(f.ctx, { ...args, expectedRevision: 0n }),
        ).toThrow(/changed/);
        f.db.itemBinding.insert({ itemId: "mine", characterId: "me" });
        expect(quote().blocked).toBeTruthy();
        expect(store).toThrow(/Only loose/);
        f.db.itemBinding.itemId.delete("mine");
        add("other", "shop", 1, 1, 1, ENGINE);
        expect(store).toThrow(/Only loose/);
        expect(f.items("iron-ore")).toHaveLength(1);
        expect(ownStationFreight(f.ctx)).toEqual([]);
      });
      it("keeps uncollected origins when a full grid admits just one lot", () => {
        add("made", "crafted", 2, 1, 1, "logic-board");
        add("shop", "shop", 2, 2, 1, "logic-board");
        store();
        const box = f.db.inventoryContainer.id.find(args.crateId);
        f.db.inventoryContainer.id.update({
          ...box,
          width: 1,
          height: 1,
          maxMassKg: 2,
        });
        const row = ownStationFreight(f.ctx).find(
          (g) => g.definitionId === "logic-board",
        )!;
        const collect = (operationId: string) =>
          loadStationFreight(f.ctx, {
            freightId: row.id,
            shipId: "wren",
            operationId,
          });
        collect("one");
        expect(
          f
            .items("logic-board")
            .map((i: any) => f.db.inventoryItemPin.itemId.find(i.id).source),
        ).toEqual(["crafted"]);
        expect(
          ownStationFreight(f.ctx).find((g) => g.id === row.id)?.quantity,
        ).toBe(2);
        expect(() => collect("full")).toThrow(/room/);
        f.db.inventoryContainer.id.update(box);
        collect("two");
        expect(
          f
            .items("logic-board")
            .map((i: any) => f.db.inventoryItemPin.itemId.find(i.id).source),
        ).toEqual(["crafted", "shop"]);
      });
      it("checks the last lot against the limit before moving the first", () => {
        add("made", "crafted", 2, 1, 1, "wire");
        const id = JSON.stringify(["me", args.stationId, "wire", "common"]);
        f.db.stationFreight.insert({
          id,
          characterId: "me",
          stationId: args.stationId,
          definitionId: "wire",
          quantity: 999,
          grade: 1,
          quality: "common",
        });
        expect(store).toThrow(/Collect/);
        expect(f.items("iron-ore")).toHaveLength(1);
        expect(ownStationFreight(f.ctx)).toMatchObject([{ quantity: 999 }]);
      });
    });
    it("remembers a docked ship here and refuses to redirect or split an order after a change", () => {
      dock(440, "a");
      dock(1200, "b");
      dock(1200, "c");
      f.db.gameShipAccess.shipId.update({
        shipId: "c",
        characterId: "other",
        lifecycle: "active",
      });
      f.db.stationVisit.insert({ characterId: "me", returnShipId: "b" });
      const options = (quantity: number) =>
        JSON.parse(
          shopDelivery(f.ctx, {
            shopId: "engines",
            definitionId: ENGINE,
            quantity,
          }),
        );
      const choose = (shipId: string, stationId = "test:keystone") =>
        chooseStationShip(f.ctx, { stationId, shipId });
      expect(options(1)).toMatchObject({
        selectedShipId: "b",
        ships: [{ id: "a" }, { id: "b" }],
      });
      expect(() => choose("c")).toThrow(/your ships/);
      expect(() => choose("a", "another")).toThrow(/station/);
      choose("a");
      expect(options(2)).toMatchObject({
        selectedShipId: "",
        chosenShipId: "a",
        ships: [
          { id: "a", full: true },
          { id: "b", full: false },
        ],
      });
      expect(
        JSON.parse(
          bulkDelivery(f.ctx, {
            shopId: "general",
            definitionId: "iron-ingot",
            quantity: 10,
          }),
        ).selectedShipId,
      ).toBe("a");
      expect(() =>
        f.buy("engines", ENGINE, 1, 5500, { expectedShipId: "b" }),
      ).toThrow(/Delivery changed/);
      expect(f.items(ENGINE)).toEqual([]);
      f.buy("engines", ENGINE, 1, 5500);
      expect(f.items(ENGINE)).toMatchObject([{ containerId: "crate-a" }]);
      expect(options(1).selectedShipId).toBe("");
      choose("b");
      expect(f.items(ENGINE)).toMatchObject([{ containerId: "crate-a" }]);
      const bring = (quantity = 1) =>
        bringShipParts(f.ctx, {
          shipId: "b",
          fromShipId: "a",
          definitionId: ENGINE,
          quantity,
          operationId: "bring",
        });
      expect(() => bring(2)).toThrow(/cargo grid/);
      bring();
      bring();
      expect(f.items(ENGINE)).toEqual([]);
      expect(ownStationFreight(f.ctx)).toMatchObject([
        { definitionId: ENGINE, quantity: 1 },
      ]);
    });
    it("quotes waiting freight by the first stack that can load, including partial loads (#2143)", () => {
      f.buy("engines", ENGINE, 1, 5500);
      f.refill();
      f.buy("engines", ENGINE, 1, 5500);
      dock();
      offGrid("locker");
      dock(440, "second");
      const quote = () =>
        JSON.parse(
          shopDelivery(f.ctx, {
            shopId: "freight",
            definitionId: "",
            quantity: 1,
          }),
        );
      const [waiting] = ownStationFreight(f.ctx);
      expect(quote().ships).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "wren", full: true }),
          expect.objectContaining({
            id: "second",
            full: false,
            loadable: [waiting!.id],
          }),
        ]),
      );
      expect(f.items(ENGINE)).toHaveLength(0);
      load("partial", "second");
      expect(ownStationFreight(f.ctx)[0]!.quantity).toBe(1);
      expect(quote().ships.every((s: { full: boolean }) => s.full)).toBe(true);
    });
    it("wait at the Freight exchange while no ship is docked", () => {
      f.buy("engines", ENGINE, 1, 5500);
      f.refill();
      f.buy("engines", ENGINE, 1, 5500);
      expect(f.items(ENGINE)).toEqual([]);
      expect(f.credits()).toBe(14_000n);
      expect(ownStationFreight(f.ctx)).toMatchObject([
        { stationId: "test:keystone", definitionId: ENGINE, quantity: 2 },
      ]);
      expect(() => load("l")).toThrow(/Dock your ship/);
    });
    it("go straight into a crate of one's own docked ship", () => {
      dock();
      f.buy("engines", ENGINE, 1, 5500);
      const [engine] = f.items(ENGINE);
      expect(engine).toMatchObject({
        characterId: "",
        containerId: "crate-wren",
        quantity: 1,
      });
      expect(f.db.inventoryItemPin.itemId.find(engine.id).source).toBe("shop");
      expect(
        f.db.inventoryItemMembership.itemId.find(engine.id).rootContainerId,
      ).toBe("crate-wren");
      expect(
        f.db.inventoryContainerScope.containerId.find("crate-wren").revision,
      ).toBe(2n);
      expect(ownStationFreight(f.ctx)).toEqual([]);
    });
    /** The crate stands beside the cargo grid, or it is a locker of the ship. */
    const offGrid = (kind: "beside" | "locker") => {
      if (kind === "beside")
        f.db.shipCargoContainer.id.update({
          ...f.db.shipCargoContainer.id.find("crate-wren"),
          x: 0,
          y: 0,
        });
      else {
        f.db.shipCargoContainer.id.delete("crate-wren");
        f.db.instanceInventoryBinding.insert({
          containerId: "crate-wren",
          instanceId: "wren",
          deckId: "main",
        });
      }
    };
    it("wait at the Freight exchange when the ship has room only beside its cargo grid", () => {
      dock();
      offGrid("locker");
      f.buy("engines", ENGINE, 1, 5500);
      expect(f.items(ENGINE)).toEqual([]);
      expect(() => load("a")).toThrow(/cargo grid/);
      expect(ownStationFreight(f.ctx)).toMatchObject([{ quantity: 1 }]);
    });
    describe("are sold", () => {
      const sellCargo = (credits: bigint, operationId: string) =>
        sellShipCargo(f.ctx, {
          shopId: "engines",
          itemId: "engine",
          expectedCredits: credits,
          operationId,
        });
      const aboard = () => f.db.inventoryItem.id.find("engine");
      beforeEach(() => {
        dock();
        f.db.inventoryItem.insert({
          id: "engine",
          characterId: "",
          definitionId: ENGINE,
          containerId: "crate-wren",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          quantity: 1,
        });
        f.db.inventoryItemPin.insert({
          itemId: "engine",
          definitionId: ENGINE,
          itemRevision: 1n,
          weaponRevision: 0n,
          source: "shop",
          pinnedMicros: 0n,
        });
        // The shelf has room again.
        f.db.stationShopStock.id.update({
          ...f.db.stationShopStock
            .iter()
            .find(
              (r: any) =>
                r.shopKey.includes("engines") && r.definitionId === ENGINE,
            ),
          quantity: 0,
        });
      });
      it("out of a container on the cargo grid, and never twice", () => {
        const [offer] = ownCargoResaleOffers(f.ctx);
        expect(offer).toMatchObject({ itemId: "engine", refusal: "" });
        const before = f.credits();
        sellCargo(1n, "one");
        sellCargo(1n, "one");
        expect(aboard()).toBeFalsy();
        const paid = f.credits() - before;
        expect(paid).toBeGreaterThan(0n);
        expect(paid).toBeLessThanOrEqual(offer!.credits);
        expect(f.shelf("engines", ENGINE)).toBe(1);
        expect(
          f.db.inventoryContainerScope.containerId.find("crate-wren").revision,
        ).toBe(2n);
      });
      it.each(["locker", "beside"] as const)(
        "not out of one that is off the grid (%s), and the shop says where it is",
        (kind) => {
          offGrid(kind);
          const before = f.snapshot();
          expect(ownCargoResaleOffers(f.ctx)[0]!.refusal).toMatch(
            /^In Hold.*cargo grid$/,
          );
          expect(() => sellCargo(1n, "one")).toThrow(/^In Hold.*cargo grid$/);
          expect(f.snapshot()).toBe(before);
        },
      );
      it("not out of somebody else's ship", () => {
        f.db.ship.id.update({
          id: "wren",
          owner: Identity.fromString("2".repeat(64)),
        });
        expect(ownCargoResaleOffers(f.ctx)).toEqual([]);
        expect(() => sellCargo(1n, "one")).toThrow(/ship of yours/);
        expect(aboard()).toBeTruthy();
      });
    });
    it("ore is sold by the kilogram out of the hold and the bag, for a falling price", () => {
      dock();
      const held = () => ownBulkOffers(f.ctx).filter((o) => o.quantity);
      const put = (id: string, over: object, source = "looted") => {
        f.db.inventoryItem.insert({
          ...{ id, definitionId: "iron-ore", equipmentSlot: "" },
          ...{ x: 0, y: 0, rotated: false, quantity: 10 },
          ...{ characterId: "", containerId: "crate-wren", ...over },
        });
        f.db.inventoryItemPin.insert({
          ...{ itemId: id, definitionId: "iron-ore", itemRevision: 1n },
          ...{ weaponRevision: 0n, source, pinnedMicros: 0n },
        });
      };
      for (let i = 0; i < 30; i++) put(`ore-${i}`, { x: i });
      const pockets = f.db.inventoryContainer
        .iter()
        .find((c: any) => c.characterId === "me" && c.carried);
      put("mine", {
        ...{ characterId: "me", containerId: pockets.id, quantity: 4 },
      });
      put("borrowed", { x: 30 }, "lent:some-quest");
      expect(held()).toEqual([
        { definitionId: "iron-ore", quantity: 304, refusal: "", room: 0 },
      ]);
      const sell = (
        quantity: number,
        credits: bigint,
        operationId = `ore-${quantity}`,
        shopId = "hull-and-paint",
      ) =>
        sellBulkGoods(f.ctx, {
          ...{ shopId, definitionId: "iron-ore", quantity, operationId },
          expectedCredits: credits,
        });
      expect(() => sell(10, 1n, "a", "weapons")).toThrow(/does not deal/);
      expect(() => sell(1, 0n)).toThrow(/one credit/);
      expect(() => sell(100, 60n)).toThrow(/price/);
      expect(() => sell(305, 1n)).toThrow(/that many/);
      const start = f.credits();
      sell(200, 105n, "first");
      sell(200, 105n, "first");
      // An empty shelf pays 0.55 for one, a shelf with 200 of 1,000 pays 0.52.
      expect(f.credits() - start).toBe(107n);
      expect(f.shelf("hull-and-paint", "iron-ore")).toBe(200);
      sell(104, 50n);
      // What was lent for a quest stays, the rest is gone.
      expect(f.items("iron-ore").map((i: any) => i.id)).toEqual(["borrowed"]);
      expect(held()).toEqual([]);
      expect(
        f.db.inventoryContainerScope.containerId.find("crate-wren").revision,
      ).toBe(3n);
      // Nobody can buy it back.
      expect(() => f.buy("hull-and-paint", "iron-ore", 1, 5)).toThrow(
        /does not sell/,
      );
    });
    it("metal is bought by the kilogram straight into the crates, never onto a stack of their own", () => {
      dock(600);
      f.db.inventoryItem.insert({
        ...{ id: "own", definitionId: "iron-ingot", equipmentSlot: "" },
        ...{ x: 0, y: 0, rotated: false, quantity: 1 },
        ...{ characterId: "", containerId: "crate-wren" },
      });
      f.db.inventoryItemPin.insert({
        ...{ itemId: "own", definitionId: "iron-ingot", itemRevision: 1n },
        ...{ weaponRevision: 0n, source: "crafted", pinnedMicros: 0n },
      });
      const buy = (
        quantity: number,
        expectedCredits: bigint,
        operationId: string,
        shopId = "general",
      ) =>
        buyBulkGoods(f.ctx, {
          expectedShipId: "wren",
          ...{ shopId, definitionId: "iron-ingot", quantity },
          ...{ expectedCredits, operationId },
        });
      const { room } = ownBulkOffers(f.ctx).find(
        (o) => o.definitionId === "iron-ingot",
      )!;
      expect(room).toBeGreaterThan(100);
      const before = f.snapshot();
      expect(() => buy(100, 1n, "a")).toThrow(/price/);
      expect(() => buy(room + 1, 100_000n, "b")).toThrow(/room/);
      expect(() => buy(10, 100n, "c", "weapons")).toThrow(/does not sell/);
      expect(f.snapshot()).toBe(before);
      const start = f.credits(),
        stock = f.shelf("general", "iron-ingot")!;
      buy(100, 1_000n, "d");
      buy(100, 1_000n, "d");
      const bought = f.items("iron-ingot").filter((i: any) => i.id !== "own");
      expect(bought.reduce((sum: number, i: any) => sum + i.quantity, 0)).toBe(
        100,
      );
      expect(f.db.inventoryItem.id.find("own").quantity).toBe(1);
      expect(f.db.inventoryItemPin.itemId.find(bought[0].id).source).toBe(
        "shop",
      );
      expect(f.shelf("general", "iron-ingot")).toBe(stock - 100);
      // Between 4 credits and half as much again.
      expect(start - f.credits()).toBeGreaterThanOrEqual(400n);
      expect(start - f.credits()).toBeLessThanOrEqual(600n);
    });
    describe("what the station asks for (#1438)", () => {
      const HOUR = 60n * MINUTE,
        PURSE = 8_000n;
      const other = Identity.fromString("3".repeat(64));
      let op = 0;
      const request = (orderId: string) => ({
        orderId,
        operationId: `o-${++op}`,
      });
      const rival = () => ({ ...f.ctx, sender: other });
      const pass = (micros: bigint) => {
        const { timestamp } = f.ctx,
          before = timestamp.microsSinceUnixEpoch;
        timestamp.microsSinceUnixEpoch += micros;
        stepStationOrders(f.ctx, before);
      };
      const board = (ctx = f.ctx) => visibleStationOrders(ctx);
      const purse = () =>
        shopPurse(f.ctx, "test:keystone", f.ctx.timestamp.microsSinceUnixEpoch);
      const aboard = (
        definitionId: string,
        kg: number,
        containerId: string,
      ) => {
        for (let i = 0; i < kg / 10; i++)
          f.db.inventoryItem.insert({
            ...{ id: `load-${++op}`, definitionId, equipmentSlot: "" },
            ...{ x: i, y: 0, rotated: false, quantity: 10 },
            ...{ characterId: "", containerId },
          });
      };
      beforeEach(() => {
        f.db.character.insert({
          ...f.db.character.id.find("me"),
          ...{ id: "rival", owner: other },
        });
        dock();
        pass(HOUR);
      });
      const first = () => board().sort((a, b) => (a.id < b.id ? -1 : 1))[0]!;

      it("one player takes an order, the other hears of it, and the money waits for the goods", () => {
        // The metal shelves are full in this place: only the smelter lacks everything.
        const order = first();
        expect(board()).toHaveLength(4);
        expect(f.shelf(order.shopId, order.definitionId)).toBe(0);
        const before = purse();
        takeStationOrder(f.ctx, request(order.id));
        expect(purse()).toBe(before - order.credits);
        expect(board().find((o) => o.id === order.id)?.state).toBe("mine");
        expect(board(rival()).find((o) => o.id === order.id)?.state).toBe(
          "taken",
        );
        expect(() => takeStationOrder(rival(), request(order.id))).toThrow(
          /Somebody else/,
        );
        // One at a time.
        const next = board().find((o) => o.state === "open")!;
        expect(() => takeStationOrder(f.ctx, request(next.id))).toThrow(
          /give that order up/,
        );
        expect(ownQuests(f.ctx)).toMatchObject([
          { questId: `order:${order.id}`, state: "active", leadsTo: "" },
        ]);
        expect(ownQuests(rival())).toEqual([]);

        aboard(order.definitionId, order.quantity - 10, "crate-wren");
        expect(() => deliverStationOrder(f.ctx, request(order.id))).toThrow(
          /kg are on the cargo grid/,
        );
        aboard(order.definitionId, 20, "crate-wren");
        expect(ownQuests(f.ctx)[0]).toMatchObject({
          state: "ready",
          leadsTo: `person:keystone.${order.shopId}`,
        });
        expect(orderPeople(f.ctx, "me", "test:keystone")).toMatchObject([
          { npcId: `keystone.${order.shopId}`, ready: true },
        ]);
        const credits = f.credits(),
          held = purse(),
          done = request(order.id);
        deliverStationOrder(f.ctx, done);
        deliverStationOrder(f.ctx, done);
        expect(f.credits()).toBe(credits + order.credits);
        expect(purse()).toBe(held);
        expect(f.shelf(order.shopId, order.definitionId)).toBe(order.quantity);
        // Only what was ordered is gone.
        expect(f.items(order.definitionId).map((i: any) => i.quantity)).toEqual(
          [10],
        );
        expect(ownQuests(f.ctx)).toEqual([]);
        expect(board().some((o) => o.id === order.id)).toBe(false);
      });
      it("the people show it to everybody in the same moment", () => {
        const { id, shopId } = first(),
          marks = () =>
            [f.ctx, rival()].map((ctx) =>
              ownStationWork(ctx).flatMap((w) =>
                w.order ? [[w.npcId, w.ready]] : [],
              ),
            );
        moor();
        for (const characterId of ["me", "rival"])
          f.db.stationVisit.insert({ characterId, stationId: "s1", deck: 2 });
        f.db.stationOrder.id.update({
          ...f.db.stationOrder.id.find(id),
          ...{ stationId: "s1", state: "taken", characterId: "me" },
        });
        abandonQuest(f.ctx, { questId: `order:${id}` });
        const offered = [[`keystone.${shopId}`, false]];
        expect(marks()).toEqual([offered, offered]);
      });
      it("goods beside the cargo grid do not count, and the refusal says where they are", () => {
        const order = first();
        takeStationOrder(f.ctx, request(order.id));
        aboard(order.definitionId, order.quantity, "crate-wren");
        offGrid("locker");
        const mine = board().find((o) => o.state === "mine")!;
        expect(mine).toMatchObject({
          have: 0,
          refusal: expect.stringMatching(/^In Hold.*cargo grid$/),
        });
        expect(() => deliverStationOrder(f.ctx, request(order.id))).toThrow(
          /^In Hold.*cargo grid$/,
        );
      });
      it("an order given up is free again, and one that is too late gives the money back", () => {
        const order = first(),
          before = purse();
        takeStationOrder(f.ctx, request(order.id));
        abandonQuest(f.ctx, { questId: `order:${order.id}` });
        expect(purse()).toBe(before);
        takeStationOrder(rival(), request(order.id));
        expect(board().find((o) => o.id === order.id)?.state).toBe("taken");
        pass(6n * HOUR - 1n);
        expect(ownQuests(rival())[0]).toMatchObject({ state: "active" });
        pass(1_000_000n);
        expect(ownQuests(rival())[0]).toMatchObject({
          state: "failed",
          failed: "time",
        });
        expect(board().some((o) => o.id === order.id)).toBe(false);
        aboard(order.definitionId, order.quantity, "crate-wren");
        expect(() => deliverStationOrder(rival(), request(order.id))).toThrow(
          /no such order/,
        );
        expect(purse()).toBeGreaterThanOrEqual(PURSE);
        abandonQuest(rival(), { questId: `order:${order.id}` });
        expect(ownQuests(rival())).toEqual([]);
      });
      it("an order nobody took goes away once the shelf is filled some other way", () => {
        const order = first(),
          shop = stationShop(order.shopId)!,
          offer = bulkOffers(shop).find(
            (o) => o.definitionId === order.definitionId,
          )!;
        moveStock(f.ctx, "test:keystone", {
          ...{ kind: "test", ref: "t" },
          moves: [{ shop, offer, ware: offer, change: offer.full }],
        });
        pass(MINUTE);
        expect(board().some((o) => o.id === order.id)).toBe(false);
        expect(() => takeStationOrder(f.ctx, request(order.id))).toThrow(
          /not on the board/,
        );
      });
    });
    it("ore beside the cargo grid stays, and the shop says where it is", () => {
      dock();
      offGrid("locker");
      f.db.inventoryItem.insert({
        ...{ id: "ore", definitionId: "iron-ore", equipmentSlot: "" },
        ...{ x: 0, y: 0, rotated: false, quantity: 10 },
        ...{ characterId: "", containerId: "crate-wren" },
      });
      expect(ownBulkOffers(f.ctx)).toMatchObject([
        {
          quantity: 0,
          refusal: expect.stringMatching(/^In Hold.*cargo grid$/),
        },
      ]);
      expect(() =>
        sellBulkGoods(f.ctx, {
          ...{ shopId: "hull-and-paint", definitionId: "iron-ore" },
          ...{ quantity: 10, expectedCredits: 1n, operationId: "x" },
        }),
      ).toThrow(/cargo grid$/);
    });
    it("load once the crate has room, never twice and never over its limit", () => {
      dock(900);
      // Two engines weigh 860 kg, the third stays behind.
      f.buy("engines", ENGINE, 2, 5500);
      f.buy("engines", "part.rcs.sm", 1, 900);
      expect(f.items(ENGINE)).toHaveLength(2);
      expect(ownStationFreight(f.ctx)).toMatchObject([
        { definitionId: "part.rcs.sm", quantity: 1 },
      ]);
      expect(() => load("a")).toThrow(/room/);
      f.db.inventoryItem.id.delete(f.items(ENGINE)[0].id);
      load("b");
      expect(f.items("part.rcs.sm")).toHaveLength(1);
      expect(ownStationFreight(f.ctx)).toEqual([]);
      const spent = f.credits();
      loadStationFreight(f.ctx, {
        freightId: JSON.stringify([
          "me",
          "test:keystone",
          "part.rcs.sm",
          "common",
        ]),
        shipId: "wren",
        operationId: "b",
      });
      expect(f.items("part.rcs.sm")).toHaveLength(1);
      expect(f.credits()).toBe(spent);
    });
    it("never go to somebody else's ship or one that is only waiting", () => {
      dock(1200, "wren", "hold");
      dock(1200, "other");
      f.db.ship.id.update({
        id: "other",
        owner: Identity.fromString("2".repeat(64)),
      });
      f.buy("engines", ENGINE, 1, 5500);
      expect(f.items(ENGINE)).toEqual([]);
      expect(() => load("a")).toThrow(/Dock your ship/);
      expect(() => load("b", "other")).toThrow(/Dock your ship/);
      f.db.stationFreight.id.update({
        ...f.db.stationFreight.iter()[0],
        characterId: "you",
      });
      expect(ownStationFreight(f.ctx)).toEqual([]);
    });
  });
  it("serves nobody while its section has too little power", () => {
    moor();
    at("guns", shopLayout(KEYSTONE, weapons)!.desks[0]!.at);
    const open = () =>
      visibleStationShops(f.ctx).find((s) => s.shopId === "weapons")!.open;
    const power = (level: string) =>
      f.db.stationSectionPower.id.update({
        id: "s1/market",
        stationId: "s1",
        sectionId: "market",
        level,
        // Doors and lifts still move while the shops go without.
        motion: level !== "emergency",
        sinceMicros: 0n,
      });
    f.buy("weapons", "rifle", 1, 720);
    const [rifle] = f.items("rifle");
    for (const level of ["low", "emergency"]) {
      power(level);
      expect(open()).toBe(false);
      const before = f.snapshot();
      expect(() => f.buy("weapons", "rifle", 1, 720)).toThrow(/no power/);
      expect(() => f.sell("weapons", rifle.id, 288n)).toThrow(/no power/);
      expect(f.snapshot()).toBe(before);
    }
    power("mains");
    expect(open()).toBe(true);
    f.sell("weapons", rifle.id, 288n);
  });
  it("keeps paid freight until the Freight exchange has power again", () => {
    f.buy("engines", "part.rcs.sm", 1, 900);
    const [waiting] = f.db.stationFreight.iter();
    moor();
    const freight = shopLayout(KEYSTONE, stationShop("freight")!)!;
    at(freight.rooms[0]!, freight.desks[0]!.at);
    const section = stationSections(KEYSTONE_PLAN)!.ofRoom.get(
      freight.rooms[0]!,
    )!;
    f.db.stationSectionPower.insert({
      id: `s1/${section}`,
      stationId: "s1",
      sectionId: section,
      level: "low",
      motion: true,
      sinceMicros: 0n,
    });
    expect(() =>
      loadStationFreight(f.ctx, {
        freightId: waiting.id,
        shipId: "wren",
        operationId: "dark",
      }),
    ).toThrow(/no power/);
    expect(f.db.stationFreight.iter()).toHaveLength(1);
  });
  it("writes down every change of the wallet", () => {
    f.buy("weapons", "rifle", 1, 720);
    f.sell("weapons", f.items("rifle")[0].id, 288n);
    expect(
      f.db.currencyChange
        .iter()
        .map((c: any) => [c.reason, c.currency, c.delta, c.balance]),
    ).toEqual([
      ["test-allowance", "credits", 25_000n, 25_000n],
      ["shop-buy", "credits", -720n, 24_280n],
      ["shop-sell", "credits", 315n, 24_595n],
    ]);
  });
  it("sells for Chits at the quartermaster, bound to the buyer", () => {
    const offer = (quality: string) =>
      shopOffers(stationShop("orion-quartermaster")!).find(
        (o) => o.definitionId === "postern-ballistic" && o.quality === quality,
      )!;
    const { price } = offer("uncommon");
    const buy = (quality = "uncommon") =>
      f.buy(
        "orion-quartermaster",
        "postern-ballistic",
        1,
        offer(quality).price,
        { quality },
      );
    // Credits buy nothing here.
    expect(() => buy()).toThrow(/Not enough Chits/);
    changeMoney(f.ctx, f.db.character.id.find("me"), {
      currency: "chits:federation",
      delta: 500n,
      earned: 100n,
      reason: "grant",
      operationId: "g",
    });
    buy();
    const [gun] = f.items("postern-ballistic");
    expect(f.db.itemRoll.itemId.find(gun.id)).toMatchObject({
      quality: "uncommon",
    });
    expect(f.db.itemBinding.itemId.find(gun.id)).toMatchObject({
      characterId: "me",
    });
    expect(f.credits()).toBe(25_000n);
    const chits = () => f.db.characterCurrency.iter()[0];
    // Spending does not lower what was earned.
    expect(chits()).toMatchObject({
      balance: 500n - BigInt(price),
      earned: 100n,
    });
    expect(() => buy("rare")).toThrow(/Earn more Chits/);
    f.db.characterCurrency.id.update({
      ...chits(),
      earned: BigInt(offer("rare").opensAt!),
    });
    buy("rare");
    expect(f.items("postern-ballistic")).toHaveLength(2);
    // Nobody turns them into credits.
    expect(ownResaleOffers(f.ctx)).toEqual([]);
    expect(() => f.sell("orion-quartermaster", gun.id, 1n)).toThrow();
  });
  it("does no business with an enemy of the faction", () => {
    changeMoney(f.ctx, f.db.character.id.find("me"), {
      currency: "chits:federation",
      delta: 500n,
      reason: "grant",
      operationId: "g",
    });
    f.db.factionStance.insert({
      key: "f:federation/p:me",
      standing: 0,
      atWar: true,
    });
    const before = f.snapshot();
    expect(() =>
      f.buy("orion-quartermaster", "wardrobe-uniform-command", 1, 10),
    ).toThrow(/at war/);
    expect(f.snapshot()).toBe(before);
    f.buy("weapons", "rifle", 1, 720);
    f.db.factionStance.key.delete("f:federation/p:me");
    f.buy("orion-quartermaster", "wardrobe-uniform-command", 1, 10);
    expect(f.db.characterCurrency.iter()[0].balance).toBe(490n);
  });
  it("lets staff shut a shop and nobody else", () => {
    const shut = { stationId: "test:keystone", shopId: "weapons", open: false };
    expect(() => setStationShopOpen(f.ctx, shut)).toThrow(/staff/);
    f.db.stationTester.insert({ owner });
    setStationShopOpen(f.ctx, shut);
    expect(() => f.buy("weapons", "rifle", 1, 720)).toThrow(/closed/);
    setStationShopOpen(f.ctx, { ...shut, open: true });
    f.buy("weapons", "rifle", 1, 720);
  });
});
