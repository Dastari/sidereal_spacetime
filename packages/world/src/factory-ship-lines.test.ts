/** A production line in the hold of a player's Bastion (#565). */
import { beforeEach, expect, test, vi } from "vitest";
import * as worldModule from "./index";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { constructionCollision } from "./construction-doors";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { markShipSystemsDirty } from "./ship-systems-dirty";
import { prefabShipSpawner } from "./ship-assign";
import { LINE_ABOARD } from "./factory-floor-space";
import { shipRestOf, wakeShipPower } from "./ship-rest";
import { isShipClamped } from "./station-berths";
import { updatePart } from "./ship-parts-kept";

vi.mock("./station-berths", { spy: true });
// Whole ships are built and flown here, on machines that may be busy.
vi.setConfig({ testTimeout: 30_000 });

const HOUR = 3_600_000_000n;
type Module = typeof worldModule;
type Player = { session: TestSession; id: string };
let world: WorldTestContext;
let owner: Player;
let shipId = "";
let line = "";
let operations = 0;
const op = () => "ship-line-" + String(++operations).padStart(4, "0");
const operator = <K extends keyof Module>(name: K, args: object) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    (worldModule[name] as any)(ctx, { operationId: op(), ...args });
  });
const as = (session: TestSession, name: keyof Module, args: object) =>
  world.harness.withReducerTx(session.auth, (ctx) => {
    (worldModule[name] as any)(ctx, args);
  });
const db = () => world.harness.db;
/** The timers of lines that are due now. */
function timers() {
  for (let ran = 0; ;) {
    const now = world.harness.clock.now().microsSinceUnixEpoch;
    const due = [...db().factoryWake.iter()].filter(
      ({ scheduledAt }) =>
        scheduledAt.tag === "Time" &&
        scheduledAt.value.microsSinceUnixEpoch <= now,
    );
    if (!due.length) return ran;
    for (const wake of due) {
      ran++;
      world.harness.withReducerTx(world.operatorAuth, (ctx) => {
        worldModule.wakeFactoryLine(ctx, { wake });
        ctx.db.factoryWake.scheduledId.delete(wake.scheduledId);
      });
    }
  }
}
/** Time goes by; the ship works out its power, then the timers fire. */
function pass(micros: bigint) {
  world.advanceMicros(micros);
  const ran = timers();
  world.stepWorldTicks(21);
  world.advanceMicros(1_000_000n);
  return ran + timers();
}
const put = ({ id }: Player, x: number, y: number) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(id)!,
      localX: x,
      localY: y,
    });
  });
const crate = (store: string) => {
  let sum = 0;
  for (const { itemId } of db().inventoryItemMembership.by_container.filter(
    `${line}/${store}`,
  ))
    sum += db().inventoryItem.id.find(itemId)!.quantity ?? 1;
  return sum;
};
const state = () => JSON.parse(db().factoryRun.lineId.find(line)!.stateJson);
const shipLinesDemandMet = () =>
  JSON.parse(db().shipPowerState.shipId.find(shipId)!.supplyJson)[
    "factory-lines"
  ] === 1;
const place = () =>
  operator("operatorPlaceFactoryLine", {
    instanceId: shipId,
    designId: "bastion-iron",
  });
const supply = (quantity: number) =>
  operator("operatorSupplyFactoryLine", {
    lineId: line,
    storeId: "ore",
    definitionId: "iron-ore",
    quantity,
  });
const seenBy = ({ session }: Player) =>
  (worldModule.visibleFactoryLines as any)(
    world.harness.viewContext(session.auth),
  ) as { id: string }[];
function take({ session, id }: Player, store: string) {
  const from = `${line}/${store}`;
  const [member] = db().inventoryItemMembership.by_container.filter(from);
  const pack = [...db().inventoryContainer.by_character.filter(id)].find(
    ({ name }) => name === "Field backpack",
  )!;
  const scope = (containerId: string) =>
    db().inventoryContainerScope.containerId.find(containerId)!.revision;
  const args = {
    operationId: op(),
    itemId: member!.itemId,
    sourceContainerId: from,
    destinationContainerId: pack.id,
    x: 7,
    y: 5,
    rotated: false,
    expectedItemRevision: member!.revision,
    expectedSourceRevision: scope(from),
    expectedDestinationRevision: scope(pack.id),
    expectedCharacterRevision:
      db().inventoryState.characterId.find(id)!.revision,
  };
  world.harness.withReducerTx(session.auth, (ctx) => {
    (worldModule.transferScopedCargoItem as any)(ctx, args);
  });
}

beforeEach(() => {
  world = createWorldTestContext();
  world.configureStarterPrefab(FED_BASTION_PIN);
  const session = world.connectDevPlayer("line-owner");
  const entered = world.enterPlayer(session, "Line owner");
  owner = { session, id: entered.characterId };
  ({ shipId } = entered);
  line = `${shipId}/bastion-iron`;
  put(owner, 0, 0);
  place();
  pass(1_000_000n);
});

/** Everywhere a person can walk from the ore crate, in steps of 25 cm. */
function ground() {
  const instance = db().constructionInstance.id.find(shipId)!;
  const deckId = instance.spawnDeckId;
  const frame = constructionCollision({ db: db() } as any, instance, deckId);
  const free = (x: number, y: number) =>
    canOccupyDeck(frame, { shipId, deckId, position: [x, y] }, 0.3);
  const spot = (store: string) => {
    const { accessX, accessY } = db().inventoryContainerScope.containerId.find(
      `${line}/${store}`,
    )!;
    return [accessX, accessY] as const;
  };
  const key = (x: number, y: number) =>
    `${Math.round(x * 4)},${Math.round(y * 4)}`;
  const open = [spot("ore")];
  expect(free(...open[0]!)).toBe(true);
  const seen = new Set([key(...open[0]!)]);
  for (const [x, y] of open)
    for (const [dx, dy] of [
      [0.25, 0],
      [-0.25, 0],
      [0, 0.25],
      [0, -0.25],
    ] as const) {
      const id = key(x + dx, y + dy);
      if (seen.has(id) || !free(x + dx, y + dy)) continue;
      seen.add(id);
      open.push([x + dx, y + dy]);
    }
  // To the other crate, and to the door of the wing at y 1 to 3.
  expect(seen).toContain(key(...spot("goods")));
  expect(seen).toContain(key(-6.5, 2));
  return free;
}
test("the ship still flies, and feels the weight of the crates", () => {
  const flight = () => db().constructionFlightCompiled.shipId.find(shipId)!;
  world.stepWorldTicks(3);
  const { massKg, status, reason } = flight();
  expect([status, reason]).toEqual(["ready", ""]);
  supply(1200);
  pass(1_000_000n);
  expect(flight().status).toBe("ready");
  // The first ore has left the crate for the belt.
  expect(flight().massKg - massKg).toBeGreaterThan(1100);
  expect(flight().massKg - massKg).toBeLessThanOrEqual(1200);
});

test("it works while the ship is empty, and rests without drawing power", () => {
  supply(1200);
  pass(1_000_000n);
  expect(db().factoryLoad.lineId.find(line)!.loadW).toBe(60_800);
  expect(state().powered).toBe(true);
  pass(10n * HOUR);
  expect([crate("ore"), crate("goods")]).toEqual([0, 960]);
  expect(db().factoryLoad.lineId.find(line)!.loadW).toBe(0);
  expect([...db().factoryWake.iter()]).toEqual([]);
});

test("a ship with a line rests like any other, and wakes when the line starts or stops", () => {
  const resting = () => shipRestOf(db(), shipId)?.power ?? false;
  const loadW = () => db().factoryLoad.lineId.find(line)!.loadW;
  // Allow up to 90 s for cold shields, gun buffers and the depleted bank to refill.
  for (let i = 0; i < 72 && !resting(); i++) world.stepWorldTicks(25);
  expect([loadW(), resting()]).toEqual([0, true]);
  supply(1200);
  world.advanceMicros(1_000_000n);
  timers();
  expect([loadW(), resting()]).toEqual([60_800, false]);
  world.stepWorldTicks(2);
  expect(shipLinesDemandMet()).toBe(true);
  // At work it draws the same all the time, so the ship rests again.
  world.stepWorldTicks(200);
  expect(resting()).toBe(true);
  pass(10n * HOUR);
  expect(crate("goods")).toBe(960);
  expect(loadW()).toBe(0);
  world.stepWorldTicks(200);
  expect(resting()).toBe(true);
});

test("without power the order waits, and goes on when power is back", () => {
  supply(600);
  pass(60_000_000n);
  // Every generator aboard stops.
  const devices = [...db().shipPowerDevice.by_ship.filter(shipId)];
  const set = (alive: boolean) =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      for (const device of devices) {
        const { mountId } = device;
        // Batteries are full again and the reactor runs, as after a repair.
        if (alive) updatePart(ctx.db, "shipPowerDevice", device);
        const id = `${shipId}|${mountId}`;
        ctx.db.shipComponentDamage.id.delete(id);
        if (!alive)
          ctx.db.shipComponentDamage.insert({
            id,
            shipId,
            objectId: mountId,
            componentId: "",
            catalog: "",
            hp: 0,
            maxHp: 1,
            state: "destroyed",
            performance: 0,
            revision: 1n,
            updatedMicros: 0n,
            vitalMicros: 0n,
          });
      }
      markShipSystemsDirty(ctx, shipId, "damage");
    });
  set(false);
  for (let i = 0; i < 40 && state().powered; i++) pass(20_000_000n);
  expect(state().powered).toBe(false);
  const { job } = state().plants.smelter;
  const made = crate("goods");
  pass(5n * HOUR);
  expect(state().plants.smelter.job).toEqual(job);
  expect(crate("goods")).toBe(made);
  set(true);
  pass(1_000_000n);
  pass(HOUR);
  expect(state().powered).toBe(true);
  expect([crate("ore"), crate("goods")]).toEqual([0, 480]);
});

test("a line pauses on the battery alone, and carries on at a berth or with a reactor (#1220)", () => {
  supply(600);
  pass(60_000_000n);
  expect(state().powered).toBe(true);
  const change = (write: (ctx: any) => void) =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      write(ctx);
      wakeShipPower(ctx.db, shipId);
    });
  const reactors = [...db().shipPowerDevice.by_ship.filter(shipId)].filter(
    ({ definition }) => definition.includes("/reactor."),
  );
  const switched = (enabled: boolean) =>
    change((ctx) => {
      for (const { id: deviceId } of reactors) {
        ctx.db.shipDeviceSwitch.deviceId.delete(deviceId);
        ctx.db.shipDeviceSwitch.insert({
          deviceId,
          shipId,
          enabled,
          revision: 1n,
        });
      }
    });
  switched(false);
  pass(1_000_000n);
  // The batteries are nearly full, and the rest of the ship lives on them.
  const power = () => db().shipPowerState.shipId.find(shipId)!;
  expect(state().powered).toBe(false);
  expect(power()).toMatchObject({ corePowered: true, brownout: false });
  const { job } = state().plants.smelter;
  pass(60_000_000n);
  expect(state().plants.smelter.job).toEqual(job);
  // The berth of a station holds the ship.
  vi.mocked(isShipClamped).mockReturnValue(true);
  change(() => {});
  pass(1_000_000n);
  expect(state().powered).toBe(true);
  pass(HOUR);
  expect([crate("ore"), crate("goods")]).toEqual([0, 480]);
  supply(600);
  vi.mocked(isShipClamped).mockReset();
  change(() => {});
  pass(1_000_000n);
  expect(state().powered).toBe(false);
  pass(HOUR);
  expect(crate("goods")).toBe(480);
  switched(true);
  pass(1_000_000n);
  pass(HOUR);
  expect([crate("ore"), crate("goods")]).toEqual([0, 960]);
});

test("the owner takes ingots and ore; a stranger sees and takes nothing", () => {
  supply(600);
  pass(120_000_000n);
  const { accessX, accessY } = db().inventoryContainerScope.containerId.find(
    `${line}/goods`,
  )!;
  put(owner, accessX, accessY);
  expect(seenBy(owner).map(({ id }) => id)).toEqual([line]);
  const before = crate("goods");
  take(owner, "goods");
  expect(crate("goods")).toBeLessThan(before + 1);
  const session = world.connectDevPlayer("line-stranger");
  const stranger = {
    session,
    id: world.enterPlayer(session, "Stranger").characterId,
  };
  put(stranger, accessX, accessY);
  expect(seenBy(stranger)).toEqual([]);
  expect(() => take(stranger, "goods")).toThrow();
});

test("ore from the cargo window starts a line that ran dry", () => {
  supply(10);
  const scope = (containerId: string) =>
    db().inventoryContainerScope.containerId.find(containerId)!;
  const { accessX, accessY } = scope(`${line}/ore`);
  put(owner, accessX, accessY);
  take(owner, "ore");
  pass(120_000_000n);
  expect([crate("ore"), crate("goods")]).toEqual([0, 0]);
  const ore = [...db().inventoryItem.by_character.filter(owner.id)].find(
    ({ definitionId }) => definitionId === "iron-ore",
  )!;
  as(owner.session, "transferBetweenContainers", {
    operationId: op(),
    itemId: ore.id,
    sourceContainerId: ore.containerId,
    destinationContainerId: `${line}/ore`,
    quantity: 10,
    x: -1,
    y: -1,
    rotated: false,
    expectedSourceRevision: scope(ore.containerId).revision,
    expectedDestinationRevision: scope(`${line}/ore`).revision,
  });
  pass(120_000_000n);
  expect(crate("goods")).toBeGreaterThan(0);
});

test("an operator puts metal for building into the crate for what is made", () => {
  const metal = (definitionId: string, quantity: number) =>
    operator("operatorSupplyFactoryLine", {
      lineId: line,
      storeId: "goods",
      definitionId,
      quantity,
    });
  metal("iron-ingot", 60);
  metal("copper-cathode", 8);
  metal("copper-cathode", 4);
  expect(crate("goods")).toBe(72);
  expect(() => metal("alloy-sheet", 1)).toThrow("does not take");
  const [row] = (worldModule.ownBuildingMetal as any)(
    world.harness.viewContext(owner.session.auth),
  );
  expect(JSON.parse(row.goodsJson)).toEqual({
    "iron-ingot": 60,
    "copper-cathode": 12,
  });
  supply(20);
  pass(120_000_000n);
  expect(crate("goods")).toBeGreaterThan(72);
});

test("the ship keeps its line: no second one, no refit, no removal with goods in it", () => {
  expect(place).toThrow("already there");
  supply(8);
  expect(() => operator("operatorRemoveFactoryLine", { lineId: line })).toThrow(
    "Take the goods out",
  );
  const instance = db().constructionInstance.id.find(shipId)!;
  const other = prefabShipSpawner("fed.s.wren")!;
  world.disconnectPlayer(owner.session);
  expect(() =>
    operator("operatorReplacePrefabShip", {
      dryRun: true,
      shipId,
      characterId: owner.id,
      expectedSourceBlueprintSha256: instance.blueprintSha256,
      expectedInstanceRevision: instance.revision,
      targetPrefabId: "fed.s.wren",
      expectedTargetCatalogRevision: other.catalogRevision,
      expectedTargetBlueprintSha256: other.blueprintSha256,
      discardShipStorage: true,
    }),
  ).toThrow(LINE_ABOARD);
  const session = world.reconnectDevPlayer(owner.session);
  world.enterPlayer(session, "Line owner");
  expect(() => world.upgradeBastionToRepairBay(session, shipId)).toThrow(
    LINE_ABOARD,
  );
});

test("it fits a Bastion with its repair bay and all its crates", () => {
  operator("operatorRemoveFactoryLine", { lineId: line });
  const { session } = world.upgradeBastionToRepairBay(owner.session, shipId);
  owner = { ...owner, session };
  const plan = db().constructionInstance.id.find(shipId)!;
  operator("operatorFitShipStores", {
    dryRun: false,
    characterId: owner.id,
    shipId,
    fitId: "bastion-stores-v1",
    expectedInstanceRevision: plan.revision,
    expectedBlueprintSha256: plan.blueprintSha256,
  });
  const crates = () =>
    [...db().shipCargoContainer.by_ship.filter(shipId)]
      .map(({ id, x, y, baseZM }) => ({ id, x, y, baseZM }))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
  const before = crates();
  place();
  // Six of them stood there, two pairs on top of each other.
  const after = crates();
  const moved = before.filter(({ x }, i) => x !== after[i]!.x);
  expect(moved).toHaveLength(6);
  // A person walks round the line, to both crates and to the door, but not through it.
  expect(ground()(-8, -5.5)).toBe(false);
  const back = db().shipCargoContainer.id.find(moved.at(-1)!.id)!;
  put(owner, -7, 0.5);
  expect(() =>
    as(session, "moveCargoContainer", {
      operationId: op(),
      containerId: back.id,
      deckId: back.deckId,
      x: moved.at(-1)!.x,
      y: moved.at(-1)!.y,
      quarterTurns: back.quarterTurns,
      expectedRevision: back.revision,
    }),
  ).toThrow();
  supply(60);
  pass(1_000_000n);
  pass(HOUR);
  expect([crate("ore"), crate("goods")]).toEqual([0, 48]);
});

test("a guest takes ingots only with cargo access", () => {
  const { session } = owner;
  supply(600);
  pass(60_000_000n);
  pass(60_000_000n);
  world.stepWorldTicks(2);
  const visitor = world.connectDevPlayer("line-guest");
  const entered = world.enterPlayer(visitor, "Line guest");
  const guest = { session: visitor, id: entered.characterId };
  const grantee = { granteeId: guest.id, durationSeconds: 3600 };
  const motion = db().shipWorldMotion.shipId.find(shipId)!;
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.shipWorldMotion.shipId.update({
      ...ctx.db.shipWorldMotion.shipId.find(entered.shipId)!,
      x: motion.x + 30,
      y: motion.y + 30,
    });
  });
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.grantShipPassenger(ctx, {
      ...grantee,
      shipId,
      expectedInstanceRevision:
        ctx.db.constructionInstance.id.find(shipId)!.revision,
      expectedFlightRevision:
        ctx.db.constructionFlightBinding.shipId.find(shipId)!.revision,
      operationId: op(),
    }),
  );
  world.harness.withReducerTx(visitor.auth, (ctx) => {
    const [visit] = ctx.db.constructionPassengerGrant.by_grantee.filter(
      visitor.identity,
    );
    const at = ctx.db.constructionLocation.characterId.find(guest.id)!;
    worldModule.boardShipPassenger(ctx, {
      grantId: visit!.id,
      expectedGrantRevision: visit!.revision,
      expectedVisitId: at.visitId,
      expectedLocationRevision: at.revision,
      expectedAdmissionRevision: ctx.db.worldAdmission.characterId.find(
        guest.id,
      )!.revision,
      operationId: op(),
    });
  });
  const goods = db().inventoryContainerScope.containerId.find(`${line}/goods`)!;
  // From the airlock, the line is out of sight.
  expect(seenBy(guest)).toEqual([]);
  put(guest, goods.accessX, goods.accessY);
  world.stepWorldTicks(2);
  expect(seenBy(guest).map(({ id }) => id)).toEqual([line]);
  expect(() => take(guest, "goods")).toThrow();
  // What goes over the belts and whether a crate is full, not what lies in the crates (#1786).
  supply(17);
  const told = () => {
    const [{ stockJson, cratesJson }] = seenBy(guest) as any;
    return { stock: JSON.parse(stockJson), crates: JSON.parse(cratesJson) };
  };
  const { stockJson } = db().factoryRun.lineId.find(line)!;
  const exact = JSON.parse(stockJson);
  expect(exact.ore.stock["iron-ore"]).toBeGreaterThan(300);
  expect(told()).toEqual({
    stock: {
      ore: { stock: { "iron-ore": 300 }, capacity: 600 },
      goods: { stock: { "iron-ingot": 300 }, capacity: 600 },
    },
    crates: {},
  });
  world.harness.withReducerTx(session.auth, (ctx) =>
    worldModule.setShipInventoryGrant(ctx, {
      ...grantee,
      shipId,
      allow: true,
      expectedRevision: 0n,
      operationId: op(),
    }),
  );
  expect(told().stock).toEqual(exact);
  expect(told().crates.goods).toBe(`${line}/goods`);
  take(guest, "goods");
});

test("the owner gives the machine its order; a guest and a far owner cannot", () => {
  supply(400);
  pass(60_000_000n);
  const command = (player: Player, change: string) =>
    as(player.session, "changeFactoryOrder", {
      lineId: line,
      machineId: "smelter",
      change,
    });
  expect(() => command(owner, "stop")).toThrow("Go to the machine");
  // Beside the small smelter in the port wing, whose middle is at -8.5, -5.5.
  put(owner, -6.8, -5.5);
  const [seen] = (worldModule.visibleFactoryLines as any)(
    world.harness.viewContext(owner.session.auth),
  );
  expect(seen.mayOrder).toBe(true);
  command(owner, "stop");
  pass(60_000_000n);
  const before = crate("goods");
  as(owner.session, "orderFactoryMachine", {
    lineId: line,
    machineId: "smelter",
    productId: "iron-ingot",
    batches: 6,
  });
  pass(HOUR);
  expect(crate("goods") - before).toBe(48);
  expect(state().status.smelter).toBe("idle");
  // A machine without an order draws nothing.
  expect(db().factoryLoad.lineId.find(line)!.loadW).toBe(0);
});

test("ingots of a line do not turn the bought ones in its crate into work of the player (#2463)", () => {
  const box = `${line}/goods`;
  const bought = { itemId: "bought-ingots", definitionId: "iron-ingot" };
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.inventoryItem.insert({
      ...{ id: bought.itemId, definitionId: bought.definitionId },
      ...{ characterId: "", containerId: box, equipmentSlot: "" },
      ...{ x: 0, y: 0, rotated: false, quantity: 5, grade: 1 },
    });
    ctx.db.inventoryItemMembership.insert({
      ...{ itemId: bought.itemId, revision: 1n, containerId: box },
      ...{ rootContainerId: box, rootCharacterId: "" },
    });
    ctx.db.inventoryItemPin.insert({
      ...bought,
      ...{ itemRevision: 1n, weaponRevision: 0n, pinnedMicros: 0n },
      source: "shop",
    });
  });
  supply(20);
  pass(60_000_000n);
  const lots: Record<string, number> = {};
  for (const item of db().inventoryItem.by_container.filter(box)) {
    if (item.definitionId !== bought.definitionId) continue;
    const { source } = db().inventoryItemPin.itemId.find(item.id)!;
    lots[source] = (lots[source] ?? 0) + item.quantity!;
  }
  expect(lots).toEqual({ shop: 5, crafted: 16 });
  // Nothing is left inside that would say otherwise.
  expect(JSON.parse(db().factoryRun.lineId.find(line)!.originsJson)).toEqual({
    crafted: {},
    shop: {},
  });
});

test("a core tank is commissioned once, runs dry and resumes only after a real pour", () => {
  const tank = () => db().shipJumpDrive.shipId.find(shipId)!;
  const box = [...db().inventoryContainer.by_character.filter(owner.id)].find(
    (c) => c.name === "Field backpack",
  )!.id;
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.ownStation.insert({
      padReserveSpent: false,
      shipId,
      characterId: owner.id,
      ownerName: "Line owner",
      soldBy: "",
      createdMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  });
  supply(120);
  expect(tank()).toMatchObject({ installed: false, fuelL: 140 });
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.shipJumpDrive.shipId.update({
      ...ctx.db.shipJumpDrive.shipId.find(shipId)!,
      fuelL: 0.012,
    });
  });
  pass(HOUR);
  expect(tank().fuelL).toBe(0);
  expect(state().status.smelter).toBe("fuel");
  pass(HOUR);
  expect(crate("goods")).toBe(0);
  const itemId = "sealed-canister";
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    ctx.db.inventoryItem.insert({
      id: itemId,
      definitionId: "quantum-canister",
      characterId: owner.id,
      containerId: box,
      equipmentSlot: "hand",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
      grade: 1,
    });
    ctx.db.inventoryItemMembership.insert({
      itemId,
      revision: 1n,
      containerId: box,
      rootContainerId: box,
      rootCharacterId: owner.id,
    });
    ctx.db.inventoryItemPin.insert({
      itemId,
      definitionId: "quantum-canister",
      itemRevision: 1n,
      weaponRevision: 0n,
      pinnedMicros: 0n,
      source: "shop",
    });
  });
  as(owner.session, "fillQuantumTank", {
    itemId,
    operationId: op(),
    expectedRevision: db().inventoryState.characterId.find(owner.id)!.revision,
  });
  expect(tank().fuelL).toBe(10);
  expect(db().inventoryItem.id.find(itemId)).toBeNull();
  expect(crate("goods")).toBe(0);
  pass(HOUR);
  expect(crate("goods")).toBe(96);
  expect(tank().fuelL).toBeLessThan(10);
});
