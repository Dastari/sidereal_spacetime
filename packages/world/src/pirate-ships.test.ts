import { changeMoney, moneyOf } from "./wallet";
import { CREDITS } from "@sidereal/content/currencies";
import type { ownFlightCalls } from "./flight-calls";
import { addShipMotion } from "./ship-place";
import { roomForTraffic } from "./traffic-watch";
import { ENCOUNTERS } from "@sidereal/content/economy-private";
import { expect, test } from "vitest";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import { ACUBENS, HOME_SYSTEM } from "@sidereal/content/star-systems";
import { WILD_GATES } from "@sidereal/content/wild-gates";
import { shipPart } from "@sidereal/content/ship-part-items";
import { levelStart } from "@sidereal/sim/progression";
import { CAPTAIN } from "@sidereal/sim/ship-captain";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import * as worldModule from "./index";
import { damageComponent } from "./combat-damage";
import { roundsIn } from "./ship-ammo-stores";
import { addGridCrate } from "./grid-storage-test-fixture";
import { pilotedShip } from "./pilot-test-support";
import { PIRATE_BASES, PIRATES, stockAt } from "./pirate-ships";
import { isHelmBroken } from "./helm-damage";
import { runningQuest } from "./rules/definitions";
import { installPrefabShip } from "./prefab-ship-authority";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { applyShipStrike } from "./ship-strike";
import { shipPrefabBinding } from "./ship-logic";

const BASE = PIRATE_BASES[0];
type Visit = ReturnType<typeof visit>;

const level = (v: Visit, to: number) =>
  v.operator((ctx) => {
    const { characterId } = v,
      experience = BigInt(levelStart(to)),
      old = ctx.db.characterProgress.characterId.find(characterId);
    if (old)
      ctx.db.characterProgress.characterId.update({ ...old, experience });
    else
      ctx.db.characterProgress.insert({
        ...{ characterId, experience, treeRevision: 0n, lastOperationId: "" },
        ...{ day: 0, dayBonus: 0, hourStartMicros: 0n, hourPaid: 0 },
        ...{ gainSequence: 0n, gainDeed: "", gainSkill: "", gainAmount: 0 },
        gainMicros: 0n,
      });
  });

/** One player at the helm of a small ship, at the ice rocks in Acubens. */
function visit(subject: string, { cargo = true, on = true, base = BASE } = {}) {
  const ship = pilotedShip(subject, FED_WREN_PLAN_PIN),
    { db, shipId } = ship;
  ship.operator((ctx) => {
    worldModule.operatorOpenStarSystem(ctx, {
      ...{ operationId: `${subject}-open`, key: "acubens", open: true },
    });
    const admission = ctx.db.worldAdmission.characterId.find(ship.characterId)!;
    ctx.db.worldAdmission.characterId.update({
      ...admission,
      systemId: ACUBENS.id,
    });
  });
  ship.move({ systemId: ACUBENS.id, x: base.x, y: base.y, vx: 0, vy: 0 });
  const hold = `${subject}-crate`;
  ship.operator((ctx) => addGridCrate(ctx.db, shipId, hold));
  const load = (goods: boolean) =>
    ship.operator((ctx) => {
      ctx.db.inventoryItem.id.delete(`${subject}-ore`);
      if (goods)
        ctx.db.inventoryItem.insert({
          grade: 1,
          ...{ id: `${subject}-ore`, characterId: "", containerId: hold },
          ...{ definitionId: "iron-ore", equipmentSlot: "", quantity: 20 },
          ...{ x: 0, y: 0, rotated: false },
        });
    });
  load(cargo);
  const turn = (to: boolean, n: number) =>
    ship.operator((ctx) =>
      worldModule.operatorSetPirateBase(ctx, {
        ...{ operationId: `${subject}-base-${n}`, baseId: base.id },
        ...{ on: to, ships: 1 },
      }),
    );
  if (on) turn(true, 1);
  const pirate = () => [...db.pirateShip.iter()][0];
  return {
    ...{ ...ship, load, turn, pirate, base },
    at: () => shipMotionOf(db, pirate()!.shipId)!,
    stock: () => db.pirateBase.id.find(base.id)!.stock,
    until(done: () => boolean, most: number) {
      for (let i = 0; i < most; i += 2) {
        if (done()) return i;
        ship.stepWorldTicks(2);
      }
      throw Error(`Not within ${most} ticks: ${pirate()?.stage}`);
    },
    news: () =>
      (
        worldModule.ownPirateNotices as unknown as (ctx: object) => {
          stage: string;
          name: string;
          attackMicros: bigint;
          fromLevel: number;
        }[]
      )(ship.harness.viewContext(ship.pilot.auth))[0],
    breakPart: (mount: string, shipId = pirate()!.shipId) =>
      ship.operator((ctx) =>
        damageComponent(ctx, shipId, "mount:" + mount, 100_000, false, {
          causationId: "test",
        }),
      ),
  };
}
/** Rounds by kind: in the weapons of a ship, in its crates, or floating beside it. */
const sum = (rows: Iterable<{ definitionId: string; quantity: number }>) => {
  const out: Record<string, number> = {};
  for (const { definitionId: id, quantity } of rows)
    if (id.startsWith("ship-ammo-")) out[id] = (out[id] ?? 0) + quantity;
  return out;
};
const loaded = (v: Visit, shipId: string) =>
  sum(roundsIn(v.harness.viewContext(v.pilot.auth), shipId));
const aboard = (v: Visit, shipId: string) =>
  sum(
    [...v.db.shipCargoContainer.by_ship.filter(shipId)].flatMap((c) => [
      ...v.db.inventoryItem.by_container.filter(c.id),
    ]),
  );
const adrift = (v: Visit, shipId: string) =>
  sum(
    [...v.db.salvageContainer.iter()]
      .filter((s) => s.sourceId === shipId)
      .flatMap((s) => [
        ...v.db.inventoryItem.by_container.filter(s.containerId),
      ]),
  );
const FULL = { "ship-ammo-ac-30mm": 300, "ship-ammo-flak-40mm": 160 };

/** The pirate is on its way; put it in sight, as it would be a minute later. */
const near = (v: Visit, m = 380) => {
  // The test database cannot be read from outside while a step is open.
  const { shipId } = v.pirate()!;
  v.operator((ctx) => {
    const spot = { x: v.base.x, y: v.base.y + m },
      { cellX, cellY } = spatialCell(spot);
    saveShipMotion(ctx.db, {
      ...shipMotionOf<ShipMotionRow>(ctx.db, shipId)!,
      ...{ ...spot, heading: Math.PI, vx: 0, vy: 0, omega: 0 },
      ...{ cellX: BigInt(cellX), cellY: BigInt(cellY) },
    });
  });
};

/** The player has just hit this ship. */
const hitBy = (v: Visit, shipId: string) =>
  v.operator((ctx) => {
    const row = ctx.db.shipDefense.shipId.find(shipId);
    const next = {
      ...(row ?? {
        ...{ shipId, pilotId: "", connection: "", heading: 0 },
        ...{ dueMicros: 0xffffffffffffffffn, updatedMicros: 0n },
        ...{ status: "Manual", lastDamage: 0, shotsLeft: -1 },
      }),
      attacker: v.shipId,
      untilMicros: ctx.timestamp.microsSinceUnixEpoch + 5_000_000n,
    };
    if (row) ctx.db.shipDefense.shipId.update(next);
    else ctx.db.shipDefense.insert(next);
  });

test("a raider loses thrust and turning force, then breaks contact when its last dish goes", () => {
  const v = visit("damaged-raider", { cargo: false });
  v.until(() => !!v.pirate(), 160);
  const { shipId } = v.pirate()!;
  const envelope = () =>
    JSON.parse(
      v.db.constructionFlightCompiled.shipId.find(shipId)!.envelopeJson,
    );
  v.stepWorldTicks(20);
  const intact = envelope();
  v.breakPart("block");
  v.stepWorldTicks(20);
  const hurt = envelope();
  expect(hurt.forward).toBeGreaterThan(0);
  expect(hurt.forward).toBeLessThan(intact.forward);
  expect(hurt.angularPositive + hurt.angularNegative).toBeLessThan(
    intact.angularPositive + intact.angularNegative,
  );

  // It can still return fire on the remaining engines.
  near(v, 250);
  hitBy(v, shipId);
  const shots = () =>
    [...v.db.shipWeaponCycle.by_ship.filter(shipId)].map((row) => row.sequence);
  v.until(() => shots().length > 0, 100);
  expect(v.pirate()!.stage).toBe("attack");
  const before = shots();
  v.breakPart("sensor");
  v.until(() => v.pirate()!.stage === "leaving", 20);
  v.stepWorldTicks(40);
  expect(shots()).toEqual(before);
}, 120_000);

test("pirates are off until an operator turns them on", () => {
  // At home only near a station that sends help, and never for beginners.
  for (const base of PIRATE_BASES)
    if (base.systemId === HOME_SYSTEM)
      expect(base).toMatchObject({
        station: "keystone",
        fromLevel: expect.any(Number),
      });
  const v = visit("pirate-off", { on: false });
  v.stepWorldTicks(60);
  expect(v.pirate()).toBeUndefined();
  expect(() =>
    v.run(v.pilot.auth, (ctx) =>
      worldModule.operatorSetPirateBase(ctx, {
        ...{ operationId: "not-mine", baseId: BASE.id, on: true, ships: 1 },
      }),
    ),
  ).toThrow("operator");
  // The clock of the stock: one ship in twelve hours, never more than there is room for.
  const row = { id: BASE.id, on: true, ships: 1, stock: 0, stockMicros: 0n };
  expect(stockAt(row, PIRATES.buildMicros - 1n).stock).toBe(0);
  expect(stockAt(row, PIRATES.buildMicros).stock).toBe(1);
  expect(stockAt(row, PIRATES.buildMicros * 9n).stock).toBe(2);
}, 60_000);

test("it warns a ship with cargo, fights by the rules of guns, flees damaged, and gives up", () => {
  const v = visit("pirate-fight");
  v.move({ heading: 0 });
  v.until(() => !!v.pirate(), 160);
  // Nobody sees it appear, and it is one of two in the stock.
  expect(Math.hypot(v.at().x - BASE.x, v.at().y - BASE.y)).toBeGreaterThan(
    PIRATES.outOfSightM,
  );
  expect(v.stock()).toBe(1);
  // Its guns are full, and the crate on its cargo grid holds as much again.
  expect(loaded(v, v.pirate()!.shipId)).toEqual(FULL);
  expect(aboard(v, v.pirate()!.shipId)).toEqual(FULL);
  near(v);
  v.until(() => v.pirate()!.stage === "warning", 40);
  const warned = v.pirate()!;
  expect(v.news()?.attackMicros).toBe(warned.stageMicros + 20_000_000n);
  expect(v.news()).toMatchObject({ stage: "warning", name: "Snaffler" });
  v.stepWorldTicks(200);
  // Ten seconds of a warning write nothing about it.
  expect(v.pirate()).toEqual(warned);
  const fired = () => [...v.db.shipWeaponCycle.by_ship.filter(warned.shipId)];
  expect(fired()).toHaveLength(0);

  v.until(() => v.pirate()!.stage === "attack", 220);
  expect(v.pirate()!.aimAt).toContain("mount:");
  v.until(
    () => [...v.db.shipVoxelDamage.by_ship.filter(v.shipId)].length > 0,
    400,
  );
  // Bow on, a small ship that does nothing at all still has its helm after a quarter of a minute.
  v.stepWorldTicks(300);
  expect(v.pirate()!.stage).toBe("attack");
  expect(isHelmBroken(v.db, v.shipId)).toBe(false);
  // What it fires comes out of its guns, and they take more out of the crate alone.
  const total = () =>
    Object.keys(FULL).map(
      (id) =>
        (loaded(v, warned.shipId)[id] ?? 0) +
        (aboard(v, warned.shipId)[id] ?? 0),
    );
  expect(aboard(v, warned.shipId)).not.toEqual(FULL);
  expect([...v.db.shipReserve.iter()]).toEqual([]);

  v.breakPart("guns");
  v.until(() => v.pirate()!.stage === "leaving", 10);
  const shots = fired().map((r) => r.sequence);
  v.until(() => Math.hypot(v.at().vx, v.at().vy) > 40, 600);
  expect(fired().map((r) => r.sequence)).toEqual(shots);

  // Somebody on Tumbe pays for this, once it has given up and not before.
  const quest = () =>
    v.db.characterQuest.id.find(`toll-at-the-rocks|${v.characterId}`)!;
  v.operator((ctx) => {
    const questId = "toll-at-the-rocks",
      { characterId } = v;
    ctx.db.characterQuest.insert({
      ...{ id: `${questId}|${characterId}`, questId, characterId },
      ...{ ref: runningQuest(ctx, questId)!.ref, open: true, waits: "deed" },
      ...{ step: 0, have: 0, startedMs: 0, finished: 0, finishedMs: 0 },
      ...{ endsMicros: 0n, failed: "", lostMs: 0, givenUp: false },
    });
  });
  hitBy(v, warned.shipId);
  expect(quest().waits).toBe("deed");
  const [shells = 0, flak = 0] = total();
  expect(shells + flak).toBeLessThan(2 * (300 + 160));
  for (const mount of ["block", "block-b", "small"]) v.breakPart(mount);
  v.until(() => v.pirate()!.stage === "beaten", 200);
  // A third of the rest floats beside the wreck, once, and nothing stays aboard.
  expect(adrift(v, warned.shipId)).toEqual({
    "ship-ammo-ac-30mm": Math.floor(shells / 3),
    "ship-ammo-flak-40mm": Math.floor(flak / 3),
  });
  expect([loaded(v, warned.shipId), aboard(v, warned.shipId)]).toEqual([
    {},
    {},
  ]);
  expect(quest().waits).toBe("report");
  expect(v.db.characterProgress.characterId.find(v.characterId)).toMatchObject({
    gainDeed: "Pirate beaten",
  });
  expect(v.news()).toBeUndefined(); // It fled beyond local sight before it stopped.
  const pile = [...v.db.salvageContainer.by_system.filter(ACUBENS.id)].find(
    ({ sourceId, kind }) =>
      kind === "ship_wreck" ? sourceId === warned.shipId : false,
  )!;
  // Its crates wear the colours of the pirates, like the wreck.
  const crates = [...v.db.salvageContainer.iter()].filter(
    (s) => s.kind === "loot_crate" && s.sourceId === warned.shipId,
  );
  expect(new Set(crates.map(({ theme }) => theme))).toEqual(
    new Set([shipPrefabBinding(v.db, warned.shipId)!.doc.theme]),
  );
  const parts = [
    ...v.db.inventoryItem.by_container.filter(pile.containerId),
  ].filter((i) => shipPart(i.definitionId));
  expect(parts).toHaveLength(1);
  for (const { definitionId } of parts)
    expect(definitionId).not.toMatch(/autocannon|thrust-block/);

  // A kill brings no new one: the second comes from the stock, then there is none.
  // But not at once: first there is time to search the wreck.
  v.stepWorldTicks(100);
  expect(v.stock()).toBe(1);
  v.advanceMicros(PIRATES.restMicros);
  v.until(() => v.stock() === 0, 100);
  // The hull stays for half an hour, and longer while somebody is beside it.
  v.advanceMicros(PIRATES.wreckMicros);
  const { x, y } = shipMotionOf(v.db, warned.shipId)!;
  v.move({ x: x + 200, y, vx: 0, vy: 0 });
  v.stepWorldTicks(40);
  expect(v.db.ship.id.find(warned.shipId)).toBeTruthy();
  expect(v.news()?.stage).toBe("beaten");
  v.move({ x: x + 5_000, y });
  v.stepWorldTicks(40);
  expect(v.db.ship.id.find(warned.shipId)).toBeNull();
}, 240_000);

test("a ship without cargo is left alone, and alone the pirate goes home whole", () => {
  const v = visit("pirate-peace", { cargo: false });
  v.until(() => !!v.pirate(), 160);
  const { shipId } = v.pirate()!;
  near(v);
  v.stepWorldTicks(100);
  expect(v.pirate()!.stage).toBe("patrol");
  v.load(true);
  v.until(() => v.pirate()!.stage === "warning", 40);
  // Without a helm or a computer a ship can neither steer nor shoot: the pirate lets it be until that
  // is patched.
  for (const part of ["helm", "core"]) {
    v.breakPart(part, v.shipId);
    v.until(() => v.pirate()!.stage === "patrol", 20);
    v.operator((ctx) =>
      ctx.db.shipComponentDamage.id.delete(`${v.shipId}|mount:${part}`),
    );
    v.until(() => v.pirate()!.stage === "warning", 40);
  }
  // Cargo dropped: it loses interest.
  v.load(false);
  v.until(() => v.pirate()!.stage === "patrol", 20);

  // Who shoots first is fought without a warning.
  hitBy(v, shipId);
  v.until(() => v.pirate()!.stage === "attack", 20);
  v.until(() => v.pirate()!.stage === "patrol", 200);

  // At the gate nobody is attacked, and far away from everybody it goes home.
  v.move({ x: ACUBENS.gate.x, y: ACUBENS.gate.y - 2_000, vx: 0, vy: 0 });
  v.until(() => !v.pirate(), 1_400);
  expect(v.db.ship.id.find(shipId)).toBeNull();
  // Nothing of it is left. Who shot at whom runs out by itself.
  const text = (row: object) =>
    Object.values(row)
      .filter((x) => typeof x === "string")
      .join();
  for (const [name, table] of Object.entries(v.db))
    if (!/lifecycle|Operation|Consumption|shipDefense/i.test(name))
      for (const row of (table as { iter?(): Iterable<object> }).iter?.() ?? [])
        expect(text(row), name).not.toContain(shipId);
  // Only a damaged ship would cost it one.
  const whole = v.stock();
  expect(whole).toBe(2);
}, 240_000);

test("a hull that lies between them does not keep it from fighting", () => {
  const v = visit("pirate-behind");
  v.until(() => !!v.pirate(), 160);
  const { shipId } = v.pirate()!;
  near(v, 230);
  v.operator((ctx) =>
    installPrefabShip(
      ctx,
      undefined,
      {
        prefabId: FED_WREN_PLAN_PIN.prefabId,
        name: "Hulk",
        pose: {
          ...{ kind: "at", systemId: ACUBENS.id, heading: 1 },
          ...{ x: BASE.x, y: BASE.y + 115 },
        },
      },
      { boardActor: false, unowned: true },
    ),
  );
  v.until(() => v.pirate()!.stage === "attack", 460);
  v.until(
    () => [...v.db.shipWeaponCycle.by_ship.filter(shipId)].length > 0,
    900,
  );
}, 240_000);

test("without rounds in guns and crate a pirate breaks off, and brings no new ones", () => {
  const v = visit("pirate-empty");
  v.until(() => !!v.pirate(), 160);
  const { shipId } = v.pirate()!;
  near(v);
  v.until(() => v.pirate()!.stage === "attack", 600);
  v.operator((ctx) => {
    for (const { containerId } of [
      ...ctx.db.inventoryContainerScope.iter(),
    ].filter((s) => s.instanceId === shipId))
      for (const { id } of [
        ...ctx.db.inventoryItem.by_container.filter(containerId),
      ]) {
        ctx.db.inventoryItemMembership.itemId.delete(id);
        ctx.db.inventoryItem.id.delete(id);
      }
  });
  v.until(() => v.pirate()!.stage === "leaving", 20);
  v.stepWorldTicks(200);
  expect(loaded(v, shipId)).toEqual({});
}, 240_000);

test("no pirate waits right behind a gate or beside its station", () => {
  const gates = [{ systemId: ACUBENS.id, ...ACUBENS.gate }, ...WILD_GATES];
  for (const base of PIRATE_BASES) {
    // Counted from the station.
    if (base.station)
      expect(Math.hypot(base.x, base.y)).toBeGreaterThan(
        PIRATES.areaM + PIRATES.followM + PIRATES.stationM,
      );
    else
      for (const gate of gates.filter((g) => g.systemId === base.systemId))
        // More than 40 seconds straight on from the gate.
        expect(
          Math.hypot(base.x - gate.x, base.y - gate.y) - PIRATES.areaM,
        ).toBeGreaterThan(40 * SHIP_FLIGHT_SPEED.forward);
  }
});

test("at the wild gate it tells a crew below its level so, and does them no harm", () => {
  const base = PIRATE_BASES.find(({ id }) => id === "alisio")!,
    v = visit("pirate-watch", { base });
  v.until(() => !!v.pirate(), 160);
  near(v);
  v.until(() => v.pirate()!.stage === "watching", 40);
  expect(v.news()).toMatchObject({ stage: "watching", fromLevel: 8 });
  // Longer than a warning.
  v.stepWorldTicks(25 * 20);
  expect(v.pirate()!.stage).toBe("watching");
  hitBy(v, v.pirate()!.shipId);
  v.until(() => v.pirate()!.stage === "attack", 20);
}, 120_000);

test("a pirate spares beginners, and nobody else", () => {
  const v = visit("pirate-fair");
  v.until(() => !!v.pirate(), 160);
  const { shipId } = v.pirate()!;
  /** What arrives of 100. */
  const strike = (from: string, to: string) => {
    let got = 0;
    v.operator((ctx) => {
      const hit = applyShipStrike(
        ctx,
        from,
        to,
        [0, 0],
        100,
        "kinetic",
        "test",
      );
      if (typeof hit !== "string") got = hit.structural + hit.damage;
    });
    return got;
  };
  level(v, CAPTAIN.mildLevel);
  const mild = strike(shipId, v.shipId);
  level(v, CAPTAIN.fullLevel);
  const full = strike(shipId, v.shipId);
  expect(full).toBeGreaterThan(0);
  expect(mild / full).toBeCloseTo(CAPTAIN.mildShare);
}, 60_000);

/** The supply ship of the depot at the gate (#1441), due in so many seconds. */
function expectSupplies(v: Visit, name: string, seconds: number) {
  const id = JSON.stringify([ACUBENS.depot.id, "supply"]);
  v.operator((ctx) =>
    worldModule.operatorSetFreighters(ctx, { operationId: name, on: true }),
  );
  // The shelves of the depot are set up, and its first ship is loaded.
  v.stepWorldTicks(2, 60_000_000n);
  v.operator((ctx) =>
    ctx.db.stationDelivery.id.update({
      ...ctx.db.stationDelivery.id.find(id)!,
      arrivesMicros:
        ctx.timestamp.microsSinceUnixEpoch + BigInt(seconds) * 1_000_000n,
    }),
  );
  return {
    delivery: () => v.db.stationDelivery.id.find(id)!,
    hauler: () => [...v.db.freighter.iter()][0],
    where: () => shipMotionOf(v.db, [...v.db.freighter.iter()][0]!.shipId)!,
  };
}

test("the supply ship of the depot flies between the ice rocks, unloads there and leaves empty", () => {
  const v = visit("depot-supplies", { on: false });
  v.move({ x: BASE.x + 1_000, y: BASE.y });
  const s = expectSupplies(v, "depot-supplies", 175),
    { arrivesMicros, goods } = s.delivery();
  expect(JSON.parse(goods).length).toBeGreaterThan(0);
  v.until(() => !!s.hauler(), 120);
  v.move({ x: ACUBENS.depot.x + 900, y: ACUBENS.depot.y + 200 });
  v.until(() => s.hauler()!.stage === "leaving", 4_800);
  // On time, whole, and beside the depot.
  expect(s.delivery().arrivesMicros).toBeGreaterThan(arrivesMicros);
  const { x, y } = s.where();
  expect(Math.hypot(x - ACUBENS.depot.x, y - ACUBENS.depot.y)).toBeLessThan(
    ACUBENS.depot.radiusM + 120,
  );
  const { shipId } = s.hauler()!;
  expect([...v.db.shipComponentDamage.by_ship.filter(shipId)]).toEqual([]);
  expect(
    [...v.db.stationStockChange.iter()]
      .filter((r) => r.stationId === ACUBENS.depot.id)
      .map((r) => r.kind),
  ).toEqual(["opening", "supply"]);
  // Which gap between the rocks it takes changes with a few metres at its start.
  v.until(() => !s.hauler(), 2_800);
  expect(v.db.ship.id.find(shipId)).toBeNull();
}, 240_000);

test("a pirate attacks the supply ship, only witnesses identify it, and it flees with its goods", () => {
  const v = visit("pirate-robs", { cargo: false });
  v.move({ x: BASE.x + 1_000, y: BASE.y });
  v.until(() => !!v.pirate(), 160);
  const s = expectSupplies(v, "pirate-robs", 175),
    { arrivesMicros, goods } = s.delivery();
  v.until(() => !!s.hauler(), 120);
  v.until(() => s.where().y < BASE.y + PIRATES.areaM, 400);
  near(v, 600);
  v.until(() => v.pirate()!.stage === "warning", 40);
  expect(v.pirate()!.targetShipId).toBe(s.hauler()!.shipId);
  expect(v.news()).toBeUndefined();
  v.until(() => v.pirate()?.stage === "attack", 600);
  expect(v.news()).toBeUndefined();
  const hit = s.where(),
    hunter = v.at();
  v.move({ x: (hit.x + hunter.x) / 2 + 50, y: (hit.y + hunter.y) / 2 });
  v.until(() => v.news()?.stage === "hunting", 300);
  v.move({ x: BASE.x + 1_000, y: BASE.y });
  v.until(() => s.hauler()!.stage === "fleeing", 900);
  expect(s.hauler()!.threatShipId).toBe(v.pirate()!.shipId);
  // The depot has nothing to say to a pirate.
  expect([...v.db.stationCaution.iter()]).toEqual([]);
  expect(s.delivery().goods).toBe(goods);
  expect(s.delivery().arrivesMicros).toBeGreaterThan(arrivesMicros);
}, 240_000);

test("a warning is one offer to the current helm at the quoted price", () => {
  const v = visit("pirate-passage");
  v.until(() => !!v.pirate(), 160);
  near(v);
  v.until(() => v.pirate()!.stage === "warning", 40);
  const { db, characterId, pilot } = v;
  v.operator((ctx) =>
    changeMoney(ctx, ctx.db.character.id.find(characterId)!, {
      currency: CREDITS,
      delta: 100n,
      reason: "test",
      operationId: "test-funds",
    }),
  );
  const call = (worldModule.ownFlightCalls as unknown as typeof ownFlightCalls)(
    v.harness.viewContext(pilot.auth),
  )[0]!;
  expect(call.kind).toBe("toll");
  const pay = (credits: bigint) =>
    v.run(pilot.auth, (ctx) =>
      worldModule.answerFlightCall(ctx, {
        shipId: call.shipId,
        since: call.since,
        kind: call.kind,
        credits,
        sequence: v.next(),
      }),
    );
  const balance = () => moneyOf(db, characterId, CREDITS).balance,
    start = balance();
  expect(() => pay(call.credits - 1n)).toThrow();
  expect(balance()).toBe(start);
  pay(call.credits);
  expect(v.pirate()!.stage).toBe("leaving");
  expect(() => pay(call.credits)).toThrow();
  expect(balance()).toBe(start - call.credits);
  expect(db.pirateBase.id.find(v.base.id)?.loot).toBe(Number(call.credits));
}, 90000);

test("an attack cannot carry over to a new victim or keep flying without witnesses", () => {
  const v = visit("new-warning");
  level(v, 3);
  v.until(() => !!v.pirate(), 160);
  near(v);
  v.until(() => v.pirate()!.stage === "warning", 40);
  const old = v.pirate()!;
  expect(old.warningS).toBe(20);
  level(v, 4);
  v.stepWorldTicks(6);
  expect(v.news()?.attackMicros).toBe(old.stageMicros + 20_000_000n);
  v.operator((ctx) =>
    ctx.db.pirateShip.shipId.update({
      ...old,
      stage: "attack",
      targetShipId: "previous",
    }),
  );
  v.stepWorldTicks(6);
  expect(v.pirate()).toMatchObject({
    stage: "warning",
    targetShipId: v.shipId,
  });
  expect(v.pirate()!.stageMicros).toBeGreaterThan(old.stageMicros);
  expect(v.news()?.attackMicros).toBe(v.pirate()!.stageMicros + 12_000_000n);
  v.move({ x: BASE.x + 20000, y: BASE.y + 20000, vx: 0, vy: 0 });
  v.stepWorldTicks(6);
  expect(v.pirate()).toBeUndefined();
});

test("freighters, raiders and the Watch share a system limit and leave wrecks out of it", () => {
  const v = visit("flight-limit");
  v.until(() => !!v.pirate(), 160);
  const source = v.pirate()!,
    motion = v.at();
  v.operator((ctx) => {
    const db = ctx.db;
    for (let i = 1; i < ENCOUNTERS.flying; i++) {
      const shipId = "traffic-" + i;
      addShipMotion(db, { ...motion, shipId });
      db.freighter.insert({
        shipId,
        deliveryId: shipId,
        stationId: "",
        arrivesMicros: 1n,
        stage: "hauling",
        stageMicros: 1n,
        threatShipId: "",
        stuckMicros: 0n,
        aloneMicros: 0n,
      });
    }
    expect(roomForTraffic(db, motion.systemId)).toBe(false);
    expect(roomForTraffic(db, motion.systemId, true)).toBe(false);
    db.pirateShip.shipId.update({ ...source, stage: "beaten" });
    expect(roomForTraffic(db, motion.systemId, true)).toBe(true);
  });
});
