/**
 * #2653. Opt-in earning trials on a fresh private module for each ship and activity.
 * SIDEREAL_INCOME_DIR=.runtime/earnings npx vitest run --maxWorkers=1 --testTimeout=600000 packages/world/src/earning-hour.test.ts
 * Set SIDEREAL_INCOME_ROUTES=1 to measure the legs again. See Systems/Economy/Balance
 * for assumptions and results. Each file reports one trial. No production DB is contacted.
 */
import {
  clearCompiledFieldCache,
  resolveProceduralFieldRock,
} from "./asteroid-fields";
import { saveCharacter } from "./character-place";
import { isShipDestroyed, damageComponent } from "./combat-damage";
import { armCrewShip } from "./crew-ship-rounds";
import { addToCrate } from "./factory-lines";
import type { ownFlightCalls } from "./flight-calls";
import * as world from "./index";
import { stepMiningContactCollect, stepShipMiningBeams } from "./mining";
import { setSecret } from "./mining-test-field";
import { pilotedShip } from "./pilot-test-support";
import { PIRATE_BASES, fightingParts } from "./pirate-ships";
import { installPrefabShip } from "./prefab-ship-authority";
import { FED_WREN_PLAN_PIN, SHIP_PLAN_PINS } from "./prefab-ship-pins";
import { factsOf } from "./rules/facts";
import { startQuest, finishQuest } from "./rules/quests";
import { removeItem, roundsIn } from "./ship-ammo-stores";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { readShipArmament } from "./ship-mount-activation";
import { saveShipMotion } from "./ship-place";
import { tanksOf } from "./ship-running";
import { stepSalvageDoors, deliverFreight } from "./salvage-intake";
import { stepShipLogic } from "./ship-logic";
import { stepShipSalvageBeams } from "./ship-salvage-beam";
import { shelfRow, shopPurse, setUpShelves } from "./station-economy";
import { stepStationHauls, visibleStationHauls } from "./station-hauls";
import { placeOnStation, returnToShip } from "./station-plan-host";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { gateFareNow, WATCH_FARES } from "@sidereal/content/jump-gates";
import { sharedCatalog } from "@sidereal/content/manufacturing";
import { MASTERS } from "@sidereal/content/npcs";
import {
  shipAmmoTypeOf,
  shipAmmoPrice,
} from "@sidereal/content/ship-ammunition";
import { fuelPrice } from "@sidereal/content/ship-fuel";
import {
  partMaterials,
  materialCredits,
} from "@sidereal/content/ship-materials";
import { SHOP_TERMS, DELIVERY_ROUTES } from "@sidereal/content/shop-economy";
import { ACUBENS } from "@sidereal/content/star-systems";
import {
  KEYSTONE_FURNISH,
  TUMBE_FURNISH,
} from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN, TUMBE_PLAN } from "@sidereal/content/station-plan";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import {
  STATION_SHOPS,
  FREIGHT_SHOP_ID,
  stationShop,
  shopOffers,
  materialBuyers,
} from "@sidereal/content/station-shops";
import {
  newAsteroidField,
  newSystemMap,
  type AsteroidField,
} from "@sidereal/content/system-map";
import { fieldRocksInCell } from "@sidereal/sim/asteroid-fields";
import { goodPrice } from "@sidereal/sim/economy-edit";
import { jumpTravelSeconds } from "@sidereal/sim/jump-travel";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { levelStart } from "@sidereal/sim/progression";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import { shipBerths } from "@sidereal/sim/station-docking";
import {
  askMany,
  payMany,
  mostTaken,
  shelfNow,
} from "@sidereal/sim/station-economy";
import { bulkOffers, bulkWorth } from "@sidereal/sim/station-shops";
import { wingToStation } from "@sidereal/sim/station-structure";
import { mkdirSync, writeFileSync } from "node:fs";
import { it as test, expect } from "vitest";
const output = process.env.SIDEREAL_INCOME_DIR;
const it = test.runIf(!!output);

/** Module caches use ship IDs. Keep pilot, level and funds fixed, but seed a distinct
 * hull in each database, including when the optional flight calibration runs first. */
function prepare(
  mid: boolean,
  scenario:
    | "bounty"
    | "routes"
    | "rescue"
    | "mining"
    | "salvage"
    | "hauling"
    | "trading",
) {
  const pin = mid
    ? SHIP_PLAN_PINS.find((p) => p.prefabId === "ind.m.mule-plan")!
    : FED_WREN_PLAN_PIN;
  const seeds = {
    bounty: 760,
    routes: 762,
    rescue: 764,
    mining: 766,
    salvage: 768,
    hauling: 770,
    trading: 772,
  };
  const v = pilotedShip("earnings", pin, seeds[scenario] + Number(mid));
  const { characterId, db } = v;
  v.operator((ctx) => {
    const d = ctx.db,
      experience = BigInt(levelStart(6));
    const old = d.characterProgress.characterId.find(characterId);
    if (old) d.characterProgress.characterId.update({ ...old, experience });
    else
      d.characterProgress.insert({
        characterId,
        experience,
        treeRevision: 0n,
        lastOperationId: "",
        day: 0,
        dayBonus: 0,
        hourStartMicros: 0n,
        hourPaid: 0,
        gainSequence: 0n,
        gainDeed: "",
        gainSkill: "",
        gainAmount: 0,
        gainMicros: 0n,
      });
    d.characterWallet.characterId.update({
      ...d.characterWallet.characterId.find(characterId)!,
      credits: 15000n,
    });
  });
  const wallet = () =>
    Number(db.characterWallet.characterId.find(characterId)!.credits);
  return { ...v, wallet, mid };
}
type Pilot = ReturnType<typeof prepare>;
const remaining = (v: Pilot) =>
  roundsIn(v.harness.viewContext(v.pilot.auth), v.shipId).reduce(
    (s, r) => s + r.quantity,
    0,
  );
/** Start 210 m astern. Only the real weapons and pirate AI can decide the fight. */
function fight(v: Pilot) {
  const { characterId, shipId, db, operator, run, pilot } = v;
  const bait = crate(v),
    h = hour(v, v.mid);
  const base = PIRATE_BASES[0]!,
    quest = "toll-at-the-rocks";
  operator((ctx) => {
    world.operatorOpenStarSystem(ctx, {
      operationId: "income-open",
      key: "acubens",
      open: true,
    });
    ctx.db.worldAdmission.characterId.update({
      ...ctx.db.worldAdmission.characterId.find(characterId)!,
      systemId: ACUBENS.id,
    });
    expect(addToCrate(ctx, bait, "iron-ore", 20)).toBe(20);
    world.operatorSetPirateBase(ctx, {
      operationId: "income-raid",
      baseId: base.id,
      on: true,
      ships: 1,
    });
  });
  ports(v, ACUBENS.id);
  run(pilot.auth, (ctx) =>
    startQuest(
      ctx,
      characterId,
      "tumbe",
      quest,
      factsOf(ctx, characterId, "tumbe", "tumbe.fuel-hand"),
    ),
  );
  h.site();
  v.move({
    systemId: ACUBENS.id,
    x: base.x,
    y: base.y,
    heading: 0,
    vx: 0,
    vy: 0,
    omega: 0,
  });
  const started = nowAt(v);
  const pirate = () => [...db.pirateShip.iter()][0];
  for (let i = 0; i < 160 && !pirate(); i += 4) v.stepWorldTicks(4);
  const enemy = pirate()!.shipId;
  const at = () => shipMotionOf<ShipMotionRow>(db, enemy)!;
  operator((ctx) => {
    const p = { x: base.x, y: base.y + 210 },
      cell = spatialCell(p);
    saveShipMotion(ctx.db, {
      ...shipMotionOf<ShipMotionRow>(ctx.db, enemy)!,
      ...p,
      heading: 0,
      vx: 0,
      vy: 0,
      omega: 0,
      cellX: BigInt(cell.cellX),
      cellY: BigInt(cell.cellY),
    });
  });
  const gun = readShipArmament(v.harness, shipId)!;
  const guns = gun.arcs.filter((a) => gun.installed(a.mount)?.weapon);
  const price = ammoBill(v),
    fuel = litres(v);
  const ammo = remaining(v),
    errors = new Set<string>();

  let ticks = 0;
  const parts = () => {
    let list: ReturnType<typeof fightingParts> = [];
    operator((ctx) => {
      list = fightingParts(ctx, shipMotionOf<ShipMotionRow>(ctx.db, enemy)!);
    });
    return list;
  };
  const active = () => db.characterQuest.id.find(quest + "|" + characterId)!;
  for (; ticks < 1600 && active().waits === "deed"; ticks += 6) {
    v.stepWorldTicks(6);
    if (!pirate() || pirate()?.stage === "beaten" || !at()) break;
    const target =
      parts()
        .filter((p) => p.kind === "main" && p.works)
        .sort((a, b) => b.weight - a.weight)[0] ?? at();
    const pose = v.motion(),
      dx = target.x - pose.x,
      dy = target.y - pose.y;
    const angle = Math.atan2(-dx, dy) - pose.heading,
      delta = Math.atan2(Math.sin(angle), Math.cos(angle)),
      dist = Math.hypot(dx, dy);

    if (ticks >= 42) {
      v.intent(
        dist > 260 ? 1 : 0,
        Math.max(-1, Math.min(1, (delta * 2.5 - pose.omega) * 0.7)),
      );
      for (const a of guns) {
        try {
          run(pilot.auth, (ctx) =>
            world.fireShipMountAt(ctx, {
              shipId,
              mountId: a.mount,
              operationId: "shot-" + a.mount + "-" + ticks,
              localHeading: delta,
            }),
          );
        } catch (e) {
          if (!String(e).includes("Mount cooling down")) throw e;
          errors.add(String(e));
        }
      }
    }
  }
  const damage = [...db.shipVoxelDamage.by_ship.filter(shipId)].length;
  const wounded = [...db.shipComponentDamage.iter()].filter(
    (x) => x.shipId === shipId,
  );
  expect(isShipDestroyed({ db }, shipId)).toBe(false);
  h.elapse(Number(nowAt(v) - started) / 1e6, fuel - litres(v), 0, 0, true);
  h.log.ammo = price - ammoBill(v);
  expect(h.log.ammo).toBeGreaterThan(0);
  const spent = ammo - remaining(v);
  expect(spent).toBeGreaterThan(0);
  h.site();
  atShop(v, "tumbe", "outpost-trader");
  const won = active().waits === "report";
  if (won)
    run(pilot.auth, (ctx) =>
      finishQuest(
        ctx,
        characterId,
        "tumbe",
        quest,
        factsOf(ctx, characterId, "tumbe", "tumbe.fuel-hand"),
      ),
    );
  expect(won).toBe(true);
  const start = v.wallet();
  h.log.gross = start - 15000;
  if (damage || wounded.length)
    run(pilot.auth, (ctx) =>
      world.buyShipRepair(ctx, {
        shipId,
        stationId: "tumbe",
        mostCredits: start,
        operationId: "repair",
      }),
    );
  h.log.repair = start - v.wallet();
  save("duel-" + v.mid, {
    won,
    rounds: spent,
    ticks,
    damage,
    wounded: wounded.length,
    errors: [...errors],
  });
  h.finish("bounty");
}

const stations = {
  keystone: { plan: KEYSTONE_PLAN, furnish: KEYSTONE_FURNISH },
  tumbe: { plan: TUMBE_PLAN, furnish: TUMBE_FURNISH },
};
type Port = keyof typeof stations;
/** Model a shortage with the real desks, purses and shop rules. The two station fixtures
 * share a test map. Charge inter-system travel separately, skipping the empty space between desks. */
function ports(v: Pilot, systemId = v.motion().systemId) {
  const { characterId, db } = v;
  v.operator((ctx) => {
    for (const stationId of ["keystone", "tumbe"] as const) {
      const { plan } = stations[stationId];
      ctx.db.stationPlanHost.insert({
        stationId,
        planId: plan.id,
        name: plan.name,
        planRevision: plan.revision,
        systemId,
        factionId: "",
        x: stationId === "keystone" ? 9000 : 19000,
        y: 5000,
        heading: 0,
        stage: "public",
        revision: 1n,
        updatedMicros: 0n,
      });
      setUpShelves(ctx, stationId, stationId);
    }
    for (const row of [...ctx.db.stationShopStock.iter()]) {
      const [port] = JSON.parse(row.id);
      if (row.id.includes("iron-ingot") || row.id.includes("water-ice")) {
        const plenty = (port === "keystone") === row.id.includes("iron-ingot");
        ctx.db.stationShopStock.id.update({
          ...row,
          quantity: plenty ? (port === "keystone" ? 2000 : 1000) : 30,
        });
      }
    }
  });
  if (!db.inventoryState.characterId.find(characterId))
    v.run(v.pilot.auth, (ctx) => world.claimStarterKit(ctx, {}));
}
/** Fixture boundary. The reducers still check who owns the ship, location and cargo. */
function atShop(v: Pilot, stationId: Port, shopId: string) {
  const { shipId, characterId } = v;
  const s = stations[stationId],
    { plan } = s;
  const layout = shopLayout(s, stationShop(shopId, plan.id)!)!;
  const wing = plan.wings.find((w) => w.id === layout.wing)!;
  const [x, y] = wingToStation(wing, layout.desks[0]!.at);
  const berth =
    shipBerths(plan).find((b) => b.kind === "collar") ?? shipBerths(plan)[0]!;
  if (v.db.station.shipId.find(shipId)?.occupantId === characterId)
    v.helm(false);
  v.operator((ctx) => {
    const d = ctx.db;
    d.stationBerthClaim.shipId.delete(shipId);
    d.stationBerthClaim.insert({
      shipId,
      stationId,
      berthId: berth.id,
      berthKey: stationId + "/" + berth.id,
      wantedBerthId: "",
      entryId: shipPrefabBinding(d, shipId)!.eva!.entries[0]!.id,
      kind: berth.kind,
      phase: "docked",
      characterId,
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
      doorOpened: true,
      queuedMicros: 0n,
      phaseMicros: 0n,
      expiresMicros: 0n,
      revision: 1n,
    });
    const visit = d.stationVisit.characterId.find(characterId);
    if (visit && visit.stationId !== stationId)
      expect(returnToShip(ctx, characterId)).toBe(true);
    expect(
      placeOnStation(ctx, characterId, stationId, { deck: layout.deck, x, y }),
    ).toBe(true);
  });
}
function buy(v: Pilot, shopId: string, id: string) {
  atShop(v, "keystone", shopId);
  const price = shopOffers(stationShop(shopId)!).find(
    (o) => o.definitionId === id,
  )!.price;
  v.run(v.pilot.auth, (ctx) =>
    world.buyShopFreight(ctx, {
      shopId,
      definitionId: id,
      quality: "common",
      quantity: 1,
      expectedUnitPrice: BigInt(price * 2),
      expectedRevision: ctx.db.inventoryState.characterId.find(v.characterId)!
        .revision,
      operationId: "income-" + v.next(),
      expectedShipId: v.shipId,
    }),
  );
}
function fitMiner(v: Pilot, salvage = false) {
  const { shipId, db } = v;
  const tool = salvage ? "tractor-projector.sm" : "mining-laser.sm";
  buy(v, "guns-and-shields", "part." + tool);
  buy(v, "power", "part.radiator.sm");
  atShop(v, "keystone", "ship-hall");
  v.run(v.pilot.auth, (ctx) =>
    world.startShipBuildQueue(ctx, {
      shipId,
      commandsJson: JSON.stringify([
        { do: "place", id: "cooler", what: "radiator.sm", at: [11, 1] },
        { do: "place", id: "laser", what: tool, at: [12, -2] },
      ]),
      expectedInstanceRevision:
        ctx.db.constructionInstance.id.find(shipId)!.revision,
      operationId: "miner-refit",
    }),
  );
  for (let i = 0; i < 20 && db.shipBuildQueue.shipId.find(shipId); i++) {
    const row = db.shipBuildQueue.shipId.find(shipId)!,
      wake = db.shipBuildWake.shipId.find(shipId)!;
    expect(row.statusReason).toBe("");
    v.operator((ctx) =>
      v.advanceMicros(
        row.stepFinishesMicros + 1n - ctx.timestamp.microsSinceUnixEpoch,
      ),
    );
    v.operator((ctx) => world.wakeShipBuildQueue(ctx, { wake }));
  }
  expect(db.shipBuildQueue.shipId.find(shipId)).toBeFalsy();
}
function goods(
  v: Pilot,
  port: Port,
  definitionId: string,
  quantity: number,
  buying: boolean,
) {
  const shopId = counter(port, definitionId)!;
  atShop(v, port, shopId);
  const before = v.wallet();
  const args = {
    shopId,
    definitionId,
    quantity,
    operationId: "order-" + v.next(),
    expectedCredits: buying ? BigInt(before) : 1n,
  };
  v.run(v.pilot.auth, (ctx) =>
    buying
      ? world.buyBulkDelivery(ctx, { ...args, expectedShipId: v.shipId })
      : world.sellBulkGoods(ctx, args),
  );
  return v.wallet() - before;
}

const litres = (v: Pilot) =>
  tanksOf(v.db, v.shipId).reduce((s, t) => s + t.remainingL, 0);
for (const mid of [false, true]) {
  test.runIf(!!output && !!process.env.SIDEREAL_INCOME_ROUTES)(
    "routes " + mid,
    () => {
      const v = prepare(mid, "routes");
      for (const metres of [5000, 1090, 2000]) {
        const p = v.motion(),
          before = litres(v);
        v.run(v.pilot.auth, (ctx) =>
          world.startShipAutopilot(ctx, {
            sequence: v.next(),
            goalX: p.x - Math.sin(p.heading) * metres,
            goalY: p.y + Math.cos(p.heading) * metres,
          }),
        );
        let n = 0;
        for (
          ;
          n < 3600 && v.db.shipAutopilot.shipId.find(v.shipId)?.active;
          n += 10
        )
          v.stepWorldTicks(10);
        save("route-" + mid + "-" + metres, {
          n,
          litres: before - litres(v),
          reason: v.db.shipAutopilot.shipId.find(v.shipId)?.reason,
        });
        expect(v.db.shipAutopilot.shipId.find(v.shipId)?.reason).toBe(
          "Arrived",
        );
      }
    },
  );
}

const ammoBill = (v: Pilot) =>
  roundsIn(v.harness.viewContext(v.pilot.auth), v.shipId).reduce(
    (s, r) => s + r.quantity * shipAmmoPrice(shipAmmoTypeOf(r.definitionId)),
    0,
  );
function save(id: string, data: unknown) {
  if (!output) throw Error("Set SIDEREAL_INCOME_DIR before running");
  mkdirSync(output, { recursive: true });
  writeFileSync(
    output + "/" + id + ".json",
    JSON.stringify(data, (_, v) => (typeof v === "bigint" ? String(v) : v), 2) +
      "\n",
  );
}
const crate = (v: Pilot) =>
  [...v.db.shipCargoContainer.by_ship.filter(v.shipId)][0]!.id;
function depart(v: Pilot) {
  const { characterId, shipId } = v;
  v.operator((ctx) => {
    expect(returnToShip(ctx, characterId)).toBe(true);
    ctx.db.stationBerthClaim.shipId.delete(shipId);
  });
  v.move({ x: 3200, y: 3100 });
  v.stepWorldTicks(2);
  v.run(v.pilot.auth, (ctx) => {
    world.claimInputControl(ctx, {});
    const seat = ctx.db.station.shipId.find(shipId)!;
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(characterId)!,
      localX: seat.localX,
      localY: seat.localY,
    });
  });
  v.helm(true);
}

function rescue(v: Pilot) {
  const { db, pilot } = v;
  const { x, y, systemId } = v.motion(),
    id = MASTERS[0]!.id;
  const calls = () =>
    (world.ownFlightCalls as unknown as typeof ownFlightCalls)(
      v.harness.viewContext(pilot.auth),
    );
  let hull = "",
    engine = "";
  v.operator((ctx) => {
    const { shipId: freight } = installPrefabShip(
      ctx,
      undefined,
      {
        prefabId: DELIVERY_ROUTES.supply.ship,
        name: "Freighter",
        pose: { kind: "at", x: x + 80, y, systemId, heading: 0 },
      },
      { boardActor: false, unowned: true },
    );
    hull = freight;
    armCrewShip(ctx, hull, false);
    const now = ctx.timestamp.microsSinceUnixEpoch,
      due = now + 300_000_000n;
    ctx.db.merchantCaptain.insert({
      id,
      home: "",
      stationId: "",
      from: "",
      stage: "flight",
      since: now,
      due,
      credits: 250n,
      small: false,
      item: "iron-ore",
      quantity: 1,
      damage: "",
      escort: "",
      fee: 12n,
      alongside: 0n,
      covered: false,
      called: false,
    });
    ctx.db.freighter.insert({
      shipId: hull,
      deliveryId: id,
      stationId: "",
      arrivesMicros: due,
      stage: "hauling",
      stageMicros: now,
      threatShipId: "",
      stuckMicros: 0n,
      aloneMicros: 0n,
    });
  });
  v.stepWorldTicks(8);
  const reply = (call: ReturnType<typeof calls>[number]) =>
    v.run(pilot.auth, (ctx) =>
      world.answerFlightCall(ctx, {
        shipId: call.shipId,
        kind: call.kind,
        since: call.since,
        credits: call.credits,
        sequence: v.next(),
      }),
    );
  v.operator((ctx) => {
    const motion = shipMotionOf<ShipMotionRow>(ctx.db, hull)!;
    const mains = fightingParts(ctx, motion).filter((p) => p.kind === "main");
    engine = mains[1]!.id;
    damageComponent(ctx, hull, engine, 500, false, {
      causationId: "damaged",
    });
    expect(ctx.db.shipComponentDamage.id.find(hull + "|" + engine)?.state).toBe(
      "damaged",
    );
  });
  v.stepWorldTicks(6);
  const call = calls()[0]!;
  expect(call.kind).toBe("repair");

  const before = v.wallet();
  reply(call);
  expect(v.wallet() - before).toBe(Number(call.credits));
  expect(db.shipComponentDamage.id.find(hull + "|" + engine)).toBeFalsy();
  return v.wallet() - before;
}
/** The station gives the pilot a kit in their pack. Move that unit to the cargo grid for the beam. */
function assist(mid: boolean) {
  const v = prepare(mid, "rescue");
  ports(v);
  const h = hour(v, mid);
  buy(v, "eva", "patch-kit");
  h.log.parts = 15000 - v.wallet();
  depart(v);
  const bin = crate(v);
  v.operator((ctx) => {
    const item = [...ctx.db.inventoryItem.iter()].find(
      (i) => i.definitionId === "patch-kit" && i.containerId !== bin,
    )!;
    removeItem(ctx, item.id);
    expect(addToCrate(ctx, bin, "patch-kit", 1)).toBe(1);
  });
  h.site();
  v.stepShipPowerTicks(1);
  const started = nowAt(v);
  h.log.gross = rescue(v);
  h.elapse(0, 0, 0, Number(nowAt(v) - started) / 1e6, true);
  h.site();
  h.finish("rescue");
}

/** A known patch. This measures recovery and sale, not the probability of finding a wreck. */
function fieldAt(v: Pilot, salvage: boolean) {
  const { db } = v;
  const { x, y, systemId } = v.motion();
  const field: AsteroidField = {
    ...newAsteroidField("disc", x, y),
    ...{ procedural: true, shape: "disc", outerRadius: 1600, depth: 2 },
    ...{ density: 40, edgeFalloff: 0.1, minRadius: 3, maxRadius: 5 },
    seed: 77,
    resources: [],
    materials: (["water-ice"] as const).map((materialId) => ({
      materialId,
      chancePct: 100,
      richness: { small: 83, medium: 83, large: 83 },
    })),
    finds: salvage
      ? [
          {
            kind: "wreck",
            chancePct: 100,
            rarity: "uncommon",
            minLevel: 5,
            maxLevel: 8,
          },
        ]
      : [],
  };
  clearCompiledFieldCache();
  const doc = { ...newSystemMap(systemId), radius: 50_000, fields: [field] },
    old = db.systemMapDefinition.id.find(systemId),
    map = {
      id: systemId,
      revision: (old?.revision ?? 0n) + 1n,
      documentJson: JSON.stringify(doc),
      updatedMicros: 1n,
      updatedBy: "test",
    };
  if (old) db.systemMapDefinition.id.update(map);
  else db.systemMapDefinition.insert(map);

  setSecret(db);
  const { cellX, cellY } = spatialCell({ x, y });
  return fieldRocksInCell(field, doc.bodies, cellX, cellY, { systemId }).map(
    (r) => resolveProceduralFieldRock(db, systemId, r.id)!.rock,
  );
}
function gather(v: Pilot, salvage: boolean) {
  const { db, shipId } = v;
  const rocks = fieldAt(v, salvage).slice(0, salvage ? 3 : 7);
  let contacts = 0;

  for (const rock of rocks) {
    v.move({ x: rock.x - rock.radius - 40, y: rock.y });
    if (salvage) {
      v.run(v.pilot.auth, (ctx) =>
        world.revealRockFind(ctx, { shipId, rockId: rock.id }),
      );
      const pile = [...db.salvageContainer.iter()].find(
        (p) => p.sourceId === rock.id,
      )!;
      v.run(v.pilot.auth, (ctx) =>
        world.collectSalvage(ctx, { shipId, salvageId: pile.id }),
      );
      for (let j = 0; j < 60; j++) {
        v.advanceMicros(1_000_000n);
        v.stepShipPowerTicks(1);
        v.operator((ctx) => {
          stepSalvageDoors(ctx);
          stepShipLogic(ctx);
          stepShipSalvageBeams(ctx);
          deliverFreight(ctx, 24);
        });
        if (
          !db.shipSalvageBeam.salvageId.find(pile.id) &&
          !db.salvageIntake.salvageId.find("floor:" + pile.id)
        )
          break;
      }
      expect(db.shipSalvageBeam.salvageId.find(pile.id)).toBeFalsy();
    } else {
      v.run(v.pilot.auth, (ctx) =>
        world.startMiningRock(ctx, { shipId, rockId: rock.id }),
      );
      for (let j = 0; j < 90; j++) {
        v.advanceMicros(2_000_000n);
        v.stepShipPowerTicks(1);
        v.operator(stepShipMiningBeams);
        if (![...db.shipMiningBeam.iter()].length) break;
      }
      for (const pile of [...db.salvageContainer.iter()].filter(
        (p) => p.kind === "ore_chunk",
      )) {
        v.move({ x: pile.x, y: pile.y });
        v.operator(stepMiningContactCollect);
        contacts++;
      }
    }
  }
  expect(
    [...db.inventoryItem.by_container.filter(crate(v))].length,
  ).toBeGreaterThan(0);
  return rocks.length * 45 + contacts * 12;
}
function work(mid: boolean, salvage: boolean) {
  const v = prepare(mid, salvage ? "salvage" : "mining");
  ports(v);
  if (!mid) fitMiner(v, salvage);
  else atShop(v, "keystone", "ship-hall");
  depart(v);
  const h = hour(v, mid);
  h.log.capital = 15000 - v.wallet();
  h.site();
  v.stepShipPowerTicks(1);
  const before = nowAt(v),
    tank = litres(v);
  const seconds = gather(v, salvage);
  h.elapse(0, tank - litres(v), 0, Number(nowAt(v) - before) / 1e6, true);
  // Allow 45 s per approach and 12 s per pickup at an estimated 2 km per ten minutes.
  h.elapse(seconds, (seconds / 600) * profiles[mid ? 1 : 0].site[1]);
  h.site();
  h.log.gross = cash(v, salvage);
  h.finish(salvage ? "salvage" : "mining");
}
function nowAt(v: Pilot) {
  let now = 0n;
  v.operator((ctx) => {
    now = ctx.timestamp.microsSinceUnixEpoch;
  });
  return now;
}
for (const mid of [false, true]) {
  it((mid ? "Mule" : "Wren") + " bounty", () => fight(prepare(mid, "bounty")));
  it((mid ? "Mule" : "Wren") + " rescue", () => assist(mid));
  for (const salvage of [false, true])
    it((mid ? "Mule" : "Wren") + (salvage ? " salvage" : " mining"), () =>
      work(mid, salvage),
    );
}

it("prices", () => {
  const bill = sharedCatalog().get("item:station-core")!.recipe!.inputs;
  const deals = STATION_SHOPS.filter((s) => s.planId === "keystone").flatMap(
    (s) =>
      shopOffers(s)
        .filter(
          (o) =>
            /drone|bay|cannon|rifle|laser|tractor/.test(o.definitionId) ||
            o.definitionId in bill,
        )
        .map((o) => [s.id, o.definitionId, o.price]),
  );
  save("prices", {
    bayMaterials: materialCredits(
      partMaterials(
        "drone-bay.md",
        prefabComponentDefinition("drone-bay.md")!.massKg,
      ),
    ),
    bill: Object.entries(bill).map(([id, n]) => [id, n, goodPrice(id)]),
    deals,
  });
});

function cash(v: Pilot, salvage: boolean) {
  const items: Record<string, number> = {};
  for (const i of [...v.db.inventoryItem.by_container.filter(crate(v))])
    items[i.definitionId] = (items[i.definitionId] ?? 0) + i.quantity;
  const sold: Record<string, number> = {};
  for (const [id, count] of Object.entries(items)) {
    const q = quote(v, "keystone", id),
      size = q?.room(count);
    if (q && size && q.sell(size) > 0)
      sold[id] = goods(v, "keystone", id, size, false);
  }
  save("sell-" + v.mid + "-" + salvage, { items, sold });
  return Object.values(sold).reduce((a, b) => a + b, 0);
}

// 5 km to the Bosona gate, 1.09 km on the other side, 2 km to a work site.
// Use the measurements from the opt-in autopilot run for each repeated leg.
const profiles = [
  { gate: [84.5, 18.785], outpost: [39, 13.266], site: [51, 18.033] },
  { gate: [133.5, 54.288], outpost: [64.5, 25.205], site: [86, 34.239] },
] as const;
function hour(v: Pilot, mid: boolean) {
  const route = profiles[mid ? 1 : 0];
  const gateSeconds = jumpTravelSeconds(
    Math.hypot(603880 - 648427468, 557185 + 446638924),
  );
  const leg = route.gate[0] + route.outpost[0] + gateSeconds;
  const log = {
    capital: 0,
    flying: 0,
    walking: 0,
    waiting: 0,
    litres: 0,
    fares: 0,
    parts: 0,
    ammo: 0,
    repair: 0,
    loss: 0,
    gross: 0,
    loads: [] as number[],
  };
  const remaining = () => 3600 - log.flying - log.walking - log.waiting;
  const start = v.wallet();
  const elapse = (
    flying: number,
    litres: number,
    walking = 0,
    waiting = 0,
    ran = false,
  ) => {
    log.flying += flying;
    log.litres += litres;
    log.walking += walking;
    log.waiting += waiting;
    if (!ran)
      v.advanceMicros(BigInt(Math.round((flying + walking + waiting) * 1e6)));
  };
  return {
    log,
    remaining,
    elapse,
    canCross: () => remaining() >= leg + 90,
    cross: () => {
      log.fares += gateFareNow(WATCH_FARES, mid ? "M" : "S");
      elapse(leg, route.gate[1] + route.outpost[1], 60, 30);
    },
    site: () => elapse(route.site[0], route.site[1], 45, 15),
    finish: (id: string) => {
      expect(remaining()).toBeGreaterThanOrEqual(-0.001);
      const idle = remaining();
      elapse(0, 0, 0, idle);
      const fuel = fuelPrice(log.litres);
      expect(v.wallet() - start).toBe(
        log.gross - log.parts - log.repair - log.loss,
      );
      const net = v.wallet() - start - log.ammo - fuel - log.fares;
      save((mid ? "mule-" : "wren-") + id, { ...log, idle, fuel, net });
    },
  };
}
const counter = (port: Port, id: string) =>
  port === "tumbe"
    ? "outpost-trader"
    : id === "iron-ingot"
      ? "general"
      : materialBuyers(port, id)[0]?.id;
function quote(v: Pilot, port: Port, id: string) {
  const shopId = counter(port, id);
  if (!shopId) return;
  const shop = stationShop(shopId, port)!;
  const offer = bulkOffers(shop).find((o) => o.definitionId === id);
  if (!offer) return;
  const worth = bulkWorth(inventoryDefinition(id), shop);
  if (!worth) return;
  const ctx = v.harness.viewContext(v.pilot.auth);
  let now = 0n;
  v.operator((c) => {
    now = c.timestamp.microsSinceUnixEpoch;
  });
  const { quantity } = shelfNow(
    shelfRow(ctx, port, shop.id, offer),
    { shop, offer },
    now,
    SHOP_TERMS,
  );
  const shelf = { quantity, full: offer.full, swing: offer.swing };
  const purse = shopPurse(ctx, port, now);
  return {
    quantity,
    buy: (n: number) => askMany({ shop, offer }, quantity, n, SHOP_TERMS),
    sell: (n: number) => Number(payMany(worth, shelf, n, SHOP_TERMS)),
    room: (n: number) => mostTaken(worth, shelf, n, purse, SHOP_TERMS),
  };
}
/** Let shortages run out. Take no more than two fitting contracts, or trade into a positive quoted spread. */
function commerce(mid: boolean, sealed: boolean) {
  const v = prepare(mid, sealed ? "hauling" : "trading");
  ports(v);
  const h = hour(v, mid);
  let port: Port = "keystone";
  for (let i = 0; h.canCross(); i++) {
    const to: Port = port === "keystone" ? "tumbe" : "keystone";
    const before = v.wallet();
    if (sealed) {
      atShop(v, port, FREIGHT_SHOP_ID);
      v.operator((ctx) =>
        stepStationHauls(ctx, ctx.timestamp.microsSinceUnixEpoch - 61_000_000n),
      );
      const ids: string[] = [];
      for (let j = 0; j < 2; j++) {
        const board = visibleStationHauls(v.harness.viewContext(v.pilot.auth));
        const offer = board
          .filter((o) => o.state === "open" && !o.refusal)
          .sort((a, b) => Number(b.credits - a.credits))[0];
        if (!offer) break;
        v.run(v.pilot.auth, (ctx) =>
          world.takeStationHaul(ctx, {
            haulId: offer.id,
            operationId: "pickup-" + v.next(),
          }),
        );
        ids.push(
          [...v.db.stationHaul.by_state.filter("taken")].find(
            (o) => !ids.includes(o.id),
          )!.id,
        );
      }
      if (!ids.length && i % 2 === 0) break;
      h.cross();
      atShop(v, to, FREIGHT_SHOP_ID);
      for (const haulId of ids)
        v.run(v.pilot.auth, (ctx) =>
          world.deliverStationHaul(ctx, {
            haulId,
            operationId: "deliver-" + v.next(),
          }),
        );
      h.log.gross += v.wallet() - before;
    } else {
      const iron = port === "keystone",
        id = iron ? "iron-ingot" : "water-ice";
      const from = quote(v, port, id)!,
        dest = quote(v, to, id)!;
      const max = dest.room(Math.min(iron ? 200 : 400, from.quantity));
      let size = 0,
        margin = 0;
      for (let n = 10; n <= max; n += 10) {
        const diff = dest.sell(n) - from.buy(n);
        if (diff > margin) {
          margin = diff;
          size = n;
        }
      }
      if (!size && i % 2 === 0) break;
      if (size) h.log.parts -= goods(v, port, id, size, true);
      h.cross();
      if (size) h.log.gross += goods(v, to, id, size, false);
    }
    h.log.loads.push(v.wallet() - before);
    port = to;
  }
  expect(h.log.gross).toBeGreaterThan(0);
  h.finish(sealed ? "hauling" : "trading");
}

for (const mid of [false, true])
  for (const sealed of [false, true])
    it((mid ? "Mule" : "Wren") + (sealed ? " hauling" : " trading"), () =>
      commerce(mid, sealed),
    );
