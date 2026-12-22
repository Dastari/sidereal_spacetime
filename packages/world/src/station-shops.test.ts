import { beforeEach, describe, expect, it, vi } from "vitest";
import { Identity } from "spacetimedb";
vi.mock("spacetimedb/server", () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return {
    SenderError: class extends Error {},
    Range: class {},
    table: () => ({}),
    t: new Proxy({}, { get: () => () => chain }),
  };
});
vi.mock("./auth", () => ({ requireGame: () => {}, canReadGame: () => true }));
const place = vi.hoisted(() => ({ now: undefined as any }));
vi.mock("./station-shop-place", async (original) => ({
  ...(await original<object>()),
  shopPlace: () => place.now,
}));
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { issuePersonalKit } from "./personal-kit";
import {
  itemDefinitionTestTables,
  lifecycleTestTables,
} from "./lifecycle-test-tables";
import {
  buyShopItem,
  claimTestAllowance,
  ownResaleOffers,
  sellShopItem,
  setStationShopOpen,
  visibleShopShelves,
  visibleStationShops,
} from "./station-shops";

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
          v?.isEqual ? v.isEqual(r[column]) : r[column] === v,
        ),
    };
  return t;
}
const owner = Identity.fromString("1".repeat(64));
const MINUTE = 60_000_000n;
const weapons = stationShop("weapons")!;
const everywhere = { stationId: "s1", plan: KEYSTONE_PLAN };

function fixture() {
  const mine = { by_character: "characterId" };
  const db: any = {
    ...lifecycleTestTables(),
    ...itemDefinitionTestTables(),
    character: table("id", { by_ship: "shipId", by_owner: "owner" }),
    constructionFlightBinding: table("shipId"),
    constructionGrant: table("id", { by_principal: "principal" }),
    constructionLocation: table("characterId"),
    inventoryItem: table("id", mine),
    inventoryContainer: table("id", mine),
    inventoryItemMembership: table("itemId"),
    inventoryContainerScope: table("containerId"),
    inventoryState: table("characterId"),
    inventoryReceipt: table("id", mine),
    inventoryHotbar: table("id", mine),
    storageBinding: table("id", mine),
    weaponEnergy: table("itemId"),
    characterWallet: table("characterId"),
    stationCommerceReceipt: table("id", { by_actor: "actorId" }),
    stationShopStock: table("id", { by_shop: "shopKey" }),
    stationShopState: table("shopKey"),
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
    newUuidV4: () => ({ toString: () => `id-${++n}` }),
  };
  issuePersonalKit(ctx, "me");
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
      quantity,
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
  place.now = everywhere;
  f = fixture();
  claimTestAllowance(f.ctx, { operationId: "a" });
});

describe("station shops", () => {
  it("sells a rifle: credits, bag, pin, shelf and receipt change together", () => {
    f.buy("weapons", "rifle", 1, 720);
    const [rifle] = f.items("rifle");
    expect(rifle).toMatchObject({ characterId: "me", quantity: 1 });
    expect(f.credits()).toBe(24_280n);
    expect(f.db.inventoryItemPin.itemId.find(rifle.id).source).toBe("shop");
    expect(f.db.inventoryItemMembership.itemId.find(rifle.id)).toBeTruthy();
    expect(visibleShopShelves(f.ctx)).toMatchObject([
      { shopId: "weapons", definitionId: "rifle", quantity: 3 },
    ]);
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
    expect(() => f.buy("engines", "rifle", 1, 720)).toThrow(/closed/);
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
        f.db.stationShopStock.rows.clear();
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
    f.sell("general", bought.id, offer.credits);
    expect(inside()).toHaveLength(0);
    expect(f.credits()).toBe(25_000n - 63n + offer.credits);
  });
  it("buys back what it sold for less, puts it on the shelf, and never issued goods", () => {
    f.buy("weapons", "rifle", 1, 720);
    const rifle = f.items("rifle")[0];
    expect(ownResaleOffers(f.ctx)).toEqual([
      { itemId: rifle.id, credits: 288n },
    ]);
    expect(() => f.sell("weapons", rifle.id, 9999n)).toThrow(/price/);
    f.sell("weapons", rifle.id, 288n);
    expect(f.items("rifle")).toHaveLength(0);
    expect(f.db.inventoryItemPin.itemId.find(rifle.id)).toBeFalsy();
    expect(f.credits()).toBe(24_568n);
    expect(visibleShopShelves(f.ctx)).toEqual([]);
    const issued = f.items("carbine")[0];
    expect(() => f.sell("weapons", issued.id, 1n)).toThrow(/do not buy/);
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
    const layout = shopLayout(KEYSTONE_PLAN, weapons)!;
    const at = (room: string, point: number[]) =>
      (place.now = { ...everywhere, visitor: { room, at: point } });
    at("guns", layout.desks[0]!.at);
    f.buy("weapons", "rifle", 1, 720);
    at("promw", layout.desks[0]!.at);
    expect(visibleStationShops(f.ctx).map((s) => s.shopId)).toEqual([
      "noodle-bar",
      "kiosk-7",
    ]);
    expect(() => f.buy("weapons", "rifle", 1, 720)).toThrow(/counter/);
    at("guns", [92, 88.5]);
    expect(visibleStationShops(f.ctx)).toMatchObject([{ shopId: "weapons" }]);
    expect(() => f.buy("weapons", "rifle", 1, 720)).toThrow(/counter/);
    // On a real station only a developer gets test credits.
    expect(() => claimTestAllowance(f.ctx, { operationId: "d" })).toThrow(
      /developers/,
    );
  });
  it("shows and sells nothing where there is no shop", () => {
    place.now = undefined;
    expect(visibleStationShops(f.ctx)).toEqual([]);
    expect(ownResaleOffers(f.ctx)).toEqual([]);
    expect(() => f.buy("weapons", "rifle", 1, 720)).toThrow(/no shop/);
    expect(() => claimTestAllowance(f.ctx, { operationId: "e" })).toThrow(
      /no shop/,
    );
  });
  it("lets staff shut a shop and nobody else", () => {
    const shut = { stationId: "s1", shopId: "weapons", open: false };
    expect(() => setStationShopOpen(f.ctx, shut)).toThrow(/staff/);
    f.db.constructionGrant.insert({
      id: "g",
      principal: owner,
      capability: "instance.spawn",
      revoked: false,
      expiresMicros: 10n * MINUTE,
    });
    setStationShopOpen(f.ctx, shut);
    expect(() => f.buy("weapons", "rifle", 1, 720)).toThrow(/closed/);
    setStationShopOpen(f.ctx, { ...shut, open: true });
    f.buy("weapons", "rifle", 1, 720);
  });
});
