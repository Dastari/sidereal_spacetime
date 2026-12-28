import { expect, test } from "vitest";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { FREIGHTER, HANDOVER_S } from "@sidereal/sim/freighter";
import { shipBerths } from "@sidereal/sim/station-docking";
import { parseCargo } from "@sidereal/sim/station-economy";
import * as worldModule from "./index";
import { remember } from "./captain-memory";
import { stepShipSalvageBeams } from "./ship-salvage-beam";
import type { ownFlightCalls } from "./flight-calls";
import { CAPTAIN_RULES } from "@sidereal/content/shop-economy";
import { CREDITS } from "@sidereal/content/currencies";
import { moneyOf } from "./wallet";
import { stepCaptains } from "./captains";
import { damageComponent } from "./combat-damage";
import { freighterNews } from "./freighters";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipMotionOf } from "./ship-motion";
import { noteStationHit } from "./station-defence";

const SECOND = 1_000_000n;
const ID = JSON.stringify(["keystone", "supply"]);

/** One player in open space, five kilometres from Keystone and its gate, and the supply ship's timetable. */
function visit(subject: string) {
  const ship = pilotedShip(subject, FED_WREN_PLAN_PIN),
    { db } = ship,
    { x, y, systemId } = ship.motion(),
    host = { x: x + 20_000, y: y + 20_000, heading: 0 };
  ship.operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      ...{ stationId: "keystone", planId: KEYSTONE_PLAN.id, name: "Keystone" },
      ...{ planRevision: KEYSTONE_PLAN.revision, systemId, factionId: "" },
      ...{ ...host, stage: "public", revision: 1n, updatedMicros: 0n },
    });
    ctx.db.transitGateStructure.insert({
      ...{ gateId: "out", systemId, kind: "", name: "Gate", specJson: "{}" },
      ...{ factionPaletteId: "", x: host.x - 4_000, y: host.y - 3_000 },
      ...{ heading: 0, destinationSystemId: "elsewhere" },
      ...{ destinationGateId: "", destinationX: 0, destinationY: 0 },
      ...{ destinationHeading: 0, powerAvailableMW: 0, powered: false },
      ...{ faultCode: "", lifecycle: "", revision: 1n },
      ...{ createdMicros: 0n, updatedMicros: 0n },
    });
  });
  // The shops of the station open and its first ships are loaded.
  ship.stepWorldTicks(2, 60n * SECOND);
  const delivery = () => db.stationDelivery.id.find(ID)!,
    now = () => ship.harness.clock.now().microsSinceUnixEpoch as bigint,
    /** It comes in so many seconds. */
    due = (seconds: number) =>
      ship.operator((ctx) => {
        const row = ctx.db.stationDelivery.id.find(ID)!;
        ctx.db.stationDelivery.id.update({
          ...row,
          arrivesMicros:
            ctx.timestamp.microsSinceUnixEpoch + BigInt(seconds) * SECOND,
        });
      }),
    freighter = () =>
      [...db.freighter.iter()].find(({ stage }) => stage !== "beaten");
  return {
    ...{ ...ship, host, delivery, now, due, freighter },
    turn: (on: boolean) =>
      ship.operator((ctx) =>
        worldModule.operatorSetFreighters(ctx, {
          ...{ operationId: `${subject}-${on}`, on },
        }),
      ),
    at: () => shipMotionOf(db, freighter()!.shipId)!,
    kinds: () =>
      [...db.stationStockChange.iter()]
        .filter((r) => r.stationId === "keystone")
        .map((r) => r.kind),
    hit: (part = "", amount = 100_000) =>
      ship.operator((ctx) => {
        const { shipId } = [...ctx.db.freighter.iter()].find(
          ({ stage }) => stage !== "beaten",
        )!;
        noteStationHit(ctx, shipId, ship.shipId);
        const old = ctx.db.shipDefense.shipId.find(shipId),
          row = {
            ...(old ?? {
              ...{ shipId, pilotId: "", connection: "", heading: 0 },
              ...{ dueMicros: 0xffffffffffffffffn, updatedMicros: 0n },
              ...{ status: "Manual", lastDamage: 0, shotsLeft: -1 },
            }),
            attacker: ship.shipId,
            untilMicros: ctx.timestamp.microsSinceUnixEpoch + 5n * SECOND,
          };
        if (old) ctx.db.shipDefense.shipId.update(row);
        else ctx.db.shipDefense.insert(row);
        if (part)
          damageComponent(ctx, shipId, "mount:" + part, amount, false, {
            causationId: "test",
          });
      }),
    until(done: () => boolean, most: number) {
      for (let i = 0; i < most; i += 2) {
        if (done()) return i;
        ship.stepWorldTicks(2);
      }
      throw Error(`Not within ${most} ticks: ${JSON.stringify(freighter())}`);
    },
  };
}
const ENGINES = ["block-s", "block-c", "block-p"];
const crated = (goods: string) => {
  const sum = new Map<string, number>();
  for (const [, id, , count] of parseCargo(goods))
    if (id !== SHIP_FUEL_ID && inventoryDefinition(id))
      sum.set(id, (sum.get(id) ?? 0) + count);
  return Object.fromEntries(sum);
};

test("near a player the supply ship flies to its berth, on time and with its goods", () => {
  const v = visit("freighter-comes"),
    { host } = v;
  v.move({ x: host.x - 1_500, y: host.y + 900, vx: 0, vy: 0 });
  v.due(110);
  v.stepWorldTicks(60);
  expect(v.freighter()).toBeUndefined();
  expect(() =>
    v.run(v.pilot.auth, (ctx) =>
      worldModule.operatorSetFreighters(ctx, { operationId: "no", on: true }),
    ),
  ).toThrow("operator");

  v.turn(true);
  const { arrivesMicros, goods } = v.delivery();
  v.until(() => !!v.freighter(), 120);
  const { shipId } = v.freighter()!;
  expect(v.db.ship.id.find(shipId)!.name).toBe("Supply ship Rinsey");
  expect(
    Math.hypot(v.at().x - v.motion().x, v.at().y - v.motion().y),
  ).toBeGreaterThanOrEqual(FREIGHTER.outOfSightM);
  // Nobody can couple to it and so hold it up. From out of sight nothing is said of it (#1786).
  const couple = () =>
      v.run(v.pilot.auth, (ctx) =>
        worldModule.requestShipDock(ctx, {
          ...{ shipId: v.shipId, entryId: "a", operationId: "couple" },
          ...{ targetShipId: shipId, targetEntryId: "b" },
        }),
      ),
    { x, y } = v.motion();
  expect(couple).toThrow("is not available for docking");
  v.move({ x: v.at().x + 300, y: v.at().y });
  expect(couple).toThrow("Nobody aboard that ship answers");
  v.move({ x, y });
  // One stray round: a friendly word about the right thing, and it goes on.
  v.move({ x: v.at().x + 300, y: v.at().y });
  v.hit();
  expect([...v.db.stationCaution.iter()]).toEqual([]);
  v.stepWorldTicks(68);
  v.move({ x, y });
  expect(v.freighter()!.stage).toBe("hauling");
  expect([...v.db.stationCaution.iter()]).toMatchObject([
    { stationId: "keystone", step: 1, struck: "supply ship" },
  ]);
  v.until(() => !v.freighter(), 1_600);
  // The berth has taken it over, where people see it slide in.
  const before = Number(arrivesMicros - v.now()) / 1e6;
  expect(before).toBeLessThanOrEqual(HANDOVER_S);
  expect(before).toBeGreaterThan(HANDOVER_S - 1);
  expect(v.db.ship.id.find(shipId)).toBeNull();
  expect(v.delivery()).toMatchObject({ arrivesMicros, goods });
  v.stepWorldTicks(2, 60n * SECOND);
  expect(v.kinds().at(-1)).toBe("supply");
}, 240_000);

test("with every berth taken it waits outside in plain sight, and flies off without its goods", () => {
  const v = visit("freighter-waits"),
    { host } = v;
  v.turn(true);
  v.move({ x: host.x - 1_500, y: host.y + 900, vx: 0, vy: 0 });
  v.operator((ctx) => {
    for (const { id } of shipBerths(KEYSTONE_PLAN))
      ctx.db.stationBerthState.insert({
        ...{ key: "keystone/" + id, stationId: "keystone", berthId: id },
        ...{ closed: true, revision: 1n },
        updatedMicros: 0n,
      });
  });
  v.due(100);
  v.until(() => !!v.freighter(), 120);
  const { shipId } = v.freighter()!,
    { arrivesMicros } = v.delivery();
  v.until(() => v.freighter()?.stage === "leaving", 2_600);
  expect(v.db.stationDeliveryShip.id.find(ID)).toMatchObject({ berthId: "" });
  expect(v.delivery().arrivesMicros).toBeGreaterThan(arrivesMicros);
  expect(v.kinds().slice(-1)).toEqual(["supply"]);
  v.until(() => !v.freighter(), 1_600);
  expect(v.db.ship.id.find(shipId)).toBeNull();
}, 240_000);

test("attacked it flees and comes later as damaged as it was; lost, its goods lie in crates once", () => {
  const v = visit("freighter-lost"),
    { host } = v;
  v.turn(true);
  v.move({ x: host.x - 1_500, y: host.y + 900, vx: 0, vy: 0 });
  v.due(130);
  v.until(() => !!v.freighter(), 120);
  const first = v.freighter()!;
  const { arrivesMicros, goods } = v.delivery();
  v.move({ x: v.at().x + 250, y: v.at().y });
  v.hit();
  v.stepWorldTicks(110);
  v.move({ x: v.at().x + 250, y: v.at().y });
  v.hit("pd");
  v.until(() => v.freighter()!.stage === "fleeing", 85);
  // Half an hour later, and nobody takes the drawn ship for it meanwhile.
  expect(
    Number(v.delivery().arrivesMicros - arrivesMicros) / 1e6,
  ).toBeGreaterThan(FREIGHTER.lateS - 200);
  expect(freighterNews(v.db, ID, v.delivery().arrivesMicros)).toBe("late");
  expect(v.db.stationDeliveryShip.id.find(ID)).toBeNull();
  const broken = () =>
    [...v.db.shipComponentDamage.by_ship.filter(v.freighter()!.shipId)].map(
      ({ objectId, hp }) => [objectId, hp],
    );
  const wounds = broken();
  expect(wounds.length).toBeGreaterThan(0);
  v.move({ x: host.x - 9_000, y: host.y - 9_000 });
  v.until(() => !v.freighter(), 400);
  expect(v.db.ship.id.find(first.shipId)).toBeNull();
  expect(v.delivery().goods).toBe(goods);

  // The same trip, half an hour later.
  v.move({ x: host.x - 1_500, y: host.y + 900, vx: 0, vy: 0 });
  const wait = v.delivery().arrivesMicros - v.now() - 120n * SECOND;
  v.advanceMicros(wait);
  v.until(() => !!v.freighter(), 200);
  expect(broken()).toEqual(wounds);

  const { shipId } = v.freighter()!,
    xp = () => JSON.stringify([...v.db.characterProgress.iter()], big);
  const learned = xp();
  for (const part of ENGINES) v.hit(part);
  v.until(() => !v.freighter(), 200);
  expect(xp()).toBe(learned);
  expect([...v.db.stationAttacker.iter()]).toEqual([]);
  const lying: Record<string, number> = {};
  const crates = [...v.db.salvageContainer.iter()].filter(
    (s) => s.kind === "loot_crate" && s.sourceId === shipId,
  );
  for (const crate of crates)
    for (const i of v.db.inventoryItem.by_container.filter(crate.containerId))
      lying[i.definitionId] = (lying[i.definitionId] ?? 0) + i.quantity;
  // With the rounds of its one gun, which never fired.
  expect(lying).toEqual({ ...crated(goods), "ship-ammo-pd-20mm": 1200 });
  expect(crates.length).toBeLessThanOrEqual(8);
  // The shelf waits for the next visit, and that one brings a new ship with new goods.
  v.stepWorldTicks(320);
  expect(v.kinds().filter((k) => /freighter/.test(k))).toEqual([
    "freighter-late",
    "freighter-lost",
  ]);
  const next = v.delivery();
  expect(next.arrivesMicros).toBeGreaterThan(v.now() + 3_600n * SECOND);
  expect(freighterNews(v.db, ID, next.arrivesMicros)).toBe("lost");
  // Its hull has come to rest beside the crates.
  expect(shipMotionOf(v.db, shipId)).toMatchObject({ vx: 0, vy: 0 });
  // It goes when nobody is there any more.
  v.move({ x: host.x - 9_000, y: host.y - 9_000 });
  v.advanceMicros(BigInt(FREIGHTER.wreckS) * SECOND);
  v.stepWorldTicks(40);
  expect(v.db.ship.id.find(shipId)).toBeNull();
}, 240_000);
const big = (_: string, x: unknown) =>
  typeof x === "bigint" ? x.toString() : x;

test("the captain remembers only a visible attacker, loses one load and returns in a smaller ship", () => {
  const v = visit("captain-robbery"),
    id = "captain.redwing";
  const captain = () => v.db.merchantCaptain.id.find(id)!;
  const purse = () => v.db.factionPurse.id.find("federation");
  v.operator((ctx) => {
    const station = ctx.db.stationPlanHost.stationId.find("keystone")!;
    ctx.db.stationPlanHost.stationId.update({
      ...station,
      factionId: "federation",
    });
    ctx.db.merchantCaptain.id.update({
      ...ctx.db.merchantCaptain.id.find(id)!,
      stage: "flight",
      due: ctx.timestamp.microsSinceUnixEpoch + 110n * SECOND,
      item: "water-ice",
      quantity: 36,
      fee: 12n,
    });
    remember(ctx, id, v.characterId, "offer");
  });
  v.move({ x: v.host.x - 1500, y: v.host.y + 900, vx: 0, vy: 0 });
  v.until(() => !!v.freighter(), 140);
  const ship = v.freighter()!;
  expect(v.db.ship.id.find(ship.shipId)?.name).toBe("Redwing");
  v.move({ x: v.at().x + 12000, y: v.at().y });
  v.operator((ctx) => noteStationHit(ctx, ship.shipId, v.shipId));
  expect([...v.db.captainMemory.iter()]).toMatchObject([
    { event: "", volunteer: true },
  ]);
  v.move({ x: v.at().x + 250, y: v.at().y });
  expect(purse()).toBeNull();
  for (const part of ENGINES) v.hit(part);
  v.until(() => !v.freighter(), 200);
  expect([...v.db.captainMemory.iter()]).toMatchObject([
    { event: "attacker", volunteer: false },
  ]);
  expect(captain()).toMatchObject({ stage: "lost", quantity: 0, small: false });
  const loss = purse();
  expect(loss?.balance).toBe(CAPTAIN_RULES.normal - CAPTAIN_RULES.raid);
  const crates = [...v.db.salvageContainer.iter()].filter(
    (s) => s.kind === "loot_crate" && s.sourceId === ship.shipId,
  );
  const total = crates
    .flatMap((c) => [...v.db.inventoryItem.by_container.filter(c.containerId)])
    .filter((i) => i.definitionId === "water-ice")
    .reduce((sum, i) => sum + i.quantity, 0);
  expect(total).toBe(36);
  // Approach the loose cargo from outside the wreck and recover its ice.
  const ice = crates.find((c) =>
    [...v.db.inventoryItem.by_container.filter(c.containerId)].some(
      (i) => i.definitionId === "water-ice",
    ),
  )!;
  const wreck = shipMotionOf(v.db, ship.shipId)!;
  const a = Math.atan2(ice.y - wreck.y, ice.x - wreck.x);
  v.move({
    x: ice.x + 40 * Math.cos(a),
    y: ice.y + 40 * Math.sin(a),
    vx: 0,
    vy: 0,
  });
  const aboard = () =>
    [...v.db.shipCargoContainer.by_ship.filter(v.shipId)]
      .flatMap((c) => [...v.db.inventoryItem.by_container.filter(c.id)])
      .reduce(
        (sum, i) => sum + (i.definitionId === "water-ice" ? i.quantity : 0),
        0,
      );
  const before = aboard();
  v.run(v.pilot.auth, (ctx) =>
    worldModule.collectSalvage(ctx, { shipId: v.shipId, salvageId: ice.id }),
  );
  v.advanceMicros(8n * SECOND);
  v.stepShipPowerTicks(1);
  v.operator(stepShipSalvageBeams);
  expect(aboard() - before).toBe(36);
  v.advanceMicros(captain().due - v.now());
  v.operator((ctx) => stepCaptains(ctx, undefined));
  expect(captain()).toMatchObject({ stage: "bar", small: true, quantity: 0 });
  expect(purse()).toEqual(loss);
}, 240000);
test("a pilot who volunteers and covers a real approach gets paid once by the arriving captain", () => {
  const v = visit("captain-escort"),
    id = "captain.redwing";
  const captain = () => v.db.merchantCaptain.id.find(id)!;
  const money = () => moneyOf(v.db, v.characterId, CREDITS).balance;
  const funds = money(),
    credits = captain().credits;
  v.operator((ctx) => {
    ctx.db.merchantCaptain.id.update({
      ...ctx.db.merchantCaptain.id.find(id)!,
      stage: "flight",
      due: ctx.timestamp.microsSinceUnixEpoch + 110n * SECOND,
      item: "water-ice",
      quantity: 36,
      fee: 12n,
    });
  });
  v.move({ x: v.host.x - 1500, y: v.host.y + 900, vx: 0, vy: 0 });
  v.until(() => !!v.freighter(), 140);
  v.move({ x: v.at().x + 225, y: v.at().y, vx: 0, vy: 0 });
  v.stepWorldTicks(2);
  const call = () =>
    (worldModule.ownFlightCalls as unknown as typeof ownFlightCalls)(
      v.harness.viewContext(v.pilot.auth),
    ).find((row) => row.shipId === v.freighter()!.shipId);
  const offer = call()!;
  expect(offer).toMatchObject({ kind: "escort", credits: 12n });
  const { shipId, kind, since, credits: fee } = offer;
  v.run(v.pilot.auth, (ctx) =>
    worldModule.answerFlightCall(ctx, {
      shipId,
      kind,
      since,
      credits: fee,
      sequence: v.next(),
    }),
  );
  expect(call()?.kind).toBe("cover");
  for (let i = 0; i < 14 && !captain().covered; i++) {
    v.move({ x: v.at().x + 225, y: v.at().y, vx: 0, vy: 0 });
    v.stepWorldTicks(20);
  }
  expect(captain()).toMatchObject({ covered: true, escort: v.characterId });
  expect(money()).toBe(funds);
  v.until(() => !v.freighter(), 1800);
  v.advanceMicros(captain().due - v.now() + SECOND);
  v.operator((ctx) => stepCaptains(ctx, undefined));
  v.operator((ctx) => stepCaptains(ctx, undefined));
  expect(money()).toBe(funds + 12n);
  expect(captain().credits).toBe(credits - 12n);
  expect([...v.db.captainMemory.iter()]).toMatchObject([{ event: "escort" }]);
}, 240000);
