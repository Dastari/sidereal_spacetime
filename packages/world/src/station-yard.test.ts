import { layScrap, stageParcel } from "./salvage";
import { beforeAll, expect, it } from "vitest";
import * as worldModule from "./index";
import { REPAIR_RECIPES } from "@sidereal/content/industry-core";
import { SHIP_COVERS } from "@sidereal/content/ship-covers";
import { SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import { CREDITS } from "@sidereal/content/currencies";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { KEYSTONE_FURNISH } from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { stationShop } from "@sidereal/content/station-shops";
import { YARD_SHIPS } from "@sidereal/content/yard-ships";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import { wingToStation } from "@sidereal/sim/station-structure";
import { usedShip, yardShip } from "@sidereal/sim/station-yard";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { ownStationBerths } from "./station-docking";
import { setUpShelves } from "./station-economy";
import { crateOnGrid } from "./ship-stores-fit";
import { placeOnStation, returnToShip } from "./station-plan-host";
import { stepYard, visibleYardShips } from "./station-yard";
import { changeMoney } from "./wallet";
import { ownYardOffers } from "./yard-sale";

const STATION = "yard-keystone";
const catalog = defaultPrefabComponentCatalog();
const unharmed = { voxels: [], components: [] };
let world: ReturnType<typeof createWorldTestContext>;
let session: ReturnType<typeof world.connectDevPlayer>;
let me: string, wren: string;
const db = () => world.harness.db as any;
const run = <T>(f: (ctx: any) => T) =>
  world.harness.withReducerTx(session.auth, f);
const operator = <T>(f: (ctx: any) => T) =>
  world.harness.withReducerTx(world.operatorAuth, f);
const [curlew, telfer] = YARD_SHIPS as [string, string, string];
const price = yardShip(curlew)!.price;
const buy = (operationId: string, prefabId = curlew, credits = price) =>
  run((ctx) =>
    worldModule.buyYardShip(ctx, {
      ...{ prefabId, operationId },
      expectedCredits: BigInt(credits),
    }),
  );
const credits = () => db().characterWallet.characterId.find(me)?.credits ?? 0n;
const pay = (delta: bigint) =>
  operator((ctx) =>
    changeMoney(ctx, ctx.db.character.id.find(me), {
      ...{ currency: CREDITS, delta, reason: "test" },
      operationId: `pay-${delta}`,
    } as never),
  );
const myShips = () =>
  [...db().gameShipAccess.iter()].filter((a: any) => a.characterId === me);

beforeAll(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_WREN_PLAN_PIN);
  session = world.connectDevPlayer("yard-buyer");
  ({ characterId: me, shipId: wren } = world.enterPlayer(session, "Buyer"));
  const layout = shopLayout(
    { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
    stationShop(SHIP_BUILD_SHOP_ID)!,
  )!;
  const wing = KEYSTONE_PLAN.wings.find((w) => w.id === layout.wing)!;
  const [x, y] = wingToStation(wing, layout.desks[0]!.at);
  operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      ...{ stationId: STATION, planId: KEYSTONE_PLAN.id, name: "Keystone" },
      planRevision: KEYSTONE_PLAN.revision,
      systemId: (shipMotionOf(ctx.db, wren) as any).systemId,
      ...{ factionId: "", x: 5_000, y: 5_000, heading: 0.5, stage: "public" },
      ...{ revision: 1n, updatedMicros: 0n },
    });
    setUpShelves(ctx, STATION, KEYSTONE_PLAN.id);
    expect(placeOnStation(ctx, me, STATION, { deck: layout.deck, x, y })).toBe(
      true,
    );
  });
}, 120_000);

it("sells the ship that is ready once, moored at a berth, and builds the next from the shelves", () => {
  // The page is there at once, before the yard has worked for an hour.
  expect(run(visibleYardShips).map(({ stock }) => stock)).toEqual([
    ...YARD_SHIPS.map((_, i) => (i ? 0 : 1)),
  ]);
  expect(() => buy("poor")).toThrow(/credits/);
  expect(myShips()).toHaveLength(1);
  pay(BigInt(price) * 2n);
  expect(() => buy("cheap", curlew, 1)).toThrow(/price/);
  expect(() => buy("early", telfer, yardShip(telfer)!.price)).toThrow(/none/);
  expect(() => buy("other", "fed.s.wren-plan")).toThrow(/does not build/);

  const before = credits();
  buy("one");
  buy("one");
  expect(before - credits()).toBe(BigInt(price));
  expect(myShips()).toHaveLength(2);
  const shipId = myShips().find((a: any) => a.shipId !== wren)!.shipId;
  const [berth] = run(ownStationBerths).filter((b) => b.shipId === shipId);
  expect(berth).toMatchObject({ stationId: STATION, phase: "docked" });
  // One empty crate stands on its cargo grid.
  const crates = [...db().shipCargoContainer.by_ship.filter(shipId)];
  expect(crates.map((c: any) => c.sizeClass)).toEqual([
    yardShip(curlew)!.crate,
  ]);
  expect([...db().inventoryItem.by_container.filter(crates[0].id)]).toEqual([]);
  // The player stays where they are, and their own ship as well.
  expect(db().stationVisit.characterId.find(me)?.stationId).toBe(STATION);
  const motion = shipMotionOf(db(), shipId) as any;
  expect(Math.hypot(motion.x - 5_000, motion.y - 5_000)).toBeLessThan(400);
  // Held there: the doors open to the station, and the world does not move it.
  world.stepWorldTicks(120);
  const [later] = run(ownStationBerths).filter((b) => b.shipId === shipId);
  expect(later!.phase).toBe("docked");
  expect(shipMotionOf(db(), shipId)).toMatchObject({
    x: motion.x,
    y: motion.y,
  });
  expect(db().stationBerthClaim.shipId.find(shipId).doorOpened).toBe(true);
  expect(() => buy("two")).toThrow(/none/);

  // A fighter with its small hatch finds a berth too, and it is the last ship that they may own.
  const vireo = "fed.xs.fighter-plan";
  pay(BigInt(yardShip(vireo)!.price) * 2n);
  operator((ctx) => {
    for (const r of [...ctx.db.stationYard.iter()])
      if (r.prefabId === vireo)
        ctx.db.stationYard.id.update({ ...r, stock: 2 });
  });
  buy("fighter", vireo, yardShip(vireo)!.price);
  const fighter = myShips()
    .map((a: any) => a.shipId)
    .find((id) => id !== wren && id !== shipId);
  world.stepWorldTicks(120);
  expect(run(ownStationBerths).find((b) => b.shipId === fighter)).toMatchObject(
    { stationId: STATION, phase: "docked" },
  );
  expect(db().stationBerthClaim.shipId.find(fighter).doorOpened).toBe(true);
  expect(() => buy("fourth", vireo, yardShip(vireo)!.price)).toThrow(/most/);

  const metal = () =>
    [...db().stationShopStock.iter()].reduce(
      (sum: number, r: any) => sum + r.quantity,
      0,
    );
  operator((ctx) => {
    for (const r of [...ctx.db.stationShopStock.iter()])
      if (r.definitionId === "iron-ingot")
        ctx.db.stationShopStock.id.update({ ...r, quantity: 2_400 });
  });
  const inWork = () =>
    run(visibleYardShips).reduce((sum, y) => sum + y.doneKg, 0);
  const full = metal(),
    begun = inWork();
  operator((ctx) => stepYard(ctx, STATION, KEYSTONE_PLAN.id));
  expect(inWork()).toBeGreaterThan(begun);
  expect(full - metal()).toBe(inWork() - begun);
}, 120_000);

it("buys an empty ship back: the money is the station's, and all of the ship is on the shelves", () => {
  const offers = () =>
    new Map(run(ownYardOffers).map((o) => [o.name, o] as const));
  const [small, other] = run(ownYardOffers).map((o) => o.shipId) as [
    string,
    string,
  ];
  const offer = (id: string) =>
    [...offers().values()].find((o) => o.shipId === id)!;
  const sell = (shipId: string, operationId: string, credits = 1n) =>
    run((ctx) =>
      worldModule.sellShipToYard(ctx, {
        ...{ shipId, operationId, expectedCredits: credits },
      }),
    );
  // The ship they came with flies outside, so it is not offered.
  expect(offers().size).toBe(2);
  expect(() => sell(wren, "far")).toThrow(/your own ship at a berth/);

  // Nobody else's ship, not with somebody or something in it.
  operator((ctx) => {
    const row = ctx.db.gameShipAccess.shipId.find(small);
    ctx.db.gameShipAccess.shipId.update({ ...row, characterId: "other" });
  });
  expect(() => sell(small, "theirs")).toThrow(/your own ship/);
  operator((ctx) => {
    const row = ctx.db.gameShipAccess.shipId.find(small);
    ctx.db.gameShipAccess.shipId.update({ ...row, characterId: me });
    const seat = ctx.db.station.shipId.find(small);
    ctx.db.station.id.update({ ...seat, occupantId: "other" });
  });
  expect(() => sell(small, "aboard")).toThrow(/still aboard/);
  const thing = { id: "left-gun", containerId: "left-box", quantity: 3 };
  operator((ctx) => {
    const seat = ctx.db.station.shipId.find(small);
    ctx.db.station.id.update({ ...seat, occupantId: undefined });
    const [any] = [...ctx.db.inventoryContainer.iter()];
    const [item] = [...ctx.db.inventoryItem.iter()];
    ctx.db.inventoryContainer.insert({
      ...{ ...any, id: "left-box", shipId: small, name: "EVA suit locker" },
      ...{ parentItemId: "", carried: false, characterId: "" },
    });
    const [scope] = [...ctx.db.inventoryContainerScope.iter()];
    ctx.db.inventoryContainerScope.insert({
      ...{ ...scope, containerId: "left-box", instanceId: small },
      placedObjectId: `${small}:deck:lock/shipyard.equipment.wall-locker`,
    });
    ctx.db.inventoryItem.insert({ ...item, ...thing, equipmentSlot: "" });
  });
  // The bottles stay fitted during the sale. A spare in an ordinary locker is still cargo.
  const fitted = [...db().inventoryContainer.by_ship.filter(small)].flatMap(
    (box: any) =>
      [...db().inventoryItem.by_container.filter(box.id)].filter(
        (item: any) =>
          item.definitionId === "fire-extinguisher" && item.id !== thing.id,
      ),
  );
  expect(fitted).toHaveLength(2);
  operator((ctx) =>
    ctx.db.inventoryItem.id.update({
      ...ctx.db.inventoryItem.id.find(thing.id),
      definitionId: "fire-extinguisher",
    }),
  );
  expect(offer(small).refusal).toMatch(/Still aboard: 3 things in Suit locker/);
  expect(() => sell(small, "full")).toThrow(/Suit locker/);
  operator((ctx) => {
    ctx.db.inventoryItem.id.delete("left-gun");
    ctx.db.inventoryContainer.id.delete("left-box");
    ctx.db.inventoryContainerScope.containerId.delete("left-box");
  });

  // As if they had come in it: afterwards the other ship is the one they leave in.
  operator((ctx) => {
    const visit = ctx.db.stationVisit.characterId.find(me);
    ctx.db.stationVisit.characterId.update({ ...visit, returnShipId: small });
    const admission = ctx.db.worldAdmission.characterId.find(me);
    ctx.db.worldAdmission.characterId.update({ ...admission, shipId: small });
    const purse = ctx.db.stationEconomy.stationId.find(STATION);
    ctx.db.stationEconomy.stationId.update({ ...purse, purse: 24_000n });
  });
  const parcel = operator((ctx) => {
    layScrap(
      ctx,
      {
        sourceId: "waiting",
        systemId: "test",
        x: 100,
        y: 100,
        sourceName: "Scrap",
        theme: "",
        debris: "hull:400",
      },
      { "iron-ingot": 3 },
      24,
    );
    const pile = [...ctx.db.salvageContainer.by_system.filter("test")].find(
      (p) => p.sourceId === "waiting",
    )!;
    const deck = [...ctx.db.constructionDeck.by_instance.filter(small)][0]!;
    return stageParcel(ctx, pile.id, small, deck.id, [1, 1]);
  });
  // A crate carried off at the hatch is not part of the ship sold to the yard.
  const buyer = db().character.id.find(me),
    visit = db().stationVisit.characterId.find(me);
  const held = run((ctx) => {
    const id = crateOnGrid(
      ctx,
      wren,
      [{ sizeClass: "cargo-crate-quarter", label: "Hand luggage" }],
      true,
    )!;
    const root = ctx.db.inventoryContainerScope.containerId.find(id);
    expect(
      returnToShip(ctx, me, { shipId: wren, x: root.accessX, y: root.accessY }),
    ).toBe(true);
    worldModule.liftLoad(ctx, { kind: "crate", id });
    return id;
  });
  const ashore = () =>
    operator((ctx) =>
      expect(
        placeOnStation(ctx, me, STATION, {
          deck: visit.deck,
          x: buyer.localX,
          y: buyer.localY,
        }),
      ).toBe(true),
    );
  ashore();
  operator((ctx) =>
    expect(returnToShip(ctx, me, { shipId: small, x: 0, y: 0 })).toBe(true),
  );
  expect(db().shipCargoContainer.id.find(held).shipId).toBe(small);
  ashore();
  expect(db().shipCargoContainer.id.find(held).shipId).toBe("");
  const { credits: worth, refusal } = offer(small);
  expect(refusal).toBe("");
  expect(worth).toBeGreaterThan(5_000n);
  const purse = () => db().stationEconomy.stationId.find(STATION).purse;
  const stock = () =>
    [...db().stationShopStock.iter()]
      // The depots in open space have shelves as well, and fuel is no item.
      .filter(
        (r) => r.shopKey.includes(STATION) && r.definitionId !== SHIP_FUEL_ID,
      )
      .reduce(
        (sum: number, r: any) =>
          sum + r.quantity * (inventoryDefinition(r.definitionId)?.massKg ?? 1),
        0,
      );
  const before = { mine: credits(), purse: purse(), stock: stock() };
  // What its owner put into it is not of the ship: a drone bay with two kits, a drone and a batch
  // begun, covers, the material of lines they laid, and a part on a mount frame.
  const [cover] = SHIP_COVERS,
    [mount] = shipPrefabBinding(db(), small)!.doc.mounts;
  operator((ctx) => {
    const micros = { fittedMicros: 0n },
      drone = { slot: 0, position: [0, 0, 0], phase: "docked", workMs: 0 };
    ctx.db.shipRepairBay.insert({
      ...{ deviceId: "bay", shipId: small, mountId: `mount:${mount!.id}` },
      ...{ enabled: true, revision: 1n },
      stateJson: JSON.stringify({
        stock: { "patch-kit": 2, "alloy-sheet": 3 },
        bench: {
          facility: "fabricator_sm",
          job: { escrow: { "alloy-sheet": 1, "pressure-seal": 1 } },
        },
        bay: { drones: [{ ...drone, carryingPatch: true, carriedKits: 3 }] },
      }),
    });
    ctx.db.shipCover.insert({
      ...{ key: `${small}/${cover!.kind}`, shipId: small, kind: cover!.kind },
      ...{ itemId: "cover-item", source: "", ...micros },
    });
    ctx.db.shipServiceGraphState.insert({
      ...{ shipId: small, revision: 1n, updatedMicros: 0n },
      ...{ paidJson: '{"copper-cathode":7}', craftedJson: "[]" },
    });
    const [item] = [...ctx.db.inventoryItem.iter()];
    ctx.db.inventoryItem.insert({
      ...{ ...item, id: "own-shield", definitionId: "shield-emitter" },
      ...{ characterId: "", containerId: "", equipmentSlot: "", quantity: 1 },
    });
    ctx.db.shipMountSlot.insert({
      ...{ key: `${small}/own`, shipId: small, mountId: "own", deckId: "d" },
      ...{ frameKind: "hull.face.sm", socketedItemId: "own-shield" },
      ...{ componentDefinitionId: "shield-emitter.sm", installedMicros: 0n },
      revision: 1n,
    });
  });
  expect(() => sell(small, "more", worth + 1n)).toThrow(/price/);
  sell(small, "sold", worth);
  sell(small, "sold", worth);
  expect(credits() - before.mine).toBe(worth);
  const waits = Object.fromEntries(
    [...db().stationFreight.by_character.filter(me)].map((r: any) => [
      r.definitionId,
      r.quantity,
    ]),
  );
  expect(db().salvageContainer.id.find(parcel)).toBeFalsy();
  expect(waits).toMatchObject({
    "iron-ingot": 3,
    ...{ "patch-kit": 5, "alloy-sheet": 4, "pressure-seal": 1 },
    ...REPAIR_RECIPES["repair-drone"].inputs,
    ...{ [cover!.id]: 1, "copper-cathode": 7, "shield-emitter": 1 },
  });
  expect(db().inventoryItem.id.find("own-shield")).toBeFalsy();
  expect(before.purse - purse()).toBe(worth);
  const design = YARD_SHIPS.map((id) => yardShip(id)!).find(
    (y) =>
      BigInt(
        usedShip(y.prefab, catalog, unharmed, y.crate ? [y.crate] : []).credits,
      ) === worth,
  )!;
  expect(Math.abs(stock() - before.stock - design.massKg)).toBeLessThan(12);
  // Buying it and selling it back loses, crate and all.
  expect(worth).toBeLessThan(BigInt(design.price));
  expect(db().stationVisit.characterId.find(me).returnShipId).toBe(other);
  expect(db().worldAdmission.characterId.find(me).shipId).toBe(other);

  expect(db().crewCarry.characterId.find(me)?.subjectId).toBe(held);
  expect(db().shipCargoContainer.id.find(held)?.shipId).toBe("");

  operator((ctx) => expect(returnToShip(ctx, me)).toBe(true));
  expect(db().shipCargoContainer.id.find(held)?.shipId).toBe(other);
  ashore();
  // Nothing of it stays behind but the books, and the world goes on without it.
  world.stepWorldTicks(60);
  // (The mark of its parts stays, so that no process goes on with rows it kept: one short row.)
  const books =
    /Receipt|Archive|stationStockChange|currencyChange|Lifecycle|lifecycle|shipBuild$|viewMark/;
  const left = Object.keys(db()).filter(
    (table) =>
      !books.test(table) &&
      [...(db()[table]?.iter?.() ?? [])].some((row: any) =>
        Object.values(row).some(
          (v) => typeof v === "string" && v.includes(small),
        ),
      ),
  );
  expect(left).toEqual([]);

  // A free one says so first, and is worth nothing to the yard.
  operator((ctx) =>
    ctx.db.shipIssue.insert({
      ...{ shipId: other, issuedJson: "{}", keptJson: "{}" },
    }),
  );
  expect(offer(other)).toMatchObject({ credits: 0n });
  expect(offer(other).refusal).toMatch(/given to you for free/);
  operator((ctx) => ctx.db.shipIssue.shipId.delete(other));
  // It would be the last one here.
  expect(offer(other).refusal).toMatch(/Another ship of yours/);
  expect(() => sell(other, "last")).toThrow(/Another ship of yours/);
}, 120_000);
