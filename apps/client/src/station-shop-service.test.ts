import { shopOffers, stationShop } from "@sidereal/content/station-shops";
import type { DbConnection } from "@sidereal/net";
import { beforeEach, expect, it, vi } from "vitest";
import {
  openStationShopService,
  shopOfPanel,
  shopsInReach,
} from "./station-shop-service";

const windows = vi.hoisted(() => ({
  read: undefined as any,
  actions: undefined as any,
  kind: "",
}));
vi.mock("@sidereal/canvas-ui/shop-window", () => ({
  createShopWindow: (read: unknown, actions: unknown) => (
    Object.assign(windows, { read, actions, kind: "full" }),
    { dispose() {} }
  ),
}));
vi.mock("@sidereal/canvas-ui/shop-kiosk", () => ({
  createKioskWindow: (read: unknown, actions: unknown) => (
    Object.assign(windows, { read, actions, kind: "kiosk" }),
    { dispose() {} }
  ),
}));

const NOW = 1_800_000_000_000;
const rows = (list: unknown[] = []) => ({
  iter: () => list[Symbol.iterator](),
});
function world(
  shopId: string,
  patch: Record<string, unknown[]> = {},
  stationId = "test:keystone",
) {
  const buyShopItem = vi.fn(async (_: unknown) => {}),
    sellShopItem = vi.fn(async (_: unknown) => {}),
    claimTestAllowance = vi.fn(async (_: unknown) => {});
  const db = {
    ownActiveCharacter: rows([{ characterId: "me" }]),
    ownCharacters: rows([{ id: "me", connected: true }]),
    visibleStationShops: rows([
      { id: "a", stationId, planId: "keystone", shopId, open: true },
    ]),
    visibleShopShelves: rows(),
    ownResaleOffers: rows(),
    ownCharacterWallet: rows([
      { characterId: "me", credits: 900n, revision: 1n },
    ]),
    ownConstructionGrants: rows(),
    ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, rows(v)])),
  };
  const connection = {
    isActive: true,
    db,
    reducers: { buyShopItem, sellShopItem, claimTestAllowance },
  } as unknown as DbConnection;
  const invalidate = vi.fn();
  const service = openStationShopService(connection, shopId, {
    close: vi.fn(),
    invalidate,
    inventory: () =>
      ({
        revision: "41",
        items: [{ id: "gun", definitionId: "rifle" }],
      }) as never,
    look: () => ({}),
    reducedMotion: () => false,
    now: () => NOW,
  })!;
  return {
    service,
    connection,
    buyShopItem,
    sellShopItem,
    claimTestAllowance,
    invalidate,
  };
}
const settled = () => new Promise((done) => setTimeout(done));
beforeEach(() =>
  Object.assign(windows, { read: undefined, actions: undefined, kind: "" }),
);

it("opens the small window for a kiosk and the full one for a shop", () => {
  world("kiosk-1");
  expect(windows.kind).toBe("kiosk");
  world("weapons");
  expect(windows.kind).toBe("full");
  expect(windows.read().name).toBe(stationShop("weapons")!.name);
});
it("lists only shops the server sent, and ignores ones it does not know", () => {
  const { connection } = world("weapons", {
    visibleStationShops: [
      { shopId: "weapons", planId: "keystone" },
      { shopId: "from-a-newer-server", planId: "keystone" },
    ],
  });
  const list = shopsInReach(connection);
  expect(list.map((s) => shopOfPanel(s.id))).toEqual(["weapons"]);
  expect(shopOfPanel("cargo")).toBeUndefined();
  expect(shopsInReach(null)).toEqual([]);
});
it("shows a full shelf where there is no row, and restocks by the clock", () => {
  const offer = shopOffers(stationShop("weapons")!)[0]!;
  const left = (minutesAgo: number) => {
    world("weapons", {
      visibleShopShelves: [
        {
          shopId: "weapons",
          definitionId: offer.definitionId,
          quantity: 0,
          sinceMicros: BigInt(NOW - minutesAgo * 60_000) * 1000n,
        },
      ],
    });
    return windows.read().goods[0].left;
  };
  expect(left(1)).toBe(0);
  expect(left(11)).toBe(Math.min(offer.batch, offer.full));
  expect(left(60 * 24)).toBe(offer.full);
});
it("sends the price shown and the inventory revision, one order at a time", async () => {
  const w = world("weapons");
  windows.actions.buy("rifle", 1, 720);
  windows.actions.buy("rifle", 1, 720);
  expect(windows.read().pending).toBe(true);
  expect(w.buyShopItem).toHaveBeenCalledTimes(1);
  expect(w.buyShopItem.mock.calls[0]![0]).toMatchObject({
    shopId: "weapons",
    definitionId: "rifle",
    quantity: 1,
    expectedUnitPrice: 720n,
    expectedRevision: 41n,
  });
  await settled();
  expect(windows.read()).toMatchObject({
    pending: false,
    notice: { tone: "success" },
  });
  windows.actions.buy("rifle", 1, 720);
  await settled();
  const ids = w.buyShopItem.mock.calls.map(
    (c) => (c[0] as { operationId: string }).operationId,
  );
  expect(new Set(ids).size).toBe(2);
});
it("says why the server refused", async () => {
  const w = world("weapons");
  w.buyShopItem.mockRejectedValueOnce(new Error("not enough credits"));
  windows.actions.buy("rifle", 1, 720);
  await settled();
  expect(windows.read().notice).toEqual({
    text: "Not enough credits",
    tone: "danger",
  });
});
it("offers for resale only what is still carried", async () => {
  const w = world("weapons", {
    ownResaleOffers: [
      { itemId: "gun", credits: 240n },
      { itemId: "gone", credits: 5n },
    ],
  });
  expect(windows.read().resale).toMatchObject([
    { itemId: "gun", credits: 240 },
  ]);
  windows.actions.sell("gun", 240);
  await settled();
  expect(w.sellShopItem.mock.calls[0]![0]).toMatchObject({
    itemId: "gun",
    expectedCredits: 240n,
    expectedRevision: 41n,
  });
});
it("shows test credits to a developer only, and no goods once out of reach", () => {
  world("weapons", {}, "station-7");
  expect(windows.read().allowance).toBe(false);
  world(
    "weapons",
    {
      ownConstructionGrants: [{ capability: "instance.spawn", revoked: false }],
    },
    "station-7",
  );
  expect(windows.read().allowance).toBe(true);
  world("weapons", { visibleStationShops: [] });
  expect(windows.read()).toMatchObject({
    allowance: false,
    closed: "Too far from the counter",
  });
});
it("does not touch the screen after it closed", async () => {
  const w = world("weapons");
  windows.actions.buy("rifle", 1, 720);
  w.service.dispose();
  const drawn = w.invalidate.mock.calls.length;
  await settled();
  expect(w.invalidate.mock.calls.length).toBe(drawn);
});
