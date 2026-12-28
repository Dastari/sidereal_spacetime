/** A player builds a production line in the cargo wing of their Bastion (#699). */
import { beforeEach, expect, test, vi } from "vitest";
import type { Bill } from "@sidereal/content/industry-core";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { manufacturingCatalog } from "@sidereal/content/manufacturing";
import { prefabById } from "@sidereal/content/prefabs";
import {
  addBills,
  BUILD_PRICES,
  buildRooms,
  snapFixture,
  type BuildEdit,
} from "@sidereal/sim/factory-build";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import type { VesselCommand } from "@sidereal/sim/vessel-edit";
import { shipToPlanMetres } from "@sidereal/sim/prefab-deck-objects";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import * as worldModule from "./index";
import { resolveShotImpact } from "./combat-impact";
import { readConstructionFlightInput } from "./construction-flight-input";
import { LINE_ABOARD } from "./factory-floor-space";
import {
  designAfter,
  matchStorage,
  moveStorage,
  nextRevision,
  rebuild,
  settleStorage,
  shipInBerth,
} from "./ship-build";
import {
  availableMaterials,
  reserveAvailableMaterials,
} from "./ship-build-queue";
import { fitPartBoxes } from "./boxed-part";
import { readOrigins, takeLot } from "./goods-origin";
import { issueCargoCrate } from "./ship-stores-fit";
import { payFromCrates } from "./building-metal";
import { addToCrate } from "./factory-lines";
import { access, transaction } from "./inventory";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { changePack, packTakes } from "./pack-goods";
import { linesAboard } from "./factory-refit";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";

vi.setConfig({ testTimeout: 120_000 });

type Module = typeof worldModule;
type Player = { session: TestSession; id: string };
const HOUR = 3_600_000_000n;
const ROOM = "cargo-s";
let world: WorldTestContext;
let owner: Player;
let shipId = "";
let operations = 0;
const op = () => "build-" + String(++operations).padStart(4, "0");
const db = () => world.harness.db;
const as = ({ session }: Player, name: keyof Module, args: object) =>
  world.harness.withReducerTx(session.auth, (ctx) => {
    (worldModule[name] as any)(ctx, args);
  });
const revision = ({ id }: Player) =>
  db().inventoryState.characterId.find(id)!.revision;
const operation = (player: Player) => ({
  operationId: op(),
  expectedRevision: revision(player),
});
const seenBy = ({ session }: Player) =>
  (worldModule.visibleFactoryLines as any)(
    world.harness.viewContext(session.auth),
  ) as { id: string; layoutJson: string; mayUse: boolean; paidJson: string }[];
const lineRow = () => [...db().factoryLine.by_instance.filter(shipId)][0];
const layout = () => JSON.parse(lineRow()!.layoutJson);
const state = () =>
  JSON.parse(db().factoryRun.lineId.find(lineRow()!.id)!.stateJson);
const build = (edits: BuildEdit[], player = owner, more: object = {}) =>
  as(player, "buildFactoryLine", {
    ...operation(player),
    roomId: ROOM,
    seenJson: lineRow()?.layoutJson ?? "",
    editsJson: JSON.stringify(edits),
    ...more,
  });
function put({ id }: Player, x: number, y: number) {
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(id)!,
      localX: x,
      localY: y,
    });
  });
}
/** Goods in a pack, as if they had come from somewhere. */
function give(player: Player, goods: Bill) {
  const once = operation(player);
  world.harness.withReducerTx(player.session.auth, (ctx) =>
    transaction(ctx as any, once, "test", goods, (a) =>
      changePack(ctx as any, a, goods, "test"),
    ),
  );
}
function carried({ id }: Player) {
  const sum: Bill = {};
  for (const item of db().inventoryItem.by_character.filter(id))
    if (/iron|copper/.test(item.definitionId))
      sum[item.definitionId] =
        (sum[item.definitionId] ?? 0) + (item.quantity ?? 1);
  return sum;
}
/** The guns and tools of a new player stay in a locker. */
function strip({ id }: Player) {
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    const before = legacyInventorySnapshot(ctx as any, id);
    for (const item of [...ctx.db.inventoryItem.by_character.filter(id)]) {
      if (item.equipmentSlot) continue;
      for (const inside of [
        ...ctx.db.inventoryContainer.by_character.filter(id),
      ])
        if (inside.parentItemId === item.id)
          ctx.db.inventoryContainer.id.delete(inside.id);
      ctx.db.inventoryItem.id.delete(item.id);
    }
    synchronizeLegacyInventory(ctx as any, id, before);
  });
}
function pass(micros: bigint) {
  world.advanceMicros(micros);
  const now = world.harness.clock.now().microsSinceUnixEpoch;
  for (const wake of [...db().factoryWake.iter()])
    if (
      wake.scheduledAt.tag === "Time" &&
      wake.scheduledAt.value.microsSinceUnixEpoch <= now
    )
      world.harness.withReducerTx(world.operatorAuth, (ctx) => {
        worldModule.wakeFactoryLine(ctx, { wake });
        ctx.db.factoryWake.scheduledId.delete(wake.scheduledId);
      });
  world.stepWorldTicks(21);
}
/** A stack out of the pack into a crate, from in front of it. */
function stow(definitionId: string, containerId: string) {
  const scope = db().inventoryContainerScope.containerId.find(containerId)!;
  const stack = [...db().inventoryItem.by_character.filter(owner.id)].find(
    (item) => item.definitionId === definitionId,
  )!;
  const from = db().inventoryContainerScope.containerId.find(
    stack.containerId,
  )!;
  const row = db().inventoryContainer.id.find(containerId)!;
  const inside = [
    ...db().inventoryItemMembership.by_container.filter(containerId),
  ].length;
  put(owner, scope.accessX, scope.accessY);
  as(owner, "transferScopedCargoItem", {
    operationId: op(),
    itemId: stack.id,
    sourceContainerId: stack.containerId,
    destinationContainerId: containerId,
    x: inside % row.width,
    y: Math.floor(inside / row.width),
    rotated: false,
    expectedItemRevision: db().inventoryItemMembership.itemId.find(stack.id)!
      .revision,
    expectedSourceRevision: from.revision,
    expectedDestinationRevision: scope.revision,
    expectedCharacterRevision: revision(owner),
  });
}
/** All units of a product, by what the pins of its stacks say. */
function madeOf(definitionId: string) {
  const sum: Bill = {};
  for (const item of db().inventoryItem.iter()) {
    if (item.definitionId !== definitionId) continue;
    const { source } = db().inventoryItemPin.itemId.find(item.id)!;
    sum[source] = (sum[source] ?? 0) + (item.quantity ?? 1);
  }
  return sum;
}
/** A cargo crate of the player on the cargo grid (#1241), at a place in metres of the ship. */
function deckCrate(at: [number, number]) {
  const [x, y] = shipToPlanMetres(prefabById("fed.l.bastion")!)(at);
  const known = new Set(
    [...db().shipCargoContainer.by_ship.filter(shipId)].map(({ id }) => id),
  );
  for (let i = 0; ; i++)
    try {
      as(owner, "placeCargoContainer", {
        shipId,
        deckId: db().constructionInstance.id.find(shipId)!.spawnDeckId,
        sizeClass: "cargo-crate-small",
        x: Math.floor(x) - (i % 3),
        y: Math.floor(y) - Math.floor(i / 3),
        quarterTurns: 0,
        label: "",
        expectedRevision: db().ship.id.find(shipId)!.revision,
        operationId: op(),
      });
      break;
    } catch (error) {
      if (i > 20) throw error;
    }
  return [...db().shipCargoContainer.by_ship.filter(shipId)].find(
    ({ id }) => !known.has(id),
  )!.id;
}
const holds = (containerId: string) =>
  [...db().inventoryItemMembership.by_container.filter(containerId)].reduce(
    (n, { itemId }) => n + (db().inventoryItem.id.find(itemId)!.quantity ?? 1),
    0,
  );
const metalSeenBy = ({ session }: Player) =>
  (
    (worldModule.ownBuildingMetal as any)(
      world.harness.viewContext(session.auth),
    ) as { containerId: string; goodsJson: string }[]
  ).map(({ containerId, goodsJson }) => [containerId, JSON.parse(goodsJson)]);
const SMELTER: BuildEdit = { do: "smelter", x: 1.5, y: 5.5, turns: 1 };
const ORE: BuildEdit[] = [
  { do: "crate", x: 2, y: 2, turns: 1 },
  { do: "belt", from: [1, 2], to: [1, 4] },
];
const GOODS: BuildEdit[] = [
  { do: "crate", x: 2, y: 9, turns: 1 },
  { do: "belt", from: [1, 6], to: [1, 8] },
];

beforeEach(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_BASTION_PIN);
  const session = world.connectDevPlayer("builder");
  const entered = world.enterPlayer(session, "Builder");
  owner = { session, id: entered.characterId };
  ({ shipId } = entered);
  const room = buildRooms(
    prefabById("fed.l.bastion")!,
    prefabComponentCatalogFor("ship-components-v1@4"),
  ).find(({ id }) => id === ROOM)!;
  const [door] = room.doors;
  put(owner, (door!.x0 + door!.x1) / 2, (door!.y0 + door!.y1) / 2);
});

test("a smelter is carried in one go, with the guns left in a locker", () => {
  const smelter = { "iron-ingot": 16, "copper-cathode": 4 };
  expect(() => give(owner, smelter)).toThrow("Your pack has no room");
  strip(owner);
  give(owner, smelter);
  expect(carried(owner)).toEqual({ "iron-ingot": 16, "copper-cathode": 4 });
});

test("piece and price together: a smelter by hand, then belts and crates", () => {
  strip(owner);
  give(owner, { "iron-ingot": 15, "copper-cathode": 4 });
  expect(() => build([SMELTER])).toThrow("You need 1 iron ingot · G1 more");
  expect([lineRow(), carried(owner)["iron-ingot"]]).toEqual([undefined, 15]);
  give(owner, { "iron-ingot": 1 });
  build([SMELTER]);
  expect(carried(owner)).toEqual({});
  const [seen] = seenBy(owner);
  expect(seen).toMatchObject({ id: lineRow()!.id, mayUse: true });
  expect(JSON.parse(seen!.paidJson)).toEqual({
    p1: { "iron-ingot": 16, "copper-cathode": 4 },
  });

  // By hand: ore in, ingots out, no belts.
  give(owner, { "iron-ore": 20 });
  const machine = { lineId: lineRow()!.id, machineId: "p1" };
  const load = (units: number) =>
    as(owner, "loadFactoryMachine", {
      ...operation(owner),
      ...machine,
      productId: "iron-ore",
      units,
    });
  const unload = (slot: string) =>
    as(owner, "unloadFactoryMachine", {
      ...operation(owner),
      ...machine,
      slot,
    });
  // From the far end of the wing, then in front of it, on the walking side.
  const { x, y } = lineRow()!;
  put(owner, x + 3.4, y + 10.5);
  expect(() => load(5)).toThrow("Go to the machine");
  put(owner, x + 3.4, y + 5.5);
  load(20);
  expect(carried(owner)).toEqual({});
  expect(() => load(5)).toThrow("You carry no iron ore");
  expect(() => unload("out")).toThrow("Nothing lies");
  as(owner, "orderFactoryMachine", {
    ...machine,
    productId: "iron-ingot",
    batches: 1,
  });
  pass(1_000_000n);
  pass(HOUR);
  unload("out");
  expect(carried(owner)).toEqual({ "iron-ingot": 8 });
  unload("in");
  expect(carried(owner)).toEqual({ "iron-ingot": 8, "iron-ore": 10 });

  // The ore again, two crates and belts, in two steps: 32 kg is all one carries.
  load(10);
  give(owner, { "iron-ingot": 1 });
  build(ORE);
  expect(carried(owner)).toEqual({});
  give(owner, { "iron-ingot": 9 });
  build(GOODS);
  expect(layout().pieces).toHaveLength(2);
  const crates = [...db().factoryStore.by_line.filter(lineRow()!.id)];
  expect(crates).toHaveLength(2);
  // Two crates are told apart, by the names the machine window uses.
  expect(
    crates
      .map((c) => db().inventoryContainer.id.find(c.containerId)!.name)
      .sort(),
  ).toEqual(["Crate 1", "Crate 2"]);
  // What is made now goes along the belt into the crate.
  as(owner, "orderFactoryMachine", {
    ...machine,
    productId: "iron-ingot",
    batches: 1,
  });
  pass(1_000_000n);
  pass(HOUR);
  const goods = crates.map(({ containerId }) =>
    [...db().inventoryItemMembership.by_container.filter(containerId)].reduce(
      (n, m) => n + (db().inventoryItem.id.find(m.itemId)!.quantity ?? 1),
      0,
    ),
  );
  expect(goods.sort()).toEqual([0, 8]);
  const flight = db().constructionFlightCompiled.shipId.find(shipId)!;
  expect([flight.status, flight.reason]).toEqual(["ready", ""]);
  expect(() => world.upgradeBastionToRepairBay(owner.session, shipId)).toThrow(
    LINE_ABOARD,
  );
});

/** What the counter, the drones and the hull plans do with a ship. */
function refit(commands: VesselCommand[]) {
  world.harness.withReducerTx(owner.session.auth, (raw) => {
    const ctx = raw as any,
      actor = ctx.db.character.id.find(owner.id);
    const berthed = shipInBerth(ctx, actor, "", shipId, {
      requireStation: false,
    });
    const after = designAfter(berthed, commands);
    const storage = matchStorage(ctx, berthed, after);
    moveStorage(ctx, berthed, storage);
    rebuild(
      ctx,
      actor,
      berthed,
      after,
      nextRevision(berthed.instance, commands.length + op()),
    );
    settleStorage(ctx, berthed, storage);
  });
  world.stepWorldTicks(4);
}
test("a refit elsewhere keeps a line at work, its goods and the way to its crates", () => {
  strip(owner);
  give(owner, { "iron-ingot": 25, "copper-cathode": 4 });
  build([SMELTER, ...ORE]);
  const { id: lineId, x, y } = lineRow()!;
  const machine = { lineId, machineId: "p1" };
  const [{ containerId: crate }] = [
    ...db().factoryStore.by_line.filter(lineId),
  ] as { containerId: string }[];
  put(owner, x + 3.4, y + 2.5);
  give(owner, { "iron-ore": 14 });
  stow("iron-ore", crate);
  put(owner, x + 3.4, y + 5.5);
  const order = { ...machine, productId: "iron-ingot", batches: 1 };
  as(owner, "orderFactoryMachine", order);
  pass(3_000_000n);
  const before = { state: state(), layout: lineRow()!.layoutJson };
  const access = db().inventoryContainerScope.containerId.find(crate)!;

  // New hull beside the hold: the ship grows to one side, and its middle moves with it.
  refit([{ do: "hull-add", cell: [6, -5] }]);
  expect(lineRow()).toMatchObject({ id: lineId, x: x - 0.5, y });
  expect(lineRow()!.layoutJson).toBe(before.layout);
  expect(state().orders).toEqual(before.state.orders);
  expect(state().plants.p1.target).toBe("iron-ingot");
  expect(db().inventoryContainerScope.containerId.find(crate)).toMatchObject({
    accessX: access.accessX - 0.5,
    accessY: access.accessY,
    instanceRevision: db().constructionInstance.id.find(shipId)!.revision,
  });

  expect(state().orders.p1.done).toBe(0);
  pass(1_000_000n);
  pass(HOUR);
  expect(state().orders.p1.done).toBe(1);
  put(owner, x + 2.9, y + 5.5);
  as(owner, "unloadFactoryMachine", {
    ...{ ...operation(owner), ...machine, slot: "out" },
  });
  expect(carried(owner)["iron-ingot"]).toBe(8);
  // It can be built on, in its room as it stands now.
  give(owner, { "iron-ingot": 1 });
  build(GOODS);
  expect(lineRow()!.id).toBe(lineId);
});

test("a small machine opens as a storage, and what moves there moves in the machine", () => {
  strip(owner);
  give(owner, BUILD_PRICES.smelter);
  build([SMELTER]);
  const { id: lineId, x, y } = lineRow()!;
  const machine = { lineId, machineId: "p1" };
  const box = lineId + "/box/p1";
  give(owner, { "iron-ore": 20, "iron-ingot": 1 });
  put(owner, x + 3.4, y + 10.5);
  expect(() => as(owner, "openFactoryMachine", machine)).toThrow("Go to the");
  put(owner, x + 3.4, y + 5.5);
  as(owner, "openFactoryMachine", machine);
  expect(
    (worldModule.ownReachableCargoContainers as any)(
      world.harness.viewContext(owner.session.auth),
    ).map((c: { id: string }) => c.id),
  ).toContain(box);

  const places = () =>
    JSON.parse(
      db().inventoryContainerSlotPolicy.containerId.find(box)!.policyJson,
    ).slots as { slotId: string; x: number; y: number }[];
  const lies = () =>
    [...db().inventoryItem.by_container.filter(box)].map(
      ({ definitionId, quantity }) => [definitionId, quantity],
    );
  const pockets = () =>
    [...db().inventoryItem.by_character.filter(owner.id)].filter(
      ({ containerId }) => containerId,
    );
  const move = (
    definitionId: string,
    from: string | undefined,
    to: string,
    at: { x: number; y: number },
    itemId?: string,
  ) => {
    const scope = (id: string) =>
      db().inventoryContainerScope.containerId.find(id)!;
    const item = (
      from ? [...db().inventoryItem.by_container.filter(from)] : pockets()
    ).find((i) => i.definitionId === definitionId)!;
    as(owner, "transferScopedCargoItem", {
      ...{
        operationId: op(),
        itemId: itemId ?? item.id,
        ...at,
        rotated: false,
      },
      sourceContainerId: item.containerId,
      destinationContainerId: to,
      expectedItemRevision: db().inventoryItemMembership.itemId.find(item.id)!
        .revision,
      expectedSourceRevision: scope(item.containerId).revision,
      expectedDestinationRevision: scope(to).revision,
      expectedCharacterRevision: revision(owner),
    });
  };
  const [first, made] = places();
  expect([first!.slotId, made!.slotId]).toEqual(["in-1", "out-2"]);
  move("iron-ore", undefined, box, first!);
  expect(state().plants.p1.input).toEqual({ "iron-ore": 10 });
  // A free place came for the next stack.
  expect(places()).toHaveLength(3);
  move("iron-ore", undefined, box, places()[1]!);
  expect(state().plants.p1.input).toEqual({ "iron-ore": 20 });
  expect(lies()).toEqual([
    ["iron-ore", 10],
    ["iron-ore", 10],
  ]);
  // Neither among the ore nor among what it made.
  expect(() => move("iron-ingot", undefined, box, places()[2]!)).toThrow(
    "Ore and raw rock only",
  );
  expect(() => move("iron-ingot", undefined, box, places()[3]!)).toThrow(
    "only come out",
  );

  as(owner, "orderFactoryMachine", {
    ...{ ...machine, productId: "iron-ingot", batches: 1 },
  });
  pass(1_000_000n);
  pass(HOUR);
  as(owner, "openFactoryMachine", machine);
  expect(lies()).toEqual([
    ["iron-ore", 10],
    ["iron-ingot", 8],
  ]);
  const pocket = pockets().find((i) => i.definitionId === "iron-ingot")!;
  // What lay there a moment ago went on with the belt.
  expect(() =>
    move("iron-ingot", box, pocket.containerId, { x: 0, y: 0 }, "gone"),
  ).toThrow("already taken it");
  const free = [0, 1, 2, 3].flatMap((px) =>
    [0, 1, 2, 3].map((py) => ({ x: px, y: py })),
  );
  // Into the first cell that is free, as the window finds one.
  const takeOut = (good: string) =>
    free.some((at) => {
      try {
        move(good, box, pocket.containerId, at);
        return true;
      } catch {
        return false;
      }
    });
  expect(takeOut("iron-ingot")).toBe(true);
  expect(carried(owner)["iron-ingot"]).toBe(9);
  expect(state().plants.p1.output).toEqual({});
  expect(lies()).toEqual([["iron-ore", 10]]);

  // Guns and magazines, which the machine counts by another name, lie there too.
  const run = [...db().factoryRun.iter()].find((r) => r.lineId === lineId)!;
  const now = JSON.parse(run.stateJson);
  now.plants.p1.output = { "item:ammo-mag-carbine": 2 };
  db().factoryRun.lineId.update({ ...run, stateJson: JSON.stringify(now) });
  as(owner, "openFactoryMachine", machine);
  expect(lies()).toContainEqual(["ammo-mag-carbine", 2]);
  expect(takeOut("ammo-mag-carbine")).toBe(true);
  expect(pockets()).toContainEqual(
    expect.objectContaining({ definitionId: "ammo-mag-carbine", quantity: 2 }),
  );
  expect(state().plants.p1.output).toEqual({});

  // Nobody there: the things go, the goods stay in the machine.
  put(owner, x + 3.4, y + 10.5);
  as(owner, "lookAtFactory", {});
  expect(db().inventoryContainer.id.find(box)).toBeFalsy();
  expect(lies()).toEqual([]);
  expect(state().plants.p1.input).toEqual({ "iron-ore": 10 });
});

test("the tank of a medium refinery is filled in the storage window, and weighs what is in it (#1757)", () => {
  strip(owner);
  const [door] = buildRooms(
    prefabById("fed.l.bastion")!,
    prefabComponentCatalogFor("ship-components-v1@4"),
  ).find(({ id }) => id === ROOM)!.doors;
  const metal = deckCrate([9, -2]);
  const price = addBills([BUILD_PRICES.mediumRefinery, BUILD_PRICES.tank]);
  for (const [id, n] of Object.entries(price))
    for (let left = n; left > 0; left -= 10) {
      give(owner, { [id]: Math.min(10, left) });
      stow(id, metal);
    }
  put(owner, (door!.x0 + door!.x1) / 2, (door!.y0 + door!.y1) / 2);
  const refinery = { do: "mediumRefinery", x: 2.5, y: 2.5, turns: 0 } as const;
  expect(() => build([refinery])).toThrow(/hull plan M/);
  expect(lineRow()).toBeUndefined();
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    const table = ctx.db.characterHullPlan.characterId;
    const existing = table.find(owner.id);
    if (existing) table.update({ ...existing, highestPlan: "M" });
    else
      ctx.db.characterHullPlan.insert({
        characterId: owner.id,
        highestPlan: "M",
        planXpSinceUnlock: 0n,
        trialDeliveredKg: 0n,
        researchDelivered: 0n,
        revision: 1n,
        updatedMicros: 0n,
        waysJson: "{}",
        madeKg: 0n,
      });
  });
  build([refinery, { do: "tank", x: 0, y: 2 }]);
  expect([holds(metal), carried(owner)]).toEqual([0, {}]);
  const { id: lineId, x, y } = lineRow()!;
  const machine = { lineId, machineId: "p1" };
  const box = lineId + "/box/p1";
  const lineKg = () =>
    world.harness.withReducerTx(
      world.operatorAuth,
      (ctx) =>
        readConstructionFlightInput(ctx as any, shipId).cargo.find(
          ({ containerId }) => containerId.startsWith("factory:"),
        )!.massKg,
    );
  const empty = lineKg();
  put(owner, x + 2.5, y + 5);
  as(owner, "openFactoryMachine", machine);
  give(owner, { "distilled-water": 10 });
  const scope = (id: string) =>
    db().inventoryContainerScope.containerId.find(id)!;
  const water = [...db().inventoryItem.by_character.filter(owner.id)].find(
    (i) => i.definitionId === "distilled-water",
  )!;
  const [place] = JSON.parse(
    db().inventoryContainerSlotPolicy.containerId.find(box)!.policyJson,
  ).slots;
  as(owner, "transferScopedCargoItem", {
    ...{ operationId: op(), itemId: water.id, rotated: false },
    ...{ x: place.x, y: place.y },
    sourceContainerId: water.containerId,
    destinationContainerId: box,
    expectedItemRevision: db().inventoryItemMembership.itemId.find(water.id)!
      .revision,
    expectedSourceRevision: scope(water.containerId).revision,
    expectedDestinationRevision: scope(box).revision,
    expectedCharacterRevision: revision(owner),
  });
  expect(state().tanks).toEqual({
    p2: { product: "distilled-water", stock: 10 },
  });
  expect(lineKg() - empty).toBe(10);

  as(owner, "orderFactoryMachine", {
    ...{ ...machine, productId: "liquid-oxygen", batches: 1 },
  });
  pass(1_000_000n);
  pass(HOUR);
  expect(state().plants.p1.output).toEqual({
    "liquid-oxygen": 7,
    "liquid-hydrogen": 3,
  });
  expect(lineKg()).toBe(empty);
});

test("a refit of the room of a line is refused and names the room", () => {
  strip(owner);
  give(owner, BUILD_PRICES.smelter);
  build([SMELTER]);
  const { revision } = db().constructionInstance.id.find(shipId)!;
  // A locker on free floor beside the machine.
  const locker = {
    ...{ do: "place", id: "new", what: "shipyard.equipment.wall-locker" },
    ...{ at: [18, -2], turn: "fore" },
  } as VesselCommand;
  expect(() => refit([locker])).toThrow(
    "A production line stands in STARBOARD CARGO. Leave this room as it is",
  );
  expect(db().constructionInstance.id.find(shipId)!.revision).toBe(revision);
  // What the ship builder draws there (#1673).
  const [line] = linesAboard(db(), shipId);
  expect(JSON.parse(line!.layoutJson).machines).toMatchObject([
    { facility: "smelter", x: 1.5, y: 5.5 },
  ]);
});

test("taking away gives everything back once and loses nothing", () => {
  strip(owner);
  give(owner, { "iron-ingot": 16, "copper-cathode": 4 });
  build([SMELTER]);
  const { id: lineId, x, y } = lineRow()!;
  give(owner, { "iron-ore": 15 });
  put(owner, x + 3.4, y + 5.5);
  as(owner, "loadFactoryMachine", {
    ...operation(owner),
    lineId,
    machineId: "p1",
    productId: "iron-ore",
    units: 15,
  });
  const take: BuildEdit = { do: "take", x: 1, y: 5 };
  // 20 kg for the machine and 15 kg of ore do not fit into any pack.
  expect(() => build([take])).toThrow("Your pack has no room");
  expect(state().plants.p1).toBeDefined();
  expect(carried(owner)).toEqual({});
  as(owner, "unloadFactoryMachine", {
    ...operation(owner),
    lineId,
    machineId: "p1",
    slot: "in",
  });
  expect(carried(owner)).toEqual({ "iron-ore": 15 });
  give(owner, { "iron-ore": -15 });
  const once = operation(owner);
  const seenJson = lineRow()!.layoutJson;
  build([take], owner, once);
  // The same request again, as after a lost connection.
  build([take], owner, { ...once, seenJson });
  expect(carried(owner)).toEqual({ "iron-ingot": 16, "copper-cathode": 4 });
  expect(lineRow()).toBeUndefined();
  for (const table of [
    "factoryRun",
    "factoryStore",
    "factoryBuild",
    "factoryLoad",
    "factoryWake",
    "factoryOrder",
  ] as const)
    expect([table, ...db()[table].iter()]).toEqual([table]);
});

test("a crate with goods in it stays, and an old picture of the line is refused", () => {
  strip(owner);
  give(owner, { "iron-ingot": 11 });
  build(ORE);
  const { containerId } = [
    ...db().factoryStore.by_line.filter(lineRow()!.id),
  ][0]!;
  expect(() => build(GOODS, owner, { seenJson: "" })).toThrow("changed");
  give(owner, { "iron-ore": 4 });
  stow("iron-ore", containerId);
  expect(() => build([{ do: "take", x: 2, y: 2 }])).toThrow(
    "Take the goods out of the crate",
  );
  // The belts beside it may go.
  build([{ do: "take", x: 1, y: 3 }]);
  expect(carried(owner)).toEqual({ "iron-ingot": 2 });
});

test("a belt becomes a splitter: only the difference is paid, and all comes back", () => {
  strip(owner);
  give(owner, { "iron-ingot": 12 });
  build([{ do: "belt", from: [1, 2], to: [1, 6] }]);
  expect(carried(owner)).toEqual({ "iron-ingot": 7 });
  // A splitter for a belt, and two belts to its side.
  build([{ do: "belt", from: [1, 4], to: [3, 4] }]);
  expect(carried(owner)).toEqual({ "iron-ingot": 2 });
  expect(layout().pieces.map((p: { kind: string }) => p.kind)).toContain(
    "splitter",
  );
  const all: BuildEdit[] = [
    ...[2, 3, 4, 5, 6].map((y) => ({ do: "take" as const, x: 1, y, level: 0 })),
    { do: "take", x: 2, y: 4 },
    { do: "take", x: 3, y: 4 },
  ];
  build(all);
  expect(carried(owner)).toEqual({ "iron-ingot": 12 });
  expect(lineRow()).toBeUndefined();
});

test("crates in the room pay for what the pack does not hold", () => {
  strip(owner);
  const [door] = buildRooms(
    prefabById("fed.l.bastion")!,
    prefabComponentCatalogFor("ship-components-v1@4"),
  ).find(({ id }) => id === ROOM)!.doors;
  const enter = () =>
    put(owner, (door!.x0 + door!.x1) / 2, (door!.y0 + door!.y1) / 2);
  const here = deckCrate([9, -2]);
  const next = deckCrate([-8, 1]);
  for (const [id, crate] of [
    ["iron-ingot", here],
    ["iron-ingot", here],
    ["copper-cathode", here],
    ["iron-ingot", next],
  ] as const) {
    give(owner, { [id]: 10 });
    stow(id, crate);
  }
  expect(new Map(metalSeenBy(owner) as [string, Bill][])).toEqual(
    new Map([
      [here, { "iron-ingot": 20, "copper-cathode": 10 }],
      [next, { "iron-ingot": 10 }],
    ]),
  );

  // Carried metal goes first: 5 of 16, then 11 out of the crate.
  give(owner, { "iron-ingot": 5 });
  enter();
  build([SMELTER]);
  expect([carried(owner), holds(here), holds(next)]).toEqual([{}, 15, 10]);
  // 9 iron ingots are left here. The crate in the other wing does not count.
  expect(() => build([...ORE, ...GOODS])).toThrow("You need 9 iron ingots");
  expect([holds(here), holds(next)]).toEqual([15, 10]);

  // A crate of the line itself pays too, and the line knows what is left in it.
  give(owner, { "iron-ingot": 2 });
  build(ORE);
  expect([carried(owner), holds(here)]).toEqual([{}, 8]);
  const { containerId } = [
    ...db().factoryStore.by_line.filter(lineRow()!.id),
  ][0]!;
  give(owner, { "iron-ingot": 10 });
  stow("iron-ingot", containerId);
  enter();
  build([{ do: "belt", from: [1, 6], to: [1, 9] }]);
  expect(holds(here) + holds(containerId)).toBe(15);
  pass(1_000_000n);
  const run = db().factoryRun.lineId.find(lineRow()!.id)!;
  expect(run.stockJson.match(/"iron-ingot":(\d+)/)?.[1] ?? "0").toBe(
    String(holds(containerId)),
  );

  const session = world.connectDevPlayer("metal-stranger");
  const { characterId } = world.enterPlayer(session, "Stranger");
  expect(metalSeenBy({ session, id: characterId })).toEqual([]);
});

test("what the pack cannot hold when a piece goes away lies in a crate of the room", () => {
  strip(owner);
  give(owner, { "iron-ingot": 16, "copper-cathode": 4 });
  build([SMELTER]);
  const take: BuildEdit = { do: "take", x: 1, y: 5 };
  // A pack that is nearly full, as with the guns and tools of a new player.
  const free = world.harness.withReducerTx(
    owner.session.auth,
    (ctx) =>
      packTakes(ctx as any, access(ctx as any)!, { "iron-ore": 64 })[
        "iron-ore"
      ]!,
  );
  give(owner, { "iron-ore": free - 6 });
  const next = deckCrate([-8, 1]);
  expect(() => build([take])).toThrow("no crate here has either");
  expect(state().plants.p1).toBeDefined();
  expect([carried(owner)["iron-ingot"], holds(next)]).toEqual([undefined, 0]);

  const here = deckCrate([9, -2]);
  build([take]);
  const { "iron-ingot": iron = 0, "copper-cathode": copper = 0 } =
    carried(owner);
  // Something in the pack, the rest in the crate of this room, twenty in all.
  expect(iron + copper).toBeGreaterThan(0);
  expect(holds(here)).toBeGreaterThan(0);
  expect([iron + copper + holds(here), holds(next)]).toEqual([20, 0]);
  expect(new Map(metalSeenBy(owner) as [string, Bill][]).get(here)).toEqual(
    Object.fromEntries(
      Object.entries({
        "iron-ingot": 16 - iron,
        "copper-cathode": 4 - copper,
      }).filter(([, n]) => n),
    ),
  );
  expect(lineRow()).toBeUndefined();
});

test("with a full pack the last crate says what helps", () => {
  const fill = () =>
    give(owner, {
      "iron-ore": world.harness.withReducerTx(
        owner.session.auth,
        (ctx) =>
          packTakes(ctx as any, access(ctx as any)!, { "iron-ore": 640 })[
            "iron-ore"
          ]!,
      ),
    });
  const crate: BuildEdit = { do: "take", x: 1, y: 9 };
  strip(owner);
  give(owner, BUILD_PRICES.crate);
  build([{ do: "crate", x: 2, y: 9, turns: 1 }]);
  fill();
  expect(() => build([crate])).toThrow("Make room in it first");
  strip(owner);
  give(owner, BUILD_PRICES.smelter);
  build([SMELTER]);
  fill();
  expect(() => build([{ do: "take", x: 1, y: 5 }, crate])).toThrow(
    "Leave one crate here until last",
  );
});

test("a shot aboard ends at a machine and at a crate, and goes on when they are gone", () => {
  const shot = (at: number[], height: number) => {
    const { shipId, id, localX, localY } = db().character.id.find(owner.id)!;
    const dx = at[0]! - localX,
      dy = at[1]! - localY,
      d = Math.hypot(dx, dy);
    return world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      resolveShotImpact(
        ctx as any,
        { id, shipId, localX, localY },
        Math.atan2(dx, dy),
        d,
        (height - 1.3) / d,
      ),
    );
  };
  strip(owner);
  give(owner, { "iron-ingot": 16, "copper-cathode": 4 });
  build([SMELTER]);
  const line = lineRow()!,
    smelter = [line.x + SMELTER.x, line.y + SMELTER.y];
  put(owner, smelter[0]!, smelter[1]! - 2.5);
  expect(shot(smelter, 1.3)).toMatchObject({
    kind: "object",
    targetId: expect.stringMatching(/^factory:/),
  });
  build([{ do: "take", x: 1, y: 5 }]);
  expect(shot(smelter, 1.3).kind).toBe("none");

  // A crate of 1 m: over it at chest height, and into it from above.
  const id = deckCrate([9, -2]),
    crate = db().shipCargoContainer.id.find(id)!,
    at = prefabToShipMetres(prefabById("fed.l.bastion")!)([
      crate.x + 0.5,
      crate.y + 0.5,
    ]);
  put(owner, at[0], at[1] - 1.5);
  expect(shot(at, 1.3).kind).toBe("none");
  expect(shot(at, 0.7)).toMatchObject({ targetId: "ship-cargo:" + id });
});

test("only in the room, on free floor, and never by a stranger", () => {
  strip(owner);
  give(owner, { "iron-ingot": 20 });
  expect(() => build(ORE, owner, { roomId: "bridge" })).toThrow("cargo rooms");
  expect(() => build([{ do: "belt", from: [1, 2], to: [40, 2] }])).toThrow(
    "outside this room",
  );
  put(owner, 0, 0);
  expect(() => build(ORE)).toThrow("Go into the cargo room");
  const session = world.connectDevPlayer("building-stranger");
  const stranger = {
    session,
    id: world.enterPlayer(session, "Stranger").characterId,
  };
  // As if they had slipped aboard.
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(stranger.id)!,
      shipId,
    });
    ctx.db.constructionLocation.characterId.update({
      ...ctx.db.constructionLocation.characterId.find(stranger.id)!,
      instanceId: shipId,
      deckId: ctx.db.constructionLocation.characterId.find(owner.id)!.deckId,
    });
  });
  expect(() => build(ORE, stranger)).toThrow();
  expect(lineRow()).toBeUndefined();
});

test("a guest with access to the cargo builds, and only the owner takes a machine away", () => {
  strip(owner);
  give(owner, { "iron-ingot": 16, "copper-cathode": 4 });
  build([SMELTER]);
  const session = world.connectDevPlayer("building-guest");
  const entered = world.enterPlayer(session, "Building guest");
  const guest = { session, id: entered.characterId };
  const grantee = { granteeId: guest.id, durationSeconds: 3600, shipId };
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    const { x, y } = ctx.db.shipWorldMotion.shipId.find(shipId)!;
    ctx.db.shipWorldMotion.shipId.update({
      ...ctx.db.shipWorldMotion.shipId.find(entered.shipId)!,
      x: x + 30,
      y: y + 30,
    });
  });
  as(owner, "grantShipPassenger", {
    ...grantee,
    expectedInstanceRevision:
      db().constructionInstance.id.find(shipId)!.revision,
    expectedFlightRevision:
      db().constructionFlightBinding.shipId.find(shipId)!.revision,
    operationId: op(),
  });
  as(owner, "setShipInventoryGrant", {
    ...grantee,
    allow: true,
    expectedRevision: 0n,
    operationId: op(),
  });
  const [pass] = [
    ...db().constructionPassengerGrant.by_grantee.filter(session.identity),
  ];
  const at = db().constructionLocation.characterId.find(guest.id)!;
  as(guest, "boardShipPassenger", {
    grantId: pass!.id,
    expectedGrantRevision: pass!.revision,
    expectedVisitId: at.visitId,
    expectedLocationRevision: at.revision,
    expectedAdmissionRevision: db().worldAdmission.characterId.find(guest.id)!
      .revision,
    operationId: op(),
  });
  const { localX, localY } = db().character.id.find(owner.id)!;
  put(guest, localX, localY + 0.7);
  strip(guest);
  give(guest, { "iron-ingot": 9 });
  build(GOODS, guest);
  const smelter: BuildEdit = { do: "take", x: 1, y: 5 };
  expect(() => build([smelter], guest)).toThrow("Only the owner");
  expect(state().plants.p1).toBeDefined();
  // The belts beside it are for everybody who builds here.
  build([{ do: "take", x: 1, y: 7 }], guest);
  build([smelter]);
  expect(state().plants.p1).toBeUndefined();
});

test("a recycler takes scrap and unwanted things, never what a player would miss", () => {
  strip(owner);
  const price = BUILD_PRICES.recycler;
  give(owner, price);
  build([{ do: "recycler", x: 1.5, y: 5.5, turns: 1 }]);
  expect(carried(owner)).toEqual({});
  const machine = { lineId: lineRow()!.id, machineId: "p1" };
  put(owner, lineRow()!.x + 3.4, lineRow()!.y + 5.5);
  const things = (id: string) =>
    [...db().inventoryItem.by_character.filter(owner.id)].filter(
      (i) => i.definitionId === id,
    );
  const scrap = (itemId: string) =>
    as(owner, "scrapInMachine", { ...operation(owner), ...machine, itemId });
  const slot = () => state().plants.p1.input["raw-scrap"] ?? 0;

  give(owner, { "alloy-sheet": 5, "iron-ingot": 1, "polymer-resin": 2 });
  // Five plates of one kilogram, a quarter of it lost.
  scrap(things("alloy-sheet")[0]!.id);
  expect([slot(), things("alloy-sheet").length]).toEqual([3, 0]);
  // Bars are metal already, and resin has none in it.
  for (const id of ["iron-ingot", "polymer-resin"])
    expect(() => scrap(things(id)[0]!.id)).toThrow("too little metal");
  const worn = [...db().inventoryItem.by_character.filter(owner.id)].find(
    (i) => i.equipmentSlot,
  )!;
  expect(() => scrap(worn.id)).toThrow("Only things in your bag");
  expect(() => scrap("somebody-elses")).toThrow("Only things in your bag");

  // With loose scrap it makes a batch: ten in, seven ingots out.
  give(owner, { "raw-scrap": 7 });
  as(owner, "loadFactoryMachine", {
    ...{ ...operation(owner), ...machine },
    ...{ productId: "raw-scrap", units: 7 },
  });
  as(owner, "orderFactoryMachine", {
    ...{ ...machine, productId: "iron-ingot", batches: 1 },
  });
  pass(20_000_000n);
  as(owner, "unloadFactoryMachine", {
    ...{ ...operation(owner), ...machine, slot: "out" },
  });
  expect(carried(owner)["iron-ingot"]).toBe(1 + 7);
});

test("a plant vat grows greens out of water and carbon, loaded by hand", () => {
  strip(owner);
  give(owner, BUILD_PRICES.vat);
  build([{ do: "vat", x: 1.5, y: 5.5, turns: 1 }]);
  const machine = { lineId: lineRow()!.id, machineId: "p1" };
  put(owner, lineRow()!.x + 3.4, lineRow()!.y + 5.5);
  give(owner, { "distilled-water": 8, "carbon-powder": 2 });
  as(owner, "orderFactoryMachine", {
    ...{ ...machine, productId: "greens", batches: 1 },
  });
  for (const [productId, units] of [
    ["distilled-water", 8],
    ["carbon-powder", 2],
  ] as const)
    as(owner, "loadFactoryMachine", {
      ...{ ...operation(owner), ...machine },
      ...{ productId, units },
    });
  pass(40_000_000n);
  as(owner, "unloadFactoryMachine", {
    ...{ ...operation(owner), ...machine, slot: "out" },
  });
  const greens = [...db().inventoryItem.by_character.filter(owner.id)].find(
    (i) => i.definitionId === "greens",
  );
  expect(greens?.quantity).toBe(8);
});

test("a pack takes as much as fits", () => {
  strip(owner);
  world.harness.withReducerTx(owner.session.auth, (ctx) => {
    const a = access(ctx as any)!;
    const { "iron-ore": ore } = packTakes(ctx as any, a, { "iron-ore": 64 });
    expect(ore).toBeGreaterThan(10);
    expect(ore).toBeLessThan(32);
    expect(packTakes(ctx as any, a, { "iron-ore": ore! })).toEqual({
      "iron-ore": ore,
    });
  });
});

test("a recipe is chosen before the start, and the hand slot takes its goods at once", () => {
  strip(owner);
  give(owner, BUILD_PRICES.smelter);
  build([SMELTER]);
  const machine = { lineId: lineRow()!.id, machineId: "p1" };
  give(owner, { "copper-ore": 10 });
  const load = () =>
    as(owner, "loadFactoryMachine", {
      ...{ ...operation(owner), ...machine },
      ...{ productId: "copper-ore", units: 10 },
    });
  expect(load).toThrow("Its order has no use for that");
  as(owner, "setFactoryRecipe", { ...machine, productId: "copper-cathode" });
  load();
  as(owner, "orderFactoryMachine", {
    ...{ ...machine, productId: "copper-cathode", batches: 1 },
  });
  pass(20_000_000n);
  expect(state().plants.p1.output).toEqual({ "copper-cathode": 8 });
  as(owner, "unloadFactoryMachine", {
    ...{ ...operation(owner), ...machine, slot: "out" },
  });
});

test("hand-unloaded and dismantled machine outputs are marked crafted, raw inputs are not", () => {
  strip(owner);
  give(owner, { "iron-ingot": 16, "copper-cathode": 4 });
  build([SMELTER]);
  const lineId = lineRow()!.id;
  give(owner, { "iron-ore": 20 });
  as(owner, "orderFactoryMachine", {
    lineId,
    machineId: "p1",
    productId: "iron-ingot",
    batches: 2,
  });
  as(owner, "loadFactoryMachine", {
    lineId,
    machineId: "p1",
    productId: "iron-ore",
    units: 15,
    ...operation(owner),
  });
  pass(20_000_000n);
  // Output unloaded from the machine carries source "crafted".
  as(owner, "unloadFactoryMachine", {
    lineId,
    machineId: "p1",
    slot: "out",
    ...operation(owner),
  });
  const ingots = [...db().inventoryItem.iter()].filter(
    (i) => i.characterId === owner.id && i.definitionId === "iron-ingot",
  );
  expect(ingots.length).toBeGreaterThan(0);
  for (const item of ingots)
    expect(db().inventoryItemPin.itemId.find(item.id)?.source).toBe("crafted");
  // Unloading unused raw ore from the input slot does not mark it "crafted".
  as(owner, "unloadFactoryMachine", {
    lineId,
    machineId: "p1",
    slot: "in",
    ...operation(owner),
  });
  const ore = [...db().inventoryItem.iter()].filter(
    (i) => i.characterId === owner.id && i.definitionId === "iron-ore",
  );
  expect(ore.length).toBeGreaterThan(0);
  for (const item of ore)
    expect(db().inventoryItemPin.itemId.find(item.id)?.source).not.toBe(
      "crafted",
    );

  // Taking away a machine that still holds finished output keeps it marked "crafted".
  strip(owner);
  as(owner, "changeFactoryOrder", { lineId, machineId: "p1", change: "stop" });
  give(owner, { "iron-ore": 10 });
  as(owner, "orderFactoryMachine", {
    lineId,
    machineId: "p1",
    productId: "iron-ingot",
    batches: 1,
  });
  as(owner, "loadFactoryMachine", {
    lineId,
    machineId: "p1",
    productId: "iron-ore",
    units: 10,
    ...operation(owner),
  });
  pass(20_000_000n);
  const crate = deckCrate([9, -2]);
  build([{ do: "take", x: 1, y: 5 }]);
  // The metal that the machine had cost comes back as what it was.
  expect(madeOf("iron-ingot")).toEqual({
    crafted: 8,
    created: BUILD_PRICES.smelter!["iron-ingot"],
  });
  expect(holds(crate)).toBeGreaterThanOrEqual(0);
});

test("bought metal in a machine is not the work of the player when the line also makes that metal (#2463)", () => {
  strip(owner);
  const cost = addBills([BUILD_PRICES.smelter!, BUILD_PRICES.press!]);
  const crate = deckCrate([9, -2]);
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    for (const [id, n] of Object.entries(cost))
      addToCrate(ctx as any, crate, id, n);
  });
  build([SMELTER]);
  const { id: lineId, x, y } = lineRow()!;
  put(owner, x + 3.4, y + 5.5);
  build([{ do: "press", x: 1.5, y: 2, turns: 1 }]);
  give(owner, { "iron-ore": 10, "iron-ingot": 7 });
  for (const [machineId, productId, part, units, at] of [
    ["p1", "iron-ingot", "iron-ore", 10, 5.5],
    ["p2", "alloy-sheet", "iron-ingot", 7, 2],
  ] as const) {
    put(owner, x + 3.4, y + at);
    as(owner, "orderFactoryMachine", {
      ...{ lineId, machineId, productId, batches: 1 },
    });
    as(owner, "loadFactoryMachine", {
      ...{ lineId, machineId, productId: part, units },
      ...operation(owner),
    });
  }
  pass(20_000_000n);
  expect(state().plants).toMatchObject({
    p1: { output: { "iron-ingot": 8 } },
    p2: { input: { "iron-ingot": 7 } },
  });
  build([
    { do: "take", x: 1, y: 5 },
    { do: "take", x: 1, y: 2 },
  ]);
  expect(lineRow()).toBeUndefined();
  expect(madeOf("iron-ingot")).toEqual({
    crafted: 8,
    created: cost["iron-ingot"]! + 7,
  });
});

test("in a backpack made goods lie apart from bought ones, and bought ones never become made (#2478)", () => {
  strip(owner);
  const move = (goods: Bill, source?: string) => {
    const once = operation(owner);
    world.harness.withReducerTx(owner.session.auth, (ctx) =>
      transaction(ctx as any, once, "test", goods, (a) =>
        changePack(ctx as any, a, goods, "test", source),
      ),
    );
  };
  move({ "iron-ingot": 5 }, "shop");
  move({ "iron-ingot": 1 }, "crafted");
  move({ "iron-ingot": 2 }, "shop");
  move({ "iron-ingot": 3 }, "crafted");
  expect(madeOf("iron-ingot")).toEqual({ shop: 7, crafted: 4 });
  // What is bought is spent first.
  move({ "iron-ingot": -6 });
  expect(madeOf("iron-ingot")).toEqual({ shop: 1, crafted: 4 });

  // No cell is free now: units have to share a stack, and the work of the player is the last.
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    for (const box of [
      ...ctx.db.inventoryContainer.by_character.filter(owner.id),
    ])
      if (box.kind === "grid")
        ctx.db.inventoryContainer.id.update({
          ...{ ...box, height: 1 },
          width: box.parentItemId ? 2 : 1,
        });
  });
  move({ "copper-cathode": 1 });
  move({ "iron-ingot": 1 }, "found");
  move({ "iron-ingot": 1 }, "crafted");
  expect(madeOf("iron-ingot")).toEqual({ shop: 2, crafted: 5 });
  move({ "iron-ingot": -2 });
  move({ "alloy-sheet": 1 });
  move({ "iron-ingot": 1 }, "shop");
  expect(madeOf("iron-ingot")).toEqual({ shop: 6 });
});

test("every one of the six ship materials can be made from raw goods to the end on placed machines with carried items", () => {
  strip(owner);
  const stockCrate = (
    at: [number, number],
    iron: number,
    copper: number,
    tag: string,
  ) => {
    const crate = deckCrate(at);
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      for (const [id, n] of [
        ["iron-ingot", iron],
        ["copper-cathode", copper],
      ] as const) {
        const def = inventoryDefinition(id)!;
        for (let left = n, slot = 0; left > 0; slot++) {
          const q = Math.min(left, def.maxStack ?? 10);
          left -= q;
          const itemId = `${tag}-${id}-${slot}`;
          ctx.db.inventoryItem.insert({
            grade: 1,
            id: itemId,
            characterId: "",
            definitionId: id,
            containerId: crate,
            equipmentSlot: "",
            x: slot % 10,
            y: Math.floor(slot / 10) + (id === "copper-cathode" ? 2 : 0),
            rotated: false,
            quantity: q,
          });
          ctx.db.inventoryItemMembership.insert({
            itemId,
            revision: 1n,
            containerId: crate,
            rootContainerId: crate,
            rootCharacterId: "",
          });
        }
      }
    });
  };

  // The plan was drawn for four machines aboard.
  // cargo-s gets Smelter, Refinery, and Parts fabricator (3 machines);
  // cargo-p starts with Press (4th machine) for Phase A, then swaps to Polymer plant for Phase B.
  stockCrate([9, -4], 75, 20, "all6-s");
  const smelterAt = snapFixture("smelter", 1, [1.5, 4.5]);
  const refineryAt = snapFixture("refinery", 1, [1.5, 10.5]);
  const fabAt = snapFixture("fabricator", 1, [1.5, 1]);
  build([
    { do: "smelter", x: smelterAt[0], y: smelterAt[1], turns: 1 },
    { do: "refinery", x: refineryAt[0], y: refineryAt[1], turns: 1 },
    { do: "fabricator", x: fabAt[0], y: fabAt[1], turns: 1 },
  ]);

  const portRoom = buildRooms(
    prefabById("fed.l.bastion")!,
    prefabComponentCatalogFor("ship-components-v1@4"),
  ).find(({ id }) => id === "cargo-p")!;
  const toPortDoor = () =>
    put(
      owner,
      (portRoom.doors[0]!.x0 + portRoom.doors[0]!.x1) / 2,
      (portRoom.doors[0]!.y0 + portRoom.doors[0]!.y1) / 2,
    );
  toPortDoor();
  stockCrate([-8, 1], 40, 10, "all6-p");
  const pressAt = snapFixture("press", 1, [1.5, 4.5]);
  as(owner, "buildFactoryLine", {
    ...operation(owner),
    roomId: "cargo-p",
    seenJson: "",
    editsJson: JSON.stringify([
      { do: "press", x: pressAt[0], y: pressAt[1], turns: 1 },
    ]),
  });

  const sLine = `${shipId}/built:cargo-s`;
  const pLine = `${shipId}/built:cargo-p`;
  const machineAt = (
    lineId: string,
    facility: string,
    spot: readonly [number, number],
  ) => {
    const row = db().factoryLine.id.find(lineId)!;
    const id = Object.entries(
      JSON.parse(db().factoryRun.lineId.find(lineId)!.stateJson).plants,
    ).find(([, p]: any) => p.facility === facility)![0];
    return { lineId, id, x: row.x + 3.4, y: row.y + spot[1] };
  };
  const smelter = machineAt(sLine, "smelter", smelterAt);
  const refinery = machineAt(sLine, "chemical_refinery", refineryAt);
  const fabricator = machineAt(sLine, "fabricator_sm", fabAt);
  const press = machineAt(pLine, "advanced_alloy_forge", pressAt);

  const held = (definitionId: string) =>
    [...db().inventoryItem.by_character.filter(owner.id)]
      .filter((i) => i.definitionId === definitionId)
      .reduce((n, i) => n + (i.quantity ?? 1), 0);
  const expectCrafted = (definitionId: string, minUnits: number) => {
    expect(held(definitionId), definitionId).toBeGreaterThanOrEqual(minUnits);
    const items = [...db().inventoryItem.by_character.filter(owner.id)].filter(
      (i) => i.definitionId === definitionId,
    );
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(db().inventoryItemPin.itemId.find(item.id)?.source).toBe(
        "crafted",
      );
    }
  };
  const step = (
    machine: { lineId: string; id: string; x: number; y: number },
    productId: string,
    batches: number,
    inputs: readonly [string, number][],
    waitSeconds: number,
  ) => {
    put(owner, machine.x, machine.y);
    as(owner, "orderFactoryMachine", {
      lineId: machine.lineId,
      machineId: machine.id,
      productId,
      batches,
    });
    for (const [inputId, units] of inputs) {
      as(owner, "loadFactoryMachine", {
        lineId: machine.lineId,
        machineId: machine.id,
        productId: inputId,
        units,
        ...operation(owner),
      });
      pass(1_000_000n);
    }
    pass(BigInt(waitSeconds) * 1_000_000n);
    as(owner, "unloadFactoryMachine", {
      lineId: machine.lineId,
      machineId: machine.id,
      slot: "out",
      ...operation(owner),
    });
  };

  // 1) Alloy sheet: raw iron-ore -> iron-ingot (smelter) -> alloy-sheet (press).
  strip(owner);
  give(owner, { "iron-ore": 20 });
  step(smelter, "iron-ingot", 2, [["iron-ore", 20]], 20);
  expect(held("iron-ingot")).toBe(16);
  step(press, "alloy-sheet", 1, [["iron-ingot", 10]], 10);
  expectCrafted("alloy-sheet", 10);

  // 2) Metal frame: raw iron-ore + nickel-ore -> iron-ingot + nickel-ingot (smelter) -> metal-frame (press).
  strip(owner);
  give(owner, { "iron-ore": 10, "nickel-ore": 10 });
  step(smelter, "iron-ingot", 1, [["iron-ore", 10]], 12);
  step(smelter, "nickel-ingot", 1, [["nickel-ore", 10]], 16);
  expect(held("iron-ingot")).toBe(8);
  expect(held("nickel-ingot")).toBe(7);
  step(
    press,
    "metal-frame",
    1,
    [
      ["iron-ingot", 8],
      ["nickel-ingot", 2],
    ],
    12,
  );
  expectCrafted("metal-frame", 10);

  // 6) Glass panes: raw silica -> glass (smelter).
  strip(owner);
  give(owner, { silica: 10 });
  step(smelter, "glass", 1, [["silica", 10]], 13);
  expectCrafted("glass", 9);

  // Phase B: swap Press in cargo-p for Polymer plant (full refund pays for it)
  // to make Pressure seal, Wiring, and Hull paint from raw goods.
  strip(owner);
  toPortDoor();
  const polymerAt = snapFixture("polymer", 1, [1.5, 4.5]);
  as(owner, "buildFactoryLine", {
    ...operation(owner),
    roomId: "cargo-p",
    seenJson: db().factoryLine.id.find(pLine)!.layoutJson,
    editsJson: JSON.stringify([
      { do: "take", x: Math.floor(pressAt[0]), y: Math.floor(pressAt[1]) },
      { do: "polymer", x: polymerAt[0], y: polymerAt[1], turns: 1 },
    ]),
  });
  const polymer = machineAt(pLine, "polymer_plant", polymerAt);

  /** Produce polymer resin from raw carbonaceous rock through refinery -> polymer plant. */
  const makePolymerResinFromRock = () => {
    give(owner, { "carbonaceous-rock": 10 });
    step(refinery, "plastics-feedstock", 1, [["carbonaceous-rock", 10]], 16);
    give(owner, { "carbonaceous-rock": 10 });
    step(refinery, "plastics-feedstock", 1, [["carbonaceous-rock", 10]], 16);
    expect(held("plastics-feedstock")).toBe(16);
    step(polymer, "polymer-resin", 1, [["plastics-feedstock", 10]], 14);
    expect(held("polymer-resin")).toBe(9);
  };

  // 3) Pressure seal: raw carbonaceous-rock -> plastics-feedstock + carbon-powder -> polymer-resin -> reinforced-polymer -> pressure-seal.
  strip(owner);
  makePolymerResinFromRock();
  // Load 5 polymer-resin into the polymer plant first so 10 kg of carbonaceous-rock fits in the 24 kg pack.
  put(owner, polymer.x, polymer.y);
  as(owner, "orderFactoryMachine", {
    lineId: polymer.lineId,
    machineId: polymer.id,
    productId: "reinforced-polymer",
    batches: 1,
  });
  as(owner, "loadFactoryMachine", {
    lineId: polymer.lineId,
    machineId: polymer.id,
    productId: "polymer-resin",
    units: 5,
    ...operation(owner),
  });
  give(owner, { "carbonaceous-rock": 10 });
  step(smelter, "carbon-powder", 1, [["carbonaceous-rock", 10]], 12);
  expect(held("carbon-powder")).toBe(9);
  put(owner, polymer.x, polymer.y);
  as(owner, "loadFactoryMachine", {
    lineId: polymer.lineId,
    machineId: polymer.id,
    productId: "carbon-powder",
    units: 5,
    ...operation(owner),
  });
  pass(14_000_000n);
  as(owner, "unloadFactoryMachine", {
    lineId: polymer.lineId,
    machineId: polymer.id,
    slot: "out",
    ...operation(owner),
  });
  expect(held("reinforced-polymer")).toBe(9);
  step(fabricator, "pressure-seal", 1, [["reinforced-polymer", 1]], 10);
  expectCrafted("pressure-seal", 1);

  // 4) Wiring: raw copper-ore + carbonaceous-rock -> copper-cathode + polymer-resin -> wire.
  strip(owner);
  makePolymerResinFromRock();
  put(owner, fabricator.x, fabricator.y);
  as(owner, "orderFactoryMachine", {
    lineId: fabricator.lineId,
    machineId: fabricator.id,
    productId: "wire",
    batches: 1,
  });
  as(owner, "loadFactoryMachine", {
    lineId: fabricator.lineId,
    machineId: fabricator.id,
    productId: "polymer-resin",
    units: 1,
    ...operation(owner),
  });
  give(owner, { "copper-ore": 10 });
  step(smelter, "copper-cathode", 1, [["copper-ore", 10]], 14);
  expect(held("copper-cathode")).toBe(8);
  put(owner, fabricator.x, fabricator.y);
  as(owner, "loadFactoryMachine", {
    lineId: fabricator.lineId,
    machineId: fabricator.id,
    productId: "copper-cathode",
    units: 1,
    ...operation(owner),
  });
  pass(10_000_000n);
  as(owner, "unloadFactoryMachine", {
    lineId: fabricator.lineId,
    machineId: fabricator.id,
    slot: "out",
    ...operation(owner),
  });
  expectCrafted("wire", 2);

  // 5) Hull paint: raw carbonaceous-rock + iron-ore -> polymer-resin + iron-ore -> hull-paint.
  strip(owner);
  makePolymerResinFromRock();
  give(owner, { "iron-ore": 5 });
  step(
    refinery,
    "hull-paint",
    1,
    [
      ["polymer-resin", 5],
      ["iron-ore", 5],
    ],
    16,
  );
  expectCrafted("hull-paint", 9);
});

function finishedEngine(ENGINE = "component:thrust-block.lg") {
  strip(owner);
  if (ENGINE.endsWith(".xl"))
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.ownStation.insert({
        padReserveSpent: false,
        shipId,
        characterId: owner.id,
        ownerName: "Builder",
        soldBy: "",
        createdMicros: 0n,
      });
    });
  const { inputs, seconds } = manufacturingCatalog().get(ENGINE)!.recipe!;
  const here = deckCrate([9, -1.5]);
  const next = deckCrate([-8, 1]);
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    let n = 0;
    const stock = (crate: string, definitionId: string, units: number) => {
      const { maxStack = 1 } = inventoryDefinition(definitionId)!;
      for (let left = units; left > 0; left -= maxStack, n++) {
        const itemId = `engine-${n}`;
        ctx.db.inventoryItem.insert({
          grade: 1,
          id: itemId,
          characterId: "",
          definitionId,
          containerId: crate,
          equipmentSlot: "",
          x: n % 8,
          y: Math.floor(n / 8),
          rotated: false,
          quantity: Math.min(left, maxStack),
        });
        ctx.db.inventoryItemMembership.insert({
          itemId,
          revision: 1n,
          containerId: crate,
          rootContainerId: crate,
          rootCharacterId: "",
        });
      }
    };
    for (const [id, units] of Object.entries(BUILD_PRICES.heavyFabricator))
      stock(here, id, units);
    // Seven more plates come in the pack; one vessel is over.
    stock(here, "alloy-sheet", inputs["alloy-sheet"]! - 7);
    stock(here, "nozzle", inputs.nozzle!);
    stock(here, "pressure-vessel", inputs["pressure-vessel"]! + 1);
    // The other wing is another room.
    stock(next, "alloy-sheet", 50);
  });
  const [x, y] = snapFixture("heavyFabricator", 1, [1.5, 4.5]);
  build([{ do: "heavyFabricator", x, y, turns: 1 }]);
  const lineId = lineRow()!.id;
  const [machineId] = Object.keys(state().plants);
  const at = { lineId, machineId };
  as(owner, "orderFactoryMachine", { ...at, productId: ENGINE, batches: 1 });
  const load = (productId: string) =>
    as(owner, "loadFactoryMachine", {
      ...at,
      productId,
      // More than the order asks for.
      units: 10_000,
      ...operation(owner),
    });
  const collect = () =>
    as(owner, "unloadFactoryMachine", {
      ...at,
      slot: "out",
      ...operation(owner),
    });

  // What is carried goes in first, and the crates of this room give the rest.
  const lay = holds(here);
  give(owner, { "alloy-sheet": 3 });
  load("alloy-sheet");
  expect([holds(here), holds(next)]).toEqual([
    lay - inputs["alloy-sheet"]! + 7,
    50,
  ]);
  expect(() => load("alloy-sheet")).toThrow("You carry no");
  give(owner, { "alloy-sheet": 4 });
  load("alloy-sheet");
  pass(1_000_000n);
  load("nozzle");
  pass(1_000_000n);
  load("pressure-vessel");
  expect(holds(here)).toBe(1);
  expect(() => load("pressure-vessel")).toThrow("all of that for its order");
  pass(BigInt(seconds + 5) * 1_000_000n);
  expect(state().plants[machineId!].output).toEqual({ [ENGINE]: 1 });

  return { at, collect };
}

test("an engine of a large ship is made from what lies in the crates here, and leaves by the Freight exchange", () => {
  const { at, collect } = finishedEngine();
  expect(() =>
    as(owner, "unloadFactoryMachine", {
      ...at,
      slot: "grid",
      ...operation(owner),
    }),
  ).toThrow("Only a player station");
  expect(collect).toThrow("Dock at a station");
  expect(() => build([{ do: "take", x: 1, y: 5 }])).toThrow(
    "Take the finished part out",
  );
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.stationBerthClaim.insert({
      shipId,
      stationId: "somewhere",
      berthKey: "somewhere/1",
      berthId: "1",
      wantedBerthId: "",
      entryId: "",
      kind: "collar",
      characterId: owner.id,
      phase: "docked",
      collarM: 0,
      shiftM: 0,
      fromX: 0,
      fromY: 0,
      fromVx: 0,
      fromVy: 0,
      fromHeading: 0,
      fromOmega: 0,
      toX: 0,
      toY: 0,
      toHeading: 0,
      moveSeconds: 0,
      collarOut: true,
      doorOpened: false,
      queuedMicros: 0n,
      expiresMicros: 0n,
      phaseMicros: 0n,
      revision: 1n,
    });
  });
  collect();
  const [freight] = [...db().stationFreight.by_character.filter(owner.id)];
  expect(freight).toMatchObject({
    stationId: "somewhere",
    definitionId: "part.thrust-block.lg",
    quantity: 1,
  });
  expect(db().stationFreightOrigin.freightId.find(freight!.id)?.source).toBe(
    "crafted",
  );
  expect(collect).toThrow("Nothing lies in this slot");
});

test.each(["collect", "dismantle"])(
  "an anchored station can %s with a finished engine, once, on its own cargo grid",
  (action) => {
    const { at, collect } = finishedEngine();
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.ownStation.insert({
        padReserveSpent: false,
        shipId,
        characterId: owner.id,
        ownerName: "Builder",
        soldBy: "",
        createdMicros: 0n,
      });
    });
    const dismantle = () => build([{ do: "take", x: 1, y: 5 }]);
    const source = at.lineId + "/box/" + at.machineId;
    as(owner, "openFactoryMachine", at);
    const [engine] = [...db().inventoryItem.by_container.filter(source)];
    expect(engine?.definitionId).toBe("part.thrust-block.lg");
    const pin = db().inventoryItemPin.itemId.find(engine!.id);
    expect(pin?.source).toBe("crafted");
    const rev = revision(owner);
    expect(collect).toThrow(/No room on the cargo grid.*cells and 1800 kg/);
    expect(dismantle).toThrow("No room on the cargo grid");
    expect(revision(owner)).toBe(rev);
    expect(db().inventoryItem.id.find(engine!.id)).toEqual(engine);
    expect(state().plants[at.machineId!].output).toEqual({
      "component:thrust-block.lg": 1,
    });

    const crate = world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      issueCargoCrate(ctx as any, shipId),
    );
    expect(db().inventoryContainer.id.find(crate)?.width).toBe(16);
    const once = operation(owner);
    const seenJson = lineRow()!.layoutJson;
    const send = () =>
      action === "collect"
        ? as(owner, "unloadFactoryMachine", { ...at, slot: "grid", ...once })
        : build([{ do: "take", x: 1, y: 5 }], owner, { ...once, seenJson });
    send();
    const after = revision(owner);
    send();
    expect(revision(owner)).toBe(after);
    expect(db().inventoryItem.id.find(engine!.id)).toMatchObject({
      containerId: crate,
      quantity: 1,
    });
    expect(db().inventoryItemMembership.itemId.find(engine!.id)).toMatchObject({
      containerId: crate,
      rootContainerId: crate,
      revision: 2n,
    });
    expect(db().inventoryItemPin.itemId.find(engine!.id)).toEqual(pin);
    expect(
      [...db().lifecycleEvent.iter()].filter(
        (e) =>
          e.objectId === engine!.id &&
          e.causationId === owner.id + ":" + once.operationId,
      ),
    ).toHaveLength(1);
    expect([...db().stationFreight.by_character.filter(owner.id)]).toHaveLength(
      0,
    );
    if (action === "collect") {
      expect(collect).toThrow("Nothing lies");
    } else expect(lineRow()).toBeUndefined();
  },
);

test.each(["collect", "dismantle"])(
  "oversized station output survives %s, relocation, reservation and cancellation as one boxed part",
  (action) => {
    const definitionId = "part.thrust-block.xl";
    const { at } = finishedEngine("component:thrust-block.xl");
    as(owner, "openFactoryMachine", at);
    const source = at.lineId + "/box/" + at.machineId;
    const [item] = [...db().inventoryItem.by_container.filter(source)];
    const pin = db().inventoryItemPin.itemId.find(item!.id);
    const once = operation(owner),
      { layoutJson: seenJson, deckId } = lineRow()!;
    const send = () =>
      action === "collect"
        ? as(owner, "unloadFactoryMachine", { ...at, slot: "grid", ...once })
        : build([{ do: "take", x: 1, y: 5 }], owner, { ...once, seenJson });
    // The crane has the whole floor reserved. Retry the identical operation
    // after it clears, with the original output and inventory revision.
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.shipHoldCrane.insert({
        shipId,
        containerId: "lift",
        deckId,
        x: -100,
        y: -100,
        width: 200,
        height: 200,
        baseZM: 0,
        startMicros: 0n,
        pausedMicros: 0n,
      });
    });
    expect(send).toThrow(/No room on the cargo grid.*2 × 2 m.*3800 kg/);
    expect(db().inventoryItem.id.find(item!.id)).toEqual(item);
    expect(db().inventoryItemPin.itemId.find(item!.id)).toEqual(pin);
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      ctx.db.shipHoldCrane.shipId.delete(shipId);
    });
    send();
    send();
    const boxes = () =>
      [...db().shipCargoContainer.by_ship.filter(shipId)].filter(
        (c) => c.sizeClass === "ship-part-box",
      );
    expect(boxes()).toHaveLength(1);
    const [box] = boxes();
    const containerId = box!.id;
    expect(db().inventoryContainer.id.find(containerId)).toMatchObject({
      maxMassKg: 3800,
      shipId,
    });
    expect(db().inventoryItem.id.find(item!.id)).toMatchObject({
      containerId,
      definitionId,
    });
    expect(db().inventoryItemPin.itemId.find(item!.id)).toEqual(pin);
    const move = {
      containerId,
      deckId: box!.deckId,
      x: box!.x,
      y: box!.y,
      quarterTurns: (box!.quarterTurns + 1) % 4,
      expectedRevision: box!.revision,
      operationId: op(),
    };
    expect(() =>
      as(owner, "moveCargoContainer", { ...move, x: 1e6 }),
    ).toThrow();
    as(owner, "moveCargoContainer", move);
    as(owner, "moveCargoContainer", move);
    expect(boxes()[0]?.quarterTurns).toBe(move.quarterTurns);
    world.harness.withReducerTx(owner.session.auth, (ctx) => {
      const actor = ctx.db.character.id.find(owner.id)!;
      expect(
        availableMaterials(ctx, owner.id, shipId, "").get(definitionId),
      ).toBe(1);
      const { reserved, origins } = reserveAvailableMaterials(
        ctx,
        actor,
        shipId,
        "",
        { [definitionId]: 1 },
        true,
        true,
      );
      const saved = readOrigins(JSON.stringify(origins), reserved);
      expect(saved.boxes).toEqual([
        {
          containerId,
          itemId: item!.id,
          definitionId,
          source: pin!.source,
          massKg: 3800,
          itemRevision: pin!.itemRevision.toString(),
        },
      ]);
      ctx.db.shipBuildQueue.insert({
        shipId,
        characterId: owner.id,
        stationId: "",
        operationId: op(),
        droneTier: "small",
        droneCount: 1,
        targetDocumentJson: "{}",
        stepsJson: "[]",
        currentStep: 0,
        stepStartedMicros: 1n,
        stepFinishesMicros: 100n,
        workSecondsUsed: 0,
        reservedJson: JSON.stringify(reserved),
        spentJson: "{}",
        craftedJson: JSON.stringify(saved),
        status: "active",
        statusReason: "",
        materialsRevision: 1,
        createdMicros: 1n,
        revision: 1n,
        heldJson: "",
        newShipJson: "",
        boughtJson: "",
      });
      expect(
        availableMaterials(ctx, owner.id, shipId, "").get(definitionId) ?? 0,
      ).toBe(0);
    });
    expect(() =>
      as(owner, "moveCargoContainer", {
        ...move,
        operationId: op(),
        expectedRevision: boxes()[0]!.revision,
      }),
    ).toThrow("reserved for a station build");
    const stop = { shipId, operationId: op() };
    as(owner, "cancelShipBuildQueue", stop);
    as(owner, "cancelShipBuildQueue", stop);
    expect(madeOf(definitionId)).toEqual({ crafted: 1 });
    world.harness.withReducerTx(owner.session.auth, (ctx) => {
      const actor = ctx.db.character.id.find(owner.id)!;
      expect(ctx.db.inventoryItem.id.find(item!.id)?.containerId).toBe(
        containerId,
      );
      expect(
        availableMaterials(ctx, owner.id, shipId, "").get(definitionId),
      ).toBe(1);
      const second = reserveAvailableMaterials(
        ctx,
        actor,
        shipId,
        "",
        { [definitionId]: 1 },
        true,
        true,
      );
      const taken = takeLot(second.reserved, second.origins, {
        [definitionId]: 1,
      });
      fitPartBoxes(ctx, shipId, taken, {
        actorId: owner.id,
        causationId: op(),
      });
      expect(ctx.db.inventoryItem.id.find(item!.id)).toBeFalsy();
      expect(ctx.db.shipCargoContainer.id.find(containerId)).toBeFalsy();
    });
  },
);

test("an unavailable line cannot pay from a crate it did not debit", () => {
  strip(owner);
  give(owner, { "iron-ingot": 8 });
  build([ORE[0]!]);
  const line = lineRow()!;
  const [crate] = db().factoryStore.by_line.filter(line.id);
  give(owner, { "iron-ingot": 10 });
  stow("iron-ingot", crate!.containerId);
  const room = buildRooms(
    prefabById("fed.l.bastion")!,
    prefabComponentCatalogFor("ship-components-v1@4"),
  ).find((r) => r.id === ROOM)!;
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.factoryRun.lineId.delete(line.id);
  });
  expect(() =>
    world.harness.withReducerTx(owner.session.auth, (ctx) => {
      payFromCrates(
        ctx as any,
        access(ctx as any, ctx.timestamp.microsSinceUnixEpoch)!,
        room,
        line.deckId,
        { "iron-ingot": -4 },
      );
    }),
  ).toThrow("Cannot take goods");
  expect(holds(crate!.containerId)).toBe(10);
});

test("an owned ship draws and returns grid batches through the same Small machine", () => {
  strip(owner);
  give(owner, BUILD_PRICES.smelter);
  build([SMELTER]);
  const crate = deckCrate([-8, 1]);
  give(owner, { "iron-ore": 20 });
  stow("iron-ore", crate);
  if (carried(owner)["iron-ore"]) stow("iron-ore", crate);
  expect(holds(crate)).toBe(20);
  const line = lineRow()!;
  put(owner, line.x + 3.4, line.y + 5.5);
  as(owner, "queueFactoryBatch", {
    lineId: line.id,
    machineId: "p1",
    productId: "iron-ingot",
    batches: 2,
  });
  expect(holds(crate)).toBe(10);
  pass(60_000_000n);
  pass(60_000_000n);
  expect([...db().factoryBatch.by_line.filter(line.id)]).toEqual([]);
  expect(holds(crate)).toBe(16);
  expect(
    [...db().inventoryItem.by_container.filter(crate)].every(
      (i) => i.definitionId === "iron-ingot",
    ),
  ).toBe(true);
}, 60000);
