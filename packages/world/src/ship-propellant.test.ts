import { expect, test } from "vitest";
import { PUMP_ID } from "@sidereal/content/service-depots";
import { SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import { HOME_SYSTEM, SERVICE_DEPOTS } from "@sidereal/content/star-systems";
import * as worldModule from "./index";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { updateShipWorldPose } from "./eva-docking";
import { saveFuel, tanksOf } from "./ship-running";

function setup() {
  const world = createWorldTestContext();
  world.configureStarterPrefab(FED_BASTION_PIN);
  const owner = world.connectDevPlayer("pilot");
  const { characterId, shipId } = world.enterPlayer(owner, "Pilot");
  const as = (
    session: TestSession,
    name: keyof typeof worldModule,
    args: object,
  ) =>
    world.harness.withReducerTx(session.auth, (ctx) => {
      (worldModule[name] as any)(ctx, args);
    });
  as(owner, "claimStarterKit", {});
  // Step once so ship_propellant tanks are initialized.
  world.stepWorldTicks(2);
  const db = () => world.harness.db;
  const revision = () =>
    db().inventoryState.characterId.find(characterId)!.revision;
  const fuelCanister = () => {
    const item = [...db().inventoryItem.by_character.filter(characterId)].find(
      (i) => i.definitionId === "resource-canister",
    )!;
    return [...db().inventoryContainer.iter()].find(
      (c) => c.parentItemId === item.id,
    )!;
  };
  return { world, owner, characterId, shipId, as, db, revision, fuelCanister };
}

test("a player aboard their ship pours fuel from a carried fuel canister into a drained tank", () => {
  const { world, owner, shipId, as, db, revision, fuelCanister } = setup();
  const tanks = tanksOf(db() as any, shipId);
  expect(tanks.length).toBeGreaterThan(0);
  const tank = tanks[0]!;
  // Drain 10 L from the tank.
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    saveFuel(
      ctx.db as any,
      shipId,
      tanks.map((t) =>
        t.id === tank.id ? { ...t, remainingL: t.capacityL - 10 } : t,
      ),
    );
  });
  const canBefore = fuelCanister();
  expect(canBefore.liquidType).toBe("fuel");
  expect(canBefore.amountLitres).toBeGreaterThan(0);

  const op = {
    containerId: canBefore.id,
    tankId: tank.id,
    litres: 5,
    expectedRevision: revision(),
    operationId: "refuel-1",
  };
  as(owner, "refuelShipFromCanister", op);
  const canAfter = fuelCanister();
  const tankAfter = tanksOf(db() as any, shipId).find((t) => t.id === tank.id)!;
  expect(canAfter.amountLitres).toBeCloseTo(0, 6);
  expect(tankAfter.remainingL).toBeCloseTo(
    tank.capacityL - 10 + canBefore.amountLitres,
    6,
  );

  // Replaying the exact same operationId is a no-op.
  as(owner, "refuelShipFromCanister", op);
  expect(
    tanksOf(db() as any, shipId).find((t) => t.id === tank.id)!.remainingL,
  ).toBeCloseTo(tankAfter.remainingL, 6);

  // Refuses empty canister.
  expect(() =>
    as(owner, "refuelShipFromCanister", {
      containerId: canAfter.id,
      tankId: tank.id,
      litres: 1,
      expectedRevision: revision(),
      operationId: "refuel-empty",
    }),
  ).toThrow("Fuel canister is empty");
});

test("refuelShipFromCanister refuses full tanks, destroyed tanks, non-fuel containers, and strangers", () => {
  const { world, owner, shipId, as, db, revision, fuelCanister } = setup();
  const can = fuelCanister();
  const tank = tanksOf(db() as any, shipId)[0]!;

  // Tank starts full -> refused.
  expect(() =>
    as(owner, "refuelShipFromCanister", {
      containerId: can.id,
      tankId: tank.id,
      litres: 1,
      expectedRevision: revision(),
      operationId: "refuel-full",
    }),
  ).toThrow("Fuel tank is already full");

  // Non-fuel grid container -> refused.
  const grid = [...db().inventoryContainer.iter()].find(
    (c) =>
      c.characterId === db().character.iter().next().value!.id &&
      c.kind === "grid",
  )!;
  expect(() =>
    as(owner, "refuelShipFromCanister", {
      containerId: grid.id,
      tankId: tank.id,
      litres: 1,
      expectedRevision: revision(),
      operationId: "refuel-grid",
    }),
  ).toThrow("A fuel canister is required");

  // Destroyed tank -> refused even when drained.
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    saveFuel(
      ctx.db as any,
      shipId,
      tanksOf(ctx.db as any, shipId).map((t) =>
        t.id === tank.id ? { ...t, remainingL: t.capacityL - 10 } : t,
      ),
    );
    const dev = ctx.db.shipPowerDevice.id.find(tank.id)!;
    ctx.db.shipComponentDamage.insert({
      id: `${shipId}|${dev.mountId}`,
      shipId,
      objectId: dev.mountId,
      componentId: tank.id,
      catalog: "ship-components-v1@4",
      hp: 0,
      maxHp: 100,
      state: "destroyed",
      performance: 0,
      revision: 1n,
      updatedMicros: 1n,
      vitalMicros: 0n,
    });
  });
  expect(() =>
    as(owner, "refuelShipFromCanister", {
      containerId: can.id,
      tankId: tank.id,
      litres: 1,
      expectedRevision: revision(),
      operationId: "refuel-dead-tank",
    }),
  ).toThrow("Fuel tank is destroyed");
});

test("a depot gives the first tenth of a tank and sells the rest by the litre", () => {
  const { world, owner, characterId, shipId, as, db } = setup();
  const depot = SERVICE_DEPOTS[HOME_SYSTEM]!;
  const place = (x: number) =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) => {
      updateShipWorldPose(ctx, ctx.db.shipWorldMotion.shipId.find(shipId)!, {
        x,
        y: depot.y,
        heading: 0,
        vx: 0,
        vy: 0,
        omega: 0,
      });
    });
  const fuel = () => {
    const tanks = tanksOf(db() as any, shipId);
    return tanks.reduce((sum, t) => sum + t.remainingL, 0);
  };
  const capacity = tanksOf(db() as any, shipId).reduce(
    (sum, t) => sum + t.capacityL,
    0,
  );
  const credits = () =>
    db().characterWallet.characterId.find(characterId)!.credits;
  let n = 0;
  const buy = (litres: number, mostCredits: number, more: object = {}) =>
    as(owner, "buyShipFuel", {
      ...{ shipId, stationId: depot.id, litres, mostCredits },
      operationId: `buy-fuel-${++n}`,
      ...more,
    });
  const empty = () =>
    world.harness.withReducerTx(world.operatorAuth, (ctx) =>
      saveFuel(
        ctx.db as any,
        shipId,
        tanksOf(ctx.db as any, shipId).map((t) => ({ ...t, remainingL: 0 })),
      ),
    );

  // Nobody flies for nothing: an empty tank gets a tenth at a depot, and no more.
  place(depot.x);
  empty();
  world.stepWorldTicks(400);
  expect(fuel()).toBeGreaterThan(capacity * 0.09);
  expect(fuel()).toBeLessThanOrEqual(capacity * 0.1 + 1e-6);
  expect(credits()).toBe(500n);

  // Part of a tank, for the price that was shown.
  const before = fuel();
  expect(() => buy(200, 49)).toThrow("The price has changed");
  const once = { operationId: "buy-fuel-once" };
  buy(200, 50, once);
  buy(200, 50, once);
  expect(fuel()).toBeCloseTo(before + 200, 3);
  expect(credits()).toBe(450n);
  // More than the purse holds changes nothing.
  expect(() => buy(capacity, 10_000)).toThrow("Not enough credits");
  expect([credits(), fuel() < before + 201]).toEqual([450n, true]);
  // The depot sells what it has, and then nothing until the supply ship comes.
  const shelf = () =>
    [...db().stationShopStock.iter()].find(
      (r) => r.definitionId === SHIP_FUEL_ID && r.shopKey.includes(depot.id),
    )!;
  expect(shelf().quantity).toBe(12_000 - 200);
  empty();
  const last = { ...shelf(), quantity: 20 };
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    ctx.db.stationShopStock.id.update({
      ...last,
      sinceMicros: ctx.timestamp.microsSinceUnixEpoch,
    }),
  );
  buy(100, 25);
  expect([fuel(), credits(), shelf().quantity]).toEqual([20, 445n, 0]);
  expect(() => buy(100, 25)).toThrow("no fuel left here");
  // An empty pump strands nobody: the free tenth still flows.
  empty();
  world.stepWorldTicks(400);
  expect(fuel()).toBeGreaterThan(capacity * 0.09);
  expect(shelf().quantity).toBe(0);
  // Only next to a pump.
  place(depot.x + depot.radiusM + 900);
  expect(() => buy(100, 25)).toThrow("Stop at a station or depot");

  // The pump at a berth runs dry as well.
  const stationId = "port",
    pump = () =>
      [...db().stationShopStock.iter()].find(
        (r) => r.shopKey === JSON.stringify([stationId, PUMP_ID]),
      )!;
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    const { systemId } = ctx.db.shipWorldMotion.shipId.find(shipId)!;
    ctx.db.stationPlanHost.insert({
      ...{ stationId, name: "Port", planId: "keystone", planRevision: 3 },
      ...{ systemId, factionId: "", x: 0, y: 0, heading: 0, stage: "off" },
      ...{ revision: 1n, updatedMicros: 0n },
    });
    ctx.db.stationBerthClaim.insert({
      ...{ shipId, stationId, berthKey: "port/b1", berthId: "b1" },
      ...{ wantedBerthId: "", entryId: "", kind: "collar", characterId },
      ...{ phase: "docked", collarM: 0, shiftM: 0, fromX: 0, fromY: 0 },
      ...{ fromVx: 0, fromVy: 0, fromHeading: 0, fromOmega: 0 },
      ...{ toX: 0, toY: 0, toHeading: 0, moveSeconds: 0, collarOut: true },
      ...{ doorOpened: true, queuedMicros: 0n, phaseMicros: 0n },
      ...{ expiresMicros: 0n, revision: 1n },
    });
  });
  buy(100, 25, { stationId });
  expect(pump().quantity).toBe(24_000 - 100);
  const dry = { ...pump(), quantity: 0 };
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    ctx.db.stationShopStock.id.update(dry),
  );
  expect(() => buy(100, 25, { stationId })).toThrow("no fuel left here");

  // On foot on that station the service desk lists the ship, for its owner alone, and sells the fuel (#2588).
  const desk = (who = owner) =>
      (worldModule.ownDockedShips as any)(
        world.harness.viewContext(who.auth),
      ) as { shipId: string }[],
    other = world.connectDevPlayer("other"),
    visit = (
      { stationVisit }: { stationVisit: { insert(row: any): unknown } },
      { id: characterId, owner }: { id: string; owner: unknown },
      stationId: string,
    ) =>
      stationVisit.insert({
        ...{ characterId, owner, stationId, visitId: characterId, deck: 0 },
        ...{ z: 0, linkId: "", returnShipId: "", returnX: 0, returnY: 0 },
        ...{ revision: 1n, hangarId: "" },
      }),
    change = (more: { shipId?: string; phase?: string }) =>
      world.harness.withReducerTx(world.operatorAuth, (ctx) => {
        const me = ctx.db.character.id.find(characterId)!,
          claim = ctx.db.stationBerthClaim.shipId.find(shipId)!,
          { phase = claim.phase, ...on } = more;
        ctx.db.character.id.update({ ...me, ...on });
        ctx.db.stationVisit.characterId.delete(me.id);
        if (on.shipId) visit(ctx.db, me, on.shipId);
        ctx.db.stationBerthClaim.shipId.update({ ...claim, phase });
      }),
    filled = { ...dry, quantity: 300 };
  world.harness.withReducerTx(world.operatorAuth, (ctx) =>
    ctx.db.stationShopStock.id.update(filled),
  );
  empty();
  expect(desk()).toEqual([]);
  change({ shipId: stationId });
  const guest = world.enterPlayer(other, "Other").characterId;
  world.harness.withReducerTx(world.operatorAuth, (ctx) => {
    const row = ctx.db.character.id.find(guest)!;
    ctx.db.character.id.update({ ...row, shipId: stationId });
    visit(ctx.db, row, stationId);
  });
  expect(desk(other)).toEqual([]);
  buy(100, 25, { stationId });
  expect([fuel(), pump().quantity]).toEqual([100, 200]);
  expect(desk()).toEqual([
    {
      ...{ shipId, stationId, berthId: "b1" },
      ...{ remainingL: 100, capacityL: capacity, pumpL: 200 },
    },
  ]);
  // Not while it is still coming in, and not from another station.
  change({ phase: "docking" });
  expect(desk()).toEqual([]);
  expect(() => buy(100, 25, { stationId })).toThrow("Only the owner");
  change({ phase: "docked", shipId: "elsewhere" });
  expect(desk()).toEqual([]);
  expect(() => buy(100, 25, { stationId })).toThrow("Only the owner");
});
