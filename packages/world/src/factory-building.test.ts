/** A player builds a production line in the cargo wing of their Bastion (#699). */
import { beforeEach, expect, test, vi } from "vitest";
import type { Bill } from "@sidereal/content/industry-core";
import { prefabById } from "@sidereal/content/prefabs";
import { buildRooms, type BuildEdit } from "@sidereal/sim/factory-build";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import * as worldModule from "./index";
import { LINE_ABOARD } from "./factory-floor-space";
import { access, transaction } from "./inventory";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { changePack, packTakes } from "./pack-goods";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";

vi.setConfig({ testTimeout: 30_000 });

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
  expect(() => build([SMELTER])).toThrow("You need 1 iron ingot more");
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
  const scope = db().inventoryContainerScope.containerId.find(containerId)!;
  give(owner, { "iron-ore": 4 });
  const stack = [...db().inventoryItem.by_character.filter(owner.id)].find(
    ({ definitionId }) => definitionId === "iron-ore",
  )!;
  const from = db().inventoryContainerScope.containerId.find(
    stack.containerId,
  )!;
  put(owner, scope.accessX, scope.accessY);
  as(owner, "transferScopedCargoItem", {
    operationId: op(),
    itemId: stack.id,
    sourceContainerId: stack.containerId,
    destinationContainerId: containerId,
    x: 0,
    y: 0,
    rotated: false,
    expectedItemRevision: db().inventoryItemMembership.itemId.find(stack.id)!
      .revision,
    expectedSourceRevision: from.revision,
    expectedDestinationRevision: scope.revision,
    expectedCharacterRevision: revision(owner),
  });
  expect(() => build([{ do: "take", x: 2, y: 2 }])).toThrow(
    "Take the goods out of the crate",
  );
  // The belts beside it may go.
  build([{ do: "take", x: 1, y: 3 }]);
  expect(carried(owner)).toEqual({ "iron-ingot": 2 });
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
