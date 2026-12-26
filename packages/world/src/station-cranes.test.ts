/** Cranes against the real module and its data store (#1823). */
import { beforeEach, expect, test } from "vitest";
import { CRANE_POWER_KW } from "@sidereal/content/gantry";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { craneNow, craneOf, type CraneRun } from "@sidereal/sim/crane-work";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
  type WorldTestContext,
} from "./module-test-harness";
import { stepStationCranes } from "./station-cranes";
import { placeOnStation } from "./station-plan-host";

const STATION = "keystone-test",
  CRANE = "factory-bridge-crane",
  ID = `${STATION}/${CRANE}`,
  bridge = craneOf(KEYSTONE_PLAN, CRANE)!;
type Module = typeof worldModule;
let world: WorldTestContext;
let staff: ReturnType<typeof visitor>;
let operations = 0;
const op = () => "crane-test-" + String(++operations).padStart(4, "0");
const db = () => world.harness.db;
const operator = <K extends keyof Module>(name: K, args: object) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    (worldModule[name] as any)(ctx, { operationId: op(), ...args });
  });
const micros = () => world.harness.clock.now().microsSinceUnixEpoch;
const row = () => db().stationCrane.id.find(ID);
const supply = (line: string, storeId: string, quantity: number) =>
  operator("operatorSupplyFactoryLine", {
    lineId: `${STATION}/${line}`,
    storeId,
    definitionId: "iron-ore",
    quantity,
  });
/** The world step, for the cranes and the timers of the lines only. */
function run(seconds: number, each?: () => void) {
  for (let i = 0; i < seconds * 20; i++) {
    const before = micros();
    world.advanceMicros(50_000n);
    for (const wake of [...db().factoryWake.iter()])
      if (
        wake.scheduledAt.tag === "Time" &&
        wake.scheduledAt.value.microsSinceUnixEpoch <= micros()
      )
        world.harness.withReducerTx(world.operatorAuth, (ctx) => {
          worldModule.wakeFactoryLine(ctx, { wake });
          ctx.db.factoryWake.scheduledId.delete(wake.scheduledId);
        });
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      stepStationCranes(ctx as any, before),
    );
    each?.();
  }
}
function untilItCarries() {
  for (let i = 0; i < 60 && row()?.stage !== "carry"; i++) run(1);
  expect(row()?.stage).toBe("carry");
}
const inCrate = (id: string, goods = "iron-ore") =>
  [...db().inventoryItemMembership.by_container.filter(`${STATION}/${id}`)]
    .map(({ itemId }) => db().inventoryItem.id.find(itemId)!)
    .filter(({ definitionId }) => definitionId === goods)
    .reduce((sum, { quantity }) => sum + (quantity ?? 1), 0);
const inTheAir = () =>
  (JSON.parse(row()?.loadJson ?? "[]") as { n: number }[]).reduce(
    (sum, { n }) => sum + n,
    0,
  );
const ORE = ["ore-1", "ore-2", "metal-1"].map((id) => `keystone-yard/${id}`),
  [ORE_1, ORE_2, METAL] = ORE as [string, string, string];
const ore = () => ORE.reduce((sum, id) => sum + inCrate(id), 0) + inTheAir();
function visitor(name: string, tester: boolean, x: number, y: number) {
  const session = world.connectDevPlayer(name),
    { characterId } = world.enterPlayer(session, name);
  if (tester)
    operator("operatorSetStationTester", { characterId, allowed: true });
  stand(characterId, x, y);
  return { session, characterId };
}
const stand = (characterId: string, x: number, y: number) =>
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    expect(placeOnStation(ctx, characterId, STATION, { deck: 1, x, y })).toBe(
      true,
    );
  });
const order = (session: TestSession, on: boolean, orders: unknown) =>
  world.harness.withReducerTx(session.auth, (ctx) => {
    (worldModule.setStationCrane as any)(ctx, {
      stationId: STATION,
      craneId: CRANE,
      on,
      ordersJson: JSON.stringify(orders),
      operationId: op(),
    });
  });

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
  for (const designId of ["keystone-iron", "keystone-yard"])
    operator("operatorPlaceFactoryLine", { instanceId: STATION, designId });
  staff = visitor("Staff", true, 135.5, 49.6);
  // Within the yard ore stays ore and can be counted.
  order(staff.session, true, [
    { from: ORE_1, to: METAL },
    { from: ORE_2, to: METAL },
  ]);
});

test("goods go from crate to crate, and at every moment there is as much as before", () => {
  supply("keystone-yard", "ore-1", 300);
  supply("keystone-yard", "ore-2", 40);
  let most = 0;
  run(120, () => {
    expect(ore()).toBe(340);
    most = Math.max(most, inTheAir());
  });
  expect(most).toBeGreaterThan(0);
  expect(inCrate(METAL)).toBe(340);
  expect(row()).toMatchObject({ loadJson: "[]", stage: "" });
});

test("it draws power from its hall while it is under way, and none at rest", () => {
  const draw = () =>
    db().stationSectionPower.id.find(`${STATION}/works`)!.demandW;
  run(20);
  const still = draw();
  supply("keystone-yard", "ore-1", 40);
  untilItCarries();
  expect(draw() - still).toBeCloseTo(CRANE_POWER_KW.bridge * 1000);
  run(60);
  expect(row()).toMatchObject({ stage: "" });
  expect(draw()).toBeCloseTo(still);
});

test("by the plan it brings ore to the iron line and the ingots back", () => {
  order(staff.session, true, bridge.orders);
  supply("keystone-yard", "ore-1", 200);
  run(240);
  expect(inCrate(ORE_1)).toBeLessThan(200);
  expect(inCrate(METAL, "iron-ingot")).toBeGreaterThan(0);
});

test("a crate that fills up while the load is in the air keeps the rest on the hook", () => {
  supply("keystone-yard", "ore-1", 300);
  untilItCarries();
  const load = inTheAir();
  // Somebody fills the other crate meanwhile.
  expect(() => {
    for (;;) supply("keystone-yard", "metal-1", 4000);
  }).toThrow("full");
  const all = ore();
  expect(all).toBeGreaterThan(300);
  run(60);
  expect(row()).toMatchObject({ stage: "carry", note: "full" });
  expect(inTheAir()).toBe(load);
  expect(ore()).toBe(all);
});

test("it stops over people, holds its load there and goes on when they leave", () => {
  const { characterId } = visitor("Walker", false, 136, 48.6);
  supply("keystone-yard", "ore-1", 300);
  untilItCarries();
  const hook = () => craneNow(bridge, row() as unknown as CraneRun, micros());
  // On the free floor between the two crates, where the load comes along.
  const { toX, toY } = row()!,
    [x, y] = hook().at;
  stand(characterId, (x + toX) / 2, (y + toY) / 2);
  const { localX, localY } = db().character.id.find(characterId)!;
  for (let i = 0; i < 20 && !row()?.note; i++) run(1);
  expect(row()).toMatchObject({ stage: "carry", note: "people" });
  expect(
    Math.hypot(hook().at[0] - localX, hook().at[1] - localY),
  ).toBeGreaterThan(0.5);
  const held = hook().at;
  run(20);
  expect(hook().at).toEqual(held);
  expect(ore()).toBe(300);
  stand(characterId, 136, 48.6);
  run(40);
  expect(inCrate(METAL)).toBeGreaterThan(0);
  expect(ore()).toBe(300);
});

test("only staff at the desk command it, and only crates that it reaches", () => {
  const guest = visitor("Guest", false, 134.6, 49.6),
    good = [{ from: ORE_1, to: METAL }];
  expect(() => order(guest.session, false, good)).toThrow("staff");
  expect(() =>
    order(staff.session, true, [
      { from: "keystone-frames/ore", to: "keystone-iron/ore" },
    ]),
  ).toThrow("reach");
  order(staff.session, false, good);
  supply("keystone-yard", "ore-1", 300);
  run(40);
  expect(row()).toBeFalsy();
  const seen = ({ session }: typeof staff) =>
    (worldModule.visibleStationCranes as any)(
      world.harness.viewContext(session.auth),
    ).find(({ craneId }: { craneId: string }) => craneId === CRANE);
  expect(seen(staff)).toMatchObject({ on: false, mayOrder: true });
  expect(seen(guest)).toMatchObject({ mayOrder: false, ordersJson: "[]" });
  stand(staff.characterId, 100, 47.5);
  expect(() => order(staff.session, true, good)).toThrow("desk");
  // From another part of the station nobody sees it.
  stand(guest.characterId, 40, 50);
  expect(seen(guest)).toBeUndefined();
});
