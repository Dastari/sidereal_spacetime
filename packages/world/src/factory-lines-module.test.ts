/** Production lines against the real module and its data store (#565). */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { resolveShotImpact } from "./combat-impact";
import * as worldModule from "./index";
import { STEP_BUDGET } from "@sidereal/sim/factory-line";
import { stationBreakerId } from "@sidereal/sim/station-power";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { gridStorageOf } from "./grid-storage";
import { settleLine } from "./factory-lines";
import { transaction } from "./inventory";
import { changePack } from "./pack-goods";
import { wakeAt } from "./factory-timer";
import { placeOnStation } from "./station-plan-host";
import { gridChanged } from "./factory-batch-events";
import { keepFreight, packWorkshopOutput } from "./station-freight";

const STATION = "keystone-test";
const LINE = STATION + "/keystone-iron";
const HOUR = 3_600_000_000n;
let world: WorldTestContext;
let operations = 0;
const op = () => "factory-test-" + String(++operations).padStart(4, "0");
type Module = typeof worldModule;
const operator = <K extends keyof Module>(name: K, args: object) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    (worldModule[name] as any)(ctx, { operationId: op(), ...args });
  });
const as = (session: TestSession, name: keyof Module, args: object = {}) =>
  world.harness.withReducerTx(session.auth, (ctx) => {
    (worldModule[name] as any)(ctx, args);
  });
const db = () => world.harness.db;
/** Run every timer that is due, as the server would between two world steps. */
function timers() {
  let ran = 0;
  for (;;) {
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
function pass(micros: bigint) {
  world.advanceMicros(micros);
  return timers();
}
const crate = (store: string, line = LINE) => {
  const items = [
    ...db().inventoryItemMembership.by_container.filter(line + "/" + store),
  ].map(({ itemId }) => db().inventoryItem.id.find(itemId)!);
  const sum: Record<string, number> = {};
  for (const { definitionId, quantity } of items)
    sum[definitionId] = (sum[definitionId] ?? 0) + (quantity ?? 1);
  return sum;
};
const state = () => JSON.parse(db().factoryRun.lineId.find(LINE)!.stateJson);
const supply = (quantity: number, definitionId = "iron-ore") =>
  operator("operatorSupplyFactoryLine", {
    lineId: LINE,
    storeId: "ore",
    definitionId,
    quantity,
  });
const damage = (damaged: boolean) =>
  operator("operatorDamageFactoryMachine", {
    lineId: LINE,
    machineId: "smelter",
    damaged,
  });
function visitor(name: string, tester: boolean, x: number, y: number) {
  const session = world.connectDevPlayer(name);
  const { characterId } = world.enterPlayer(session, name);
  if (tester)
    operator("operatorSetStationTester", { characterId, allowed: true });
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    expect(placeOnStation(ctx, characterId, STATION, { deck: 1, x, y })).toBe(
      true,
    );
  });
  return { session, characterId };
}

beforeEach(() => {
  world = createWorldTestContext();
  const [system] = [...db().worldSystem.iter()];
  operator("operatorPlaceStation", {
    stationId: STATION,
    planId: "keystone",
    planRevision: 3,
    systemId: system.id,
    name: "Keystone",
    factionId: "",
    x: 0,
    y: 0,
    heading: 0,
    stage: "testers",
  });
  operator("operatorPlaceFactoryLine", {
    instanceId: STATION,
    designId: "keystone-iron",
  });
  timers();
});

describe("a line that works alone", () => {
  test("ten hours without anybody give all the ingots, in two timers", () => {
    supply(1200);
    // One timer works out when the line will stop, one fires at that moment.
    expect(pass(1_000_000n)).toBe(1);
    expect([...db().factoryWake.iter()]).toHaveLength(1);
    expect(pass(10n * HOUR)).toBe(1);
    expect([...db().factoryWake.iter()]).toEqual([]);
    expect(crate("ore")).toEqual({});
    expect(crate("goods")).toEqual({ "iron-ingot": 960 });
    const run = db().factoryRun.lineId.find(LINE)!;
    expect(run.savedMicros).toBeGreaterThanOrEqual(run.restMicros);
    // Every stack is an ordinary item with its crafted pin and its place.
    for (const { itemId } of db().inventoryItemMembership.by_container.filter(
      LINE + "/goods",
    )) {
      expect(db().inventoryItemPin.itemId.find(itemId)).toMatchObject({
        source: "crafted",
      });
      expect(db().inventoryItem.id.find(itemId)!.quantity).toBeLessThanOrEqual(
        64,
      );
    }
  });
  test("damage holds the order, and a repair lets it go on", () => {
    supply(100);
    pass(44_000_000n);
    damage(true);
    const { remainingMs } = state().plants.smelter.job;
    const goods = crate("goods");
    pass(5n * HOUR);
    damage(false);
    expect(state().plants.smelter.job.remainingMs).toBe(remainingMs);
    const now = crate("goods")["iron-ingot"] ?? 0;
    // What was on the belt behind the machine still arrives.
    expect(now - (goods["iron-ingot"] ?? 0)).toBeLessThanOrEqual(16);
    pass(HOUR);
    expect(crate("goods")).toEqual({ "iron-ingot": 80 });
  });
  test("an operation that is sent twice counts once", () => {
    const args = {
      operationId: "factory-supply-twice",
      lineId: LINE,
      storeId: "ore",
      definitionId: "iron-ore",
      quantity: 64,
    };
    operator("operatorSupplyFactoryLine", args);
    operator("operatorSupplyFactoryLine", args);
    expect(crate("ore")).toEqual({ "iron-ore": 64 });
  });
});

describe("the power of the station", () => {
  const fault = (targetId: string, present: boolean) =>
    operator("operatorSetStationFault", {
      stationId: STATION,
      kind: "off",
      targetId,
      present,
    });
  const WORKS = stationBreakerId("works");
  const works = () => db().stationSectionPower.id.find(`${STATION}/works`)!;
  const left = () => state().plants.smelter.job.remainingMs;
  const made = () => crate("goods")["iron-ingot"] ?? 0;
  /** An order is at work, and somebody looks at it at this very moment. */
  const settleNow = () =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      settleLine(ctx, LINE);
    });

  test("an order pauses when it goes, and carries on when it is back", () => {
    supply(100);
    pass(44_000_000n);
    fault(WORKS, true);
    pass(1_000_000n);
    expect(state().powered).toBe(false);
    const [paused, goods] = [left(), made()];
    expect(paused).toBeGreaterThan(0);
    // It waits without a timer.
    pass(1_000_000n);
    expect([...db().factoryWake.iter()]).toEqual([]);
    pass(5n * HOUR);
    expect([left(), made()]).toEqual([paused, goods]);
    fault(WORKS, false);
    pass(1_000_000n);
    expect(state().powered).toBe(true);
    expect(left()).toBeLessThan(paused);
    pass(HOUR);
    expect(crate("goods")).toEqual({ "iron-ingot": 80 });
  });

  test("a failure long ago counts from the moment when it happened", () => {
    supply(1200);
    pass(1_000_000n);
    world.advanceMicros(300_000_000n);
    fault(WORKS, true);
    settleNow();
    const [paused, goods] = [left(), made()];
    expect(goods).toBeGreaterThan(200);

    // Once more from the start, but nothing looks at the line for five hours.
    operator("operatorRemoveFactoryLine", { lineId: LINE });
    fault(WORKS, false);
    operator("operatorPlaceFactoryLine", {
      instanceId: STATION,
      designId: "keystone-iron",
    });
    timers();
    supply(1200);
    pass(1_000_000n);
    world.advanceMicros(300_000_000n);
    fault(WORKS, true);
    world.advanceMicros(5n * HOUR);
    fault(WORKS, false);
    fault(WORKS, true);
    world.advanceMicros(5n * HOUR);
    expect(made()).toBe(0);
    settleNow();
    expect([left(), made()]).toEqual([paused, goods]);
    fault(WORKS, false);
    pass(HOUR);
    expect(crate("goods")).toEqual({ "iron-ingot": 960 });
  });

  test("a line that is set up in the dark starts when the light comes", () => {
    operator("operatorRemoveFactoryLine", { lineId: LINE });
    fault(WORKS, true);
    operator("operatorPlaceFactoryLine", {
      instanceId: STATION,
      designId: "keystone-iron",
    });
    supply(100);
    pass(HOUR);
    expect(crate("ore")).toEqual({ "iron-ore": 100 });
    fault(WORKS, false);
    pass(HOUR);
    expect(crate("goods")).toEqual({ "iron-ingot": 80 });
  });
});

describe("what the station gives and takes", () => {
  const pumps = (on: boolean) => {
    for (let i = 1; i <= 8; i++)
      operator("operatorSetStationFault", {
        stationId: STATION,
        kind: "off",
        targetId: `pump-${i}`,
        present: !on,
      });
  };
  const made = () => crate("goods")["iron-ingot"] ?? 0;
  test("a line at work is a load on its section, and one at rest is none", () => {
    const works = () =>
      db().stationSectionPower.id.find(`${STATION}/works`)!.demandW;
    pass(1_000_000n);
    const before = works();
    supply(100);
    expect(works() - before).toBeCloseTo(62_200, 0);
    pass(HOUR);
    expect(made()).toBe(80);
    expect(works()).toBeCloseTo(before, 0);
    operator("operatorRemoveFactoryLine", { lineId: LINE });
    expect(works()).toBeCloseTo(before, 0);
  });

  test("without coolant the batch waits, from that moment on, however late one looks", () => {
    supply(100);
    pass(44_000_000n);
    pumps(false);
    // Nobody looks for five hours.
    world.advanceMicros(5n * HOUR);
    pumps(true);
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      settleLine(ctx, LINE);
    });
    const goods = made();
    expect(goods).toBeLessThan(40);
    pumps(false);
    pass(5n * HOUR);
    expect(state().status.smelter).toBe("cooling");
    // What was on the belt behind the machine still arrives.
    expect(made() - goods).toBeLessThanOrEqual(16);
    // It waits without a timer.
    pass(1_000_000n);
    expect([...db().factoryWake.iter()]).toEqual([]);
    pumps(true);
    pass(HOUR);
    expect(state().cooled).toBeUndefined();
    expect(made()).toBe(80);
  });

  test("two ores become frames on belts that split, join and cross", () => {
    operator("operatorPlaceFactoryLine", {
      instanceId: STATION,
      designId: "keystone-frames",
    });
    const frames = `${STATION}/keystone-frames`;
    for (const [storeId, definitionId] of [
      ["ore", "iron-ore"],
      ["nickel-ore", "nickel-ore"],
    ])
      operator("operatorSupplyFactoryLine", {
        lineId: frames,
        storeId,
        definitionId,
        quantity: 400,
      });
    pass(1_000_000n);
    for (let i = 0; i < 8; i++) pass(HOUR / 4n);
    // 400 ore are 320 ingots: 40 batches of 10, less what waits in the machines.
    expect(crate("goods", frames)["metal-frame"]).toBeGreaterThan(380);
    expect(crate("ore", frames)).toEqual({});
  });

  test("belts without a machine sort mixed ore into its crates, and then rest", () => {
    const lineId = `${STATION}/keystone-sorting`;
    operator("operatorPlaceFactoryLine", {
      instanceId: STATION,
      designId: "keystone-sorting",
    });
    for (const definitionId of ["iron-ore", "nickel-ore", "copper-ore"])
      operator("operatorSupplyFactoryLine", {
        lineId,
        storeId: "ore",
        definitionId,
        quantity: 100,
      });
    pass(1_000_000n);
    pass(HOUR);
    expect(
      ["ore", "iron", "nickel", "goods"].map((store) => crate(store, lineId)),
    ).toEqual([
      {},
      { "iron-ore": 100 },
      { "nickel-ore": 100 },
      { "copper-ore": 100 },
    ]);
    expect([...db().factoryWake.iter()]).toEqual([]);
  });

  test("resin out of a tank and carbon become lining, and with metal frames drone frames", () => {
    const lineId = `${STATION}/keystone-drones`;
    operator("operatorPlaceFactoryLine", {
      instanceId: STATION,
      designId: "keystone-drones",
    });
    const supply = (storeId: string, definitionId: string, quantity = 50) =>
      operator("operatorSupplyFactoryLine", {
        ...{ lineId, storeId, definitionId, quantity },
      });
    expect(() => supply("resin", "carbon-powder")).toThrow(
      "This tank does not take that",
    );
    supply("resin", "polymer-resin");
    supply("carbon", "carbon-powder");
    supply("frames", "metal-frame", 100);
    pass(1_000_000n);
    for (let i = 0; i < 8; i++) pass(HOUR / 4n);
    // 50 of each make 100 lining, and with 100 metal frames 200 frames of drones.
    expect(crate("goods", lineId)["drone-frame"]).toBeGreaterThan(180);
    expect(() => supply("resin", "polymer-resin", 9000)).not.toThrow();
    expect(() => supply("resin", "polymer-resin")).toThrow("The tank is full");
  });
});

describe("the hand machines of the hall", () => {
  const BENCHES = `${STATION}/keystone-benches`;
  const MACHINE = { lineId: BENCHES, machineId: "smelter" };
  type Person = ReturnType<typeof visitor>;
  const once = ({ characterId }: Person) => ({
    operationId: op(),
    expectedRevision:
      db().inventoryState.characterId.find(characterId)!.revision,
  });
  const give = (person: Person, goods: Record<string, number>) => {
    const args = once(person);
    world.harness.withReducerTx(person.session.auth, (ctx) =>
      transaction(ctx as any, args, "test", goods, (a) =>
        changePack(ctx as any, a, goods, "test"),
      ),
    );
  };
  const order = ({ session }: Person, productId = "iron-ingot", batches = 1) =>
    as(session, "orderFactoryMachine", { ...MACHINE, productId, batches });
  const load = (person: Person, units = 10) =>
    as(person.session, "loadFactoryMachine", {
      ...once(person),
      ...MACHINE,
      productId: "iron-ore",
      units,
    });
  const collect = (person: Person) =>
    as(person.session, "unloadFactoryMachine", {
      ...once(person),
      ...MACHINE,
      slot: "out",
    });

  function dock(ada: Person) {
    const { characterId } = ada,
      shipId = db().stationVisit.characterId.find(characterId)!.returnShipId;
    db().stationBerthClaim.insert({
      shipId,
      stationId: STATION,
      berthKey: `${STATION}/${shipId}`,
      berthId: "a",
      wantedBerthId: "",
      entryId: "",
      kind: "collar",
      characterId,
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

    const box = gridStorageOf(db(), shipId)[0]!.container.id;
    const inBox = (id: string) =>
      [...db().inventoryItem.by_container.filter(box)].reduce(
        (n, i) => n + (i.definitionId === id ? (i.quantity ?? 1) : 0),
        0,
      );

    const fill = (n: number) =>
      world.harness.withReducerTx(ada.session.auth, (ctx) => {
        expect(
          packWorkshopOutput(
            ctx as any,
            ctx.db.character.id.find(characterId)!,
            STATION,
            "iron-ore",
            n,
            op(),
          ),
        ).toBe(n);
      });
    const queue = (batches: number) =>
      as(ada.session, "queueFactoryBatch", {
        ...MACHINE,
        batches,
        productId: "iron-ingot",
      });
    const own = () =>
      worldModule.ownFactoryBatches(
        world.harness.viewContext(ada.session.auth),
      );
    const cancel = () => as(ada.session, "cancelFactoryBatch", MACHINE);
    return { characterId, shipId, box, inBox, fill, queue, own, cancel };
  }
  function workshop() {
    operator("operatorPlaceFactoryLine", {
      instanceId: STATION,
      designId: "keystone-benches",
    });
    world.configureStarterPrefab(FED_WREN_PLAN_PIN);
    return dock(visitor("Ada", false, 91.5, 49.9));
  }
  test("a grid order wakes for material, takes one run only, and cancels without spending the rest", () => {
    const a = workshop();
    a.queue(4);
    const seen = world.harness.clock.now().microsSinceUnixEpoch;
    expect(a.own()[0]?.reason).toMatch(/Need 10 more iron ore/i);
    pass(1000000n);
    const saved = db().factoryRun.lineId.find(BENCHES);
    pass(HOUR);
    expect(db().factoryRun.lineId.find(BENCHES)).toEqual(saved);
    a.fill(40);
    pass(1000000n);
    expect(a.inBox("iron-ore")).toBe(30);
    expect(a.own()[0]).toMatchObject({ running: true, total: 4, done: 0 });
    pass(60_000_000n);
    expect(a.inBox("iron-ingot")).toBe(8);
    expect(a.inBox("iron-ore")).toBe(20);
    expect(db().factoryOrder.id.find(BENCHES + "#smelter")?.seenMicros).toBe(
      seen,
    );
    a.cancel();
    expect(a.own()).toEqual([]);
    pass(HOUR);
    expect(a.inBox("iron-ore")).toBe(20);
  }, 60000);
  test("make all counts whole runs and never delivers through a departed berth", () => {
    const a = workshop();
    a.fill(24);
    a.queue(0);
    expect(a.own()[0]?.total).toBe(2);
    const docked = db().stationBerthClaim.shipId.find(a.shipId)!;
    db().stationBerthClaim.shipId.update({ ...docked, phase: "releasing" });
    pass(60_000_000n);
    expect(a.own()[0]?.reason).toMatch(/access/);
    expect(a.inBox("iron-ingot")).toBe(0);
    db().stationBerthClaim.shipId.update(docked);
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      gridChanged(ctx as any, STATION),
    );
    pass(1_000_000n);
    expect(a.inBox("iron-ingot")).toBe(8);
    pass(60_000_000n);
    expect(a.inBox("iron-ingot")).toBe(16);
    expect(a.inBox("iron-ore")).toBe(4);
    expect(a.own()).toEqual([]);
  }, 60000);
  test("a public grid order blocked on output yields the bench and keeps the owner's finished goods", () => {
    const a = workshop(),
      b = dock(visitor("Bo", false, 91.5, 49.9));
    a.fill(10);
    b.fill(10);
    a.queue(1);
    b.queue(1);
    const crate = db().inventoryContainer.id.find(a.box)!;
    db().inventoryContainer.id.update({ ...crate, maxMassKg: 0 });
    pass(60_000_000n);
    expect(a.own()[0]?.reason).toMatch(/Make room/);
    expect(b.own()[0]?.running).toBe(true);
    expect(a.inBox("iron-ingot")).toBe(0);
    a.cancel();
    const waiting = [...db().stationFreight.by_character.filter(a.characterId)];
    expect(waiting).toMatchObject([
      { definitionId: "iron-ingot", quantity: 8 },
    ]);
    pass(60_000_000n);
    expect(b.inBox("iron-ingot")).toBe(8);
    expect(b.own()).toEqual([]);
  }, 60000);
  test("a grid order waits for power without touching stock or accepting duplicate orders", () => {
    const a = workshop();
    const fault = (present: boolean) =>
      operator("operatorSetStationFault", {
        stationId: STATION,
        kind: "off",
        targetId: stationBreakerId("works"),
        present,
      });
    fault(true);
    a.fill(20);
    expect(() => a.queue(10000)).toThrow(/at most/);
    a.queue(2);
    expect(() => a.queue(2)).toThrow(/already/);
    pass(HOUR);
    expect(a.own()[0]?.reason).toBe("No power");
    expect(a.inBox("iron-ore")).toBe(20);
    fault(false);
    pass(1_000_000n);
    expect(a.inBox("iron-ore")).toBe(10);
    pass(60_000_000n);
    expect(a.inBox("iron-ingot")).toBe(8);
  }, 60000);
  test("two grid orders take turns without disclosing the other customer's goods", () => {
    const a = workshop();
    const bo = visitor("Bo", false, 91.5, 49.9),
      b = dock(bo);
    a.fill(30);
    b.fill(20);
    a.queue(3);
    expect(b.own()).toEqual([]);
    expect(() => b.cancel()).toThrow(/no grid order/);
    expect(() => order(bo)).toThrow(/grid order is running/);
    pass(1_000_000n);
    b.queue(2);
    expect(b.own()[0]?.reason).toMatch(/turn/);
    pass(60_000_000n);
    expect(a.inBox("iron-ingot")).toBe(8);
    expect(b.inBox("iron-ore")).toBe(10);
    pass(60_000_000n);
    expect(b.inBox("iron-ingot")).toBe(8);
    expect(a.inBox("iron-ore")).toBe(10);
  }, 60000);
  test("a public order takes only its owner's docked grid stock and returns it to a crate", () => {
    operator("operatorPlaceFactoryLine", {
      instanceId: STATION,
      designId: "keystone-benches",
    });
    world.configureStarterPrefab(FED_WREN_PLAN_PIN);
    const ada = visitor("Ada", false, 91.5, 49.9);
    const { characterId } = ada;
    const { shipId, inBox } = dock(ada);
    const send = () =>
      as(ada.session, "unloadFactoryMachine", {
        ...once(ada),
        ...MACHINE,
        slot: "grid",
      });
    const grid = () =>
      worldModule.ownBuildingMetal(world.harness.viewContext(ada.session.auth));
    give(ada, { "iron-ore": 10 });
    order(ada);
    load(ada);
    pass(60_000_000n);
    const docked = db().stationBerthClaim.shipId.find(shipId)!;
    db().stationBerthClaim.shipId.update({ ...docked, phase: "releasing" });
    expect(() => send()).toThrow(/Make room/);
    db().stationBerthClaim.shipId.update(docked);
    send();
    expect(inBox("iron-ingot")).toBe(8);
    expect(JSON.parse(grid()[0]!.goodsJson)["iron-ingot"]).toBe(8);
    const bo = visitor("Bo", false, 96, 49.9);
    const press = { lineId: BENCHES, machineId: "press" };
    const atPress = (person: Person) =>
      as(person.session, "loadFactoryMachine", {
        ...once(person),
        ...press,
        productId: "iron-ingot",
        units: 10,
      });
    const orderSheets = (person: Person) =>
      as(person.session, "orderFactoryMachine", {
        ...press,
        productId: "alloy-sheet",
        batches: 1,
      });
    expect(
      worldModule.ownBuildingMetal(world.harness.viewContext(bo.session.auth)),
    ).toEqual([]);
    orderSheets(bo);
    expect(() => atPress(bo)).toThrow(/carry no/);
    as(bo.session, "changeFactoryOrder", { ...press, change: "stop" });
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      placeOnStation(ctx, characterId, STATION, { deck: 1, x: 96, y: 49.9 }),
    );
    orderSheets(ada);
    db().stationBerthClaim.shipId.update({ ...docked, phase: "releasing" });
    expect(() => atPress(ada)).toThrow(/carry no/);
    expect(inBox("iron-ingot")).toBe(8);
    db().stationBerthClaim.shipId.update(docked);
    atPress(ada);
    expect(inBox("iron-ingot")).toBe(0);
    expect(grid()).toEqual([]);
  }, 60000);
  test("anybody melts their own ore, and nobody else takes the ingots", () => {
    operator("operatorPlaceFactoryLine", {
      instanceId: STATION,
      designId: "keystone-benches",
    });
    timers();
    const ada = visitor("Ada", false, 91.5, 49.9);
    const bo = visitor("Bo", false, 91.5, 49.9);
    const seen = worldModule
      .visibleFactoryLines(world.harness.viewContext(ada.session.auth))
      .find(({ id }) => id === BENCHES);
    expect([seen!.mayOrder, seen!.mayUse]).toEqual([true, true]);
    give(ada, { "iron-ore": 10 });
    expect(() => load(ada)).toThrow("Choose what it makes first");
    order(ada);
    load(ada);
    expect(() => order(bo)).toThrow("Somebody else's goods");
    pass(60_000_000n);
    expect(() => collect(bo)).toThrow("Somebody else's goods");
    collect(ada);
    const ingots = [...db().inventoryItem.by_character.filter(ada.characterId)]
      .filter(({ definitionId }) => definitionId === "iron-ingot")
      .reduce((sum, { quantity }) => sum + (quantity ?? 1), 0);
    expect(ingots).toBe(8);
    // It is empty again.
    order(bo);
  });
  test("a day after its owner was there, a machine is free and their goods wait in the freight", () => {
    operator("operatorPlaceFactoryLine", {
      instanceId: STATION,
      designId: "keystone-benches",
    });
    timers();
    const ada = visitor("Ada", false, 91.5, 49.9);
    const bo = visitor("Bo", false, 91.5, 49.9);
    give(ada, { "iron-ore": 15 });
    order(ada, "iron-ingot", 2);
    load(ada, 15);
    pass(23n * HOUR);
    expect(() => order(bo)).toThrow("Somebody else's goods");
    pass(2n * HOUR);
    order(bo);
    const waiting = [
      ...db().stationFreight.by_character.filter(ada.characterId),
    ].map((row) => [row.stationId, row.definitionId, row.quantity]);
    // One batch of ten is done; the other five never made a batch.
    expect(waiting.sort()).toEqual([
      [STATION, "iron-ingot", 8],
      [STATION, "iron-ore", 5],
    ]);
    expect([
      ...db().stationFreight.by_character.filter(bo.characterId),
    ]).toEqual([]);
  });
  test("tonnes go from the Freight exchange into a machine and back, and count as made", () => {
    operator("operatorPlaceFactoryLine", {
      instanceId: STATION,
      designId: "keystone-benches",
    });
    timers();
    const ada = visitor("Ada", false, 91.5, 49.9);
    const waits = () =>
      [...db().stationFreight.by_character.filter(ada.characterId)]
        .map((row) => [
          row.definitionId,
          row.quantity,
          db().stationFreightOrigin.freightId.find(row.id)?.source,
        ])
        .sort();
    world.harness.withReducerTx(ada.session.auth, (ctx) =>
      keepFreight(
        ctx as any,
        ctx.db.character.id.find(ada.characterId)!,
        STATION,
        "iron-ore",
        "common",
        100,
      ),
    );
    give(ada, { "iron-ore": 5 });
    order(ada, "iron-ingot", 3);
    // Three batches of ten: what the pack holds, and the rest out of the freight.
    load(ada, 105);
    expect(waits()).toEqual([["iron-ore", 75, undefined]]);
    pass(180_000_000n);
    const send = () =>
      as(ada.session, "unloadFactoryMachine", {
        ...once(ada),
        ...MACHINE,
        slot: "freight",
      });
    send();
    expect(waits()).toEqual([
      ["iron-ingot", 24, "crafted"],
      ["iron-ore", 75, undefined],
    ]);
    expect(send).toThrow("Nothing lies in this slot");
  });
  test("a gun comes out with its roll and its maker, and an outdated model cannot be ordered", () => {
    operator("operatorPlaceFactoryLine", {
      instanceId: STATION,
      designId: "keystone-benches",
    });
    timers();
    const ada = visitor("Ada", false, 91.5, 49.9);
    const [machineId] = Object.entries(
      JSON.parse(db().factoryRun.lineId.find(BENCHES)!.stateJson).plants,
    ).find(([, p]) => (p as any).facility === "fabricator_sm")!;
    const press = { lineId: BENCHES, machineId };
    const [x, y] = [111, 48.7];
    const stand = () =>
      world.harness.withReducerTx(world.operatorAuth, (ctx) =>
        placeOnStation(ctx, ada.characterId, STATION, { deck: 1, x, y }),
      );
    stand();
    const make = (productId: string, goods: Record<string, number>) => {
      give(ada, goods);
      as(ada.session, "orderFactoryMachine", {
        ...{ ...press, productId, batches: 1 },
      });
      for (const [id, units] of Object.entries(goods))
        as(ada.session, "loadFactoryMachine", {
          ...{ ...once(ada), ...press, productId: id, units },
        });
      pass(HOUR / 20n);
    };
    const newest = (definitionId: string) =>
      [...db().inventoryItem.iter()].filter(
        (i) =>
          i.definitionId === definitionId &&
          db().inventoryItemPin.itemId.find(i.id)?.source === "crafted",
      );
    make("item:pistol", { barrel: 1, "metal-frame": 1 });
    as(ada.session, "unloadFactoryMachine", {
      ...{ ...once(ada), ...press, slot: "out" },
    });
    const [gun] = newest("pistol");
    expect(gun!.characterId).toBe(ada.characterId);
    expect(db().itemRoll.itemId.find(gun!.id)).toMatchObject({
      makerId: ada.characterId,
    });
    expect(() =>
      as(ada.session, "orderFactoryMachine", {
        ...{ ...press, productId: "item:compact-pistol", batches: 1 },
      }),
    ).toThrow();
  });
});

describe("people at the line", () => {
  test("a tester sees it, and takes ingots within reach of their crate", () => {
    supply(640);
    pass(1_000_000n);
    const { session, characterId } = visitor("Ada", true, 144, 63.5);
    pass(HOUR / 60n);
    // The crates are as they were when the line was last saved.
    expect(crate("goods")).toEqual({});
    as(session, "lookAtFactory");
    const made = crate("goods")["iron-ingot"];
    expect(made).toBeGreaterThan(16);
    const view = worldModule.visibleFactoryLines(
      world.harness.viewContext(session.auth),
    );
    expect(view).toHaveLength(1);
    expect(JSON.parse(view[0].stockJson).goods.stock).toEqual({
      "iron-ingot": made,
    });
    const pack = [
      ...db().inventoryContainer.by_character.filter(characterId),
    ].find(({ name }) => name === "Field backpack")!;
    const take = (store: string) => {
      const [member] = db().inventoryItemMembership.by_container.filter(
        LINE + "/" + store,
      );
      as(session, "transferScopedCargoItem", {
        operationId: op(),
        itemId: member!.itemId,
        sourceContainerId: LINE + "/" + store,
        destinationContainerId: pack.id,
        x: 7,
        y: 5,
        rotated: false,
        expectedItemRevision: member!.revision,
        expectedSourceRevision: db().inventoryContainerScope.containerId.find(
          LINE + "/" + store,
        )!.revision,
        expectedDestinationRevision:
          db().inventoryContainerScope.containerId.find(pack.id)!.revision,
        expectedCharacterRevision:
          db().inventoryState.characterId.find(characterId)!.revision,
      });
    };
    pass(30_000_000n);
    take("goods");
    const carried = [
      ...db().inventoryItemMembership.by_container.filter(pack.id),
    ]
      .map(({ itemId }) => db().inventoryItem.id.find(itemId)!)
      .find((item) => item.definitionId === "iron-ingot")!;
    expect(carried.quantity).toBe(10);
    // The line counted up to this moment before the stack left the crate.
    expect(crate("goods")["iron-ingot"] + 10).toBeGreaterThan(made);
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      placeOnStation(ctx, characterId, STATION, { deck: 1, x: 128, y: 63.5 });
    });
    expect(() => take("ore")).toThrow();
    // Nothing is lost or made up over the whole story.
    pass(HOUR);
    expect((crate("goods")["iron-ingot"] ?? 0) + carried.quantity!).toBe(512);
  });
  test("a visitor neither opens its crates nor learns of them (#1900)", () => {
    supply(640);
    const reach = (tester: boolean) => {
      const { session } = visitor(tester ? "Ada" : "Bo", tester, 144, 63.5),
        ctx = world.harness.viewContext(session.auth);
      return {
        crates: worldModule
          .ownReachableCargoContainers(ctx)
          .map(({ id }) => id)
          .filter((id) => id.startsWith(LINE)),
        named: JSON.parse(worldModule.visibleFactoryLines(ctx)[0].cratesJson),
      };
    };
    expect(reach(true)).toEqual({
      crates: [LINE + "/goods"],
      named: { ore: LINE + "/ore", goods: LINE + "/goods" },
    });
    expect(reach(false)).toEqual({ crates: [], named: {} });
  });
  test("its smelter stops a shot", () => {
    // The smelter's middle is at 135.5, 61.5.
    const { characterId } = visitor("Cy", true, 135.5, 58.5);
    const hit = world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      resolveShotImpact(
        ctx as any,
        ctx.db.character.id.find(characterId)!,
        0,
        6,
      ),
    );
    expect(hit).toMatchObject({
      kind: "object",
      targetId: expect.stringContaining(`factory:${LINE}`),
    });
  });
  test("a visitor who is not on the deck is told nothing", () => {
    const { session, characterId } = visitor("Bo", true, 144, 63.5);
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      placeOnStation(ctx, characterId, STATION, { deck: 2, x: 118, y: 131 });
    });
    expect(
      worldModule.visibleFactoryLines(world.harness.viewContext(session.auth)),
    ).toEqual([]);
  });
});

describe("orders from the machine window", () => {
  const MACHINE = { lineId: LINE, machineId: "smelter" };
  const order = (
    { session }: { session: TestSession },
    productId: string,
    batches: number,
  ) => as(session, "orderFactoryMachine", { ...MACHINE, productId, batches });
  const change = ({ session }: { session: TestSession }, what: string) =>
    as(session, "changeFactoryOrder", { ...MACHINE, change: what });
  const view = ({ session }: { session: TestSession }) =>
    worldModule.visibleFactoryLines(world.harness.viewContext(session.auth))[0];
  /** Beside the smelter, whose middle is at 135.5, 61.5. */
  const beside = (name: string, tester = true) =>
    visitor(name, tester, 135.5, 58.5);
  /** Stand there, with the last batch of the first order done. */
  function stopped() {
    const ada = beside("Ada");
    change(ada, "stop");
    pass(60_000_000n);
    return ada;
  }
  const industry = (characterId: string) =>
    [...db().characterSkill.iter()].find(
      (row) => row.characterId === characterId && row.skill === "industry",
    );

  test("so many batches and no more; the maker is paid", () => {
    supply(400);
    const ada = stopped();
    const before = crate("goods")["iron-ingot"] ?? 0;
    expect(industry(ada.characterId)).toBeUndefined();
    order(ada, "iron-ingot", 12);
    expect(() => order(ada, "iron-ingot", 5)).toThrow("Stop its order first");
    pass(HOUR);
    expect(state().orders.smelter).toEqual({ batches: 12, done: 12 });
    expect(crate("goods")["iron-ingot"] - before).toBe(96);
    expect([...db().factoryWake.iter()]).toEqual([]);
    expect(industry(ada.characterId)).toBeDefined();
    // Others are not told who gave the order.
    expect(JSON.stringify(view(ada).stateJson)).not.toContain(ada.characterId);
  });

  test("another product: the ore on the way goes back into its crate", () => {
    supply(400);
    pass(60_000_000n);
    const ada = stopped();
    const ingots = crate("goods")["iron-ingot"];
    const used = ingots / 0.8;
    order(ada, "copper-cathode", 3);
    expect(crate("ore")).toEqual({ "iron-ore": 400 - used });
    expect(JSON.parse(view(ada).stockJson).ore).toMatchObject({
      stock: {},
      other: { "iron-ore": 400 - used },
    });
    expect(() => supply(10)).toThrow("does not take");
    supply(50, "copper-ore");
    pass(HOUR);
    expect(crate("goods")).toEqual({
      "iron-ingot": ingots,
      "copper-cathode": 24,
    });
    expect(state().orders.smelter.done).toBe(3);
    // Back to iron: the copper that waits before the machine goes back too.
    order(ada, "iron-ingot", 1);
    expect(crate("ore")).toEqual({
      "iron-ore": 400 - used,
      "copper-ore": 20,
    });
  });

  test("a full crate refuses the change and nothing is lost", () => {
    supply(400);
    const ada = stopped();
    const saved = state();
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      const id = LINE + "/ore";
      ctx.db.inventoryContainer.id.update({
        ...ctx.db.inventoryContainer.id.find(id)!,
        maxMassKg: 1,
      });
    });
    expect(() => order(ada, "copper-cathode", 3)).toThrow(
      /Make room in the ore crate first: \d+ × iron ore/,
    );
    expect(state()).toEqual(saved);
  });

  test("pause holds the batch, resume goes on, and it says so to all", () => {
    supply(200);
    pass(44_000_000n);
    const ada = beside("Ada");
    change(ada, "pause");
    const { remainingMs } = state().plants.smelter.job;
    pass(HOUR);
    expect(state().plants.smelter.job.remainingMs).toBe(remainingMs);
    expect(state().status.smelter).toBe("paused");
    change(ada, "resume");
    pass(HOUR);
    expect(crate("goods")).toEqual({ "iron-ingot": 160 });
  });

  test("only staff beside the machine may command it", () => {
    supply(200);
    const guest = beside("Bo", false);
    expect(view(guest).mayOrder).toBe(false);
    expect(() => change(guest, "stop")).toThrow("Only the owner");
    const far = visitor("Cy", true, 144, 63.5);
    expect(view(far).mayOrder).toBe(true);
    expect(() => change(far, "stop")).toThrow("Go to the machine");
    const ada = stopped();
    for (const [product, batches, words] of [
      ["steel", 1, "cannot take that away"],
      ["phase-quartz-lattice", 1, "cannot make"],
      ["no-such-thing", 1, "cannot make"],
      ["iron-ingot", 10_000, "Choose between"],
    ] as const)
      expect(() => order(ada, product, batches)).toThrow(words);
    expect(() => change(ada, "explode")).toThrow("Unknown change");
    expect(() =>
      as(ada.session, "changeFactoryOrder", {
        lineId: LINE,
        machineId: "nothing",
        change: "stop",
      }),
    ).toThrow();
  });

  test("a crate can be opened to staff, or closed to them again", () => {
    const policy = () =>
      db().stationContainerPolicy.containerId.find(LINE + "/ore")!
        .transferPolicy;
    expect(policy()).toBe("staff_only");
    const set = (value: string) =>
      operator("operatorSetFactoryCratePolicy", {
        lineId: LINE,
        storeId: "ore",
        policy: value,
      });
    set("read_only");
    expect(policy()).toBe("read_only");
    expect(() => set("anything")).toThrow("Policy must be");
  });
});

test("a line can be taken away, and leaves nothing behind", () => {
  supply(200);
  pass(60_000_000n);
  operator("operatorRemoveFactoryLine", { lineId: LINE });
  for (const table of [
    "factoryLine",
    "factoryRun",
    "factoryStore",
    "factoryWake",
    "factoryOrder",
    "stationContainerPolicy",
  ] as const)
    expect([...db()[table].iter()]).toEqual([]);
  expect(crate("goods")).toEqual({});
  expect(crate("ore")).toEqual({});
});

test("many lines due at one moment take a bounded time, each in its own step", () => {
  // Copies of the line under other names; this is about time, not about room.
  const line = db().factoryLine.id.find(LINE)!;
  supply(1200);
  timers();
  const run = db().factoryRun.lineId.find(LINE)!;
  const LINES = 12;
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    for (let i = 0; i < LINES; i++) {
      const id = `${LINE}-${i}`;
      ctx.db.factoryLine.insert({ ...line, id });
      ctx.db.factoryRun.insert({ ...run, lineId: id });
      for (const store of ["ore", "goods"]) {
        const containerId = `${id}/${store}`;
        ctx.db.inventoryContainer.insert({
          ...ctx.db.inventoryContainer.id.find(`${LINE}/${store}`)!,
          id: containerId,
        });
        ctx.db.factoryStore.insert({ containerId, lineId: id, storeId: store });
        for (const member of [
          ...ctx.db.inventoryItemMembership.by_container.filter(
            `${LINE}/${store}`,
          ),
        ]) {
          const itemId = ctx.newUuidV4().toString();
          ctx.db.inventoryItem.insert({
            ...ctx.db.inventoryItem.id.find(member.itemId)!,
            id: itemId,
            containerId,
          });
          ctx.db.inventoryItemPin.insert({
            ...ctx.db.inventoryItemPin.itemId.find(member.itemId)!,
            itemId,
          });
          ctx.db.inventoryItemMembership.insert({
            ...member,
            itemId,
            containerId,
            rootContainerId: containerId,
          });
        }
      }
      // All of them ask for the same moment.
      wakeAt(ctx, id, 1n);
    }
  });
  const times = [...db().factoryWake.iter()]
    .flatMap(({ scheduledAt }) =>
      scheduledAt.tag === "Time"
        ? [scheduledAt.value.microsSinceUnixEpoch]
        : [],
    )
    .sort((a, b) => (a < b ? -1 : 1));
  // Never two in one world step of 50 ms.
  for (let i = 1; i < times.length; i++)
    expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(100_000n);
  world.advanceMicros(30n * 24n * HOUR);
  const cost: number[] = [];
  for (const wake of [...db().factoryWake.iter()]) {
    const before = performance.now();
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      worldModule.wakeFactoryLine(ctx, { wake }),
    );
    cost.push(performance.now() - before);
  }
  console.info(
    `a month for one line: ${cost.map((ms) => ms.toFixed(1)).join(" ")} ms`,
  );
  expect(crate("goods", `${LINE}-3`)).toEqual({ "iron-ingot": 960 });
  expect(STEP_BUDGET).toBeLessThanOrEqual(8000);
});

test("settling twice at the same instant only writes a changed line", () => {
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    settleLine(ctx, LINE);
    // The database accessors are frozen. Count writes through the real index.
    const table = ctx.db.factoryRun;
    const update = vi.fn(table.lineId.update.bind(table.lineId));
    const db = Object.create(ctx.db, {
      factoryRun: {
        value: {
          ...table,
          lineId: { find: table.lineId.find.bind(table.lineId), update },
        },
      },
    });
    const watched = Object.create(ctx, { db: { value: db } });
    settleLine(watched, LINE);
    expect(update).not.toHaveBeenCalled();
    settleLine(watched, LINE, (floor) => {
      floor.state.faults[floor.state.layout.pieces[0]!.id] = "damaged";
    });
    expect(update).toHaveBeenCalledTimes(1);
  });
});
