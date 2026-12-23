/** Production lines against the real module and its data store (#565). */
import { beforeEach, describe, expect, test } from "vitest";
import * as worldModule from "./index";
import { STEP_BUDGET } from "@sidereal/sim/factory-line";
import { stationBreakerId } from "@sidereal/sim/station-power";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { settleLine } from "./factory-lines";
import { wakeAt } from "./factory-timer";
import { placeOnStation } from "./station-plan-host";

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
const supply = (quantity: number) =>
  operator("operatorSupplyFactoryLine", {
    lineId: LINE,
    storeId: "ore",
    definitionId: "iron-ore",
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
    planRevision: 1,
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
    // Every stack is an ordinary item with its pin and its place.
    for (const { itemId } of db().inventoryItemMembership.by_container.filter(
      LINE + "/goods",
    )) {
      expect(db().inventoryItemPin.itemId.find(itemId)).toBeTruthy();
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

  test("batteries that run empty with nobody there stop it at that moment", () => {
    supply(1200);
    // One reactor and the batteries carry everything for twelve minutes.
    for (const id of ["reactor-1", "reactor-2"]) fault(id, true);
    const start = world.harness.clock.now().microsSinceUnixEpoch;
    pass(1_000_000n);
    expect(works().level).toBe("mains");
    pass(24n * HOUR);
    expect(works().level).toBe("low");
    const ran = Number(works().sinceMicros - start) / 1e6;
    expect(ran).toBeCloseTo(720, 0);
    // The first ingot takes 20.8 s; then comes one each second.
    const goods = made();
    expect(Math.abs(goods - (ran - 20.8))).toBeLessThan(20);
    pass(24n * HOUR);
    expect(made()).toBe(goods);
    for (const id of ["reactor-1", "reactor-2"]) fault(id, false);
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

describe("people at the line", () => {
  test("a tester sees it, takes ingots, and cannot take ore", () => {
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

test("a line can be taken away, and leaves nothing behind", () => {
  supply(200);
  pass(60_000_000n);
  operator("operatorRemoveFactoryLine", { lineId: LINE });
  for (const table of [
    "factoryLine",
    "factoryRun",
    "factoryStore",
    "factoryWake",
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
