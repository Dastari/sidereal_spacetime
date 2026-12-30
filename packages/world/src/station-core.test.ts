import { HOME_PAD_PLAN, homePadId } from "@sidereal/content/home-pad";
import { stationPlanErrors } from "@sidereal/content/station-plan";
import { padPowered } from "./home-pad-power";
import { padBill, padOverlap, crossHomePad } from "./home-pad";
import { visibleStations } from "./station-plan-host";
import { stampHomePad } from "./index";
import { bridgeStampId } from "@sidereal/content/ship-starts";
import { insertPart } from "./ship-parts-kept";
import { saveFuel, tanksOf } from "./ship-running";
import { startNewShip, cancelShipBuildQueue, undockShip } from "./index";
import { ownShipBuildQueue } from "./ship-build-queue";
import { partMaterials } from "@sidereal/content/ship-materials";
import { shipLookOf } from "@sidereal/sim/ship-look";
import { computeDockedPoseB } from "@sidereal/sim/eva-docking";
import { tryStepOut } from "./eva";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { requestShipDock, placeStationCore } from "./index";
import { saveCharacter } from "./character-place";
import { shipInBerth, shipsAtCounter, designAfter } from "./ship-build";

import { shipOrder } from "@sidereal/sim/ship-order";
import { buildOrderMaterials } from "@sidereal/sim/ship-build-queue";
import { vesselPlan } from "@sidereal/sim/vessel-plan";
import type { VesselCommand } from "@sidereal/sim/vessel-edit";
import { expect, it, vi } from "vitest";
import * as rocks from "./asteroid-fields";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabById } from "@sidereal/content/prefabs";
import { machineNumbers } from "@sidereal/content/machine-numbers";
import { machineBudget } from "@sidereal/sim/machine-budget";
import { pilotedShip } from "./pilot-test-support";
import { FED_WAYFARER_PLAN_PIN } from "./prefab-ship-pins";

import { lockAhead } from "./own-station-docking";
import { ownStationOffers } from "./own-station-trade";
import {
  startShipBuildQueue,
  availableMaterials,
  gridRoomFor,
  putGoods,
  wakeShipBuildQueue,
} from "./ship-build-queue";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import { gridStorageOf } from "./grid-storage";
import { issueCargoCrate } from "./ship-stores-fit";
import { shipPrefabBinding } from "./ship-logic";

function deployCore() {
  const w = pilotedShip("core-test", FED_WAYFARER_PLAN_PIN),
    { db, shipId, pilot, characterId } = w;
  const { x, y, systemId } = w.motion();
  const deploy = (id: string, at = { x: x + 250, y }) =>
    w.run(pilot.auth, (ctx) =>
      placeStationCore(ctx, {
        shipId,
        systemId,
        ...at,
        name: "Station 01",
        operationId: id,
      }),
    );
  expect(() => deploy("missing")).toThrow(/cargo grid/);
  w.operator((ctx) => {
    if (!gridStorageOf(ctx.db, shipId).length) issueCargoCrate(ctx, shipId);
    const { ops, fits } = gridRoomFor(ctx, shipId, { "station-core": 1 });
    expect(fits["station-core"]).toBe(1);
    putGoods(
      ctx,
      ctx.db.character.id.find(characterId)!,
      shipId,
      ops,
      CRAFTED_ITEM_SOURCE,
    );
  });
  const preview = () => ownStationOffers(w.harness.viewContext(pilot.auth));
  expect(preview()).toMatchObject([{ stationId: shipId, systemId }]);
  w.helm(false);
  expect(preview()).toEqual([]);
  expect(() => deploy("away")).toThrow(/helm/);
  w.helm(true);
  expect(() => deploy("overlap", { x, y })).toThrow(/place/);
  deploy("place");
  deploy("place");
  expect(() => deploy("another")).toThrow(/cargo grid/);
  expect(
    [...db.inventoryItem.iter()].some((i) => i.definitionId === "station-core"),
  ).toBe(false);
  const home = [...db.ownStation.characterId.filter(characterId)][0]!.shipId;
  expect(shipPrefabBinding(db, home)!.doc).toMatchObject({
    station: true,
    sizeClass: "S",
    markings: { name: "STATION 01" },
  });
  expect(db.shipJumpDrive.shipId.find(home)).toMatchObject({
    installed: false,
    tankCapacityL: 140,
    fuelL: 140,
  });
  expect(gridStorageOf(db, home)).toHaveLength(1);
  expect(db.shipBuildQueue.shipId.find(home)?.status).toBe("active");
  const autopilot = () =>
    w.run(pilot.auth, (ctx) => {
      lockAhead(
        ctx,
        ctx.db.character.id.find(characterId)!,
        shipMotionOf<ShipMotionRow>(ctx.db, shipId)!,
        home,
      );
    });
  expect(autopilot).toThrow("Wait for the station core to unfold");
  expect(() =>
    w.run(pilot.auth, (ctx) =>
      requestShipDock(ctx, {
        shipId,
        targetShipId: home,
        entryId: shipPrefabBinding(ctx.db, shipId)!.eva.entries.find(
          (e) => e.airlock,
        )!.id,
        targetEntryId: "dock-outer",
        operationId: "too-early",
      }),
    ),
  ).toThrow("Wait for the station core to unfold");
  expect([...db.shipDockingLink.iter()]).toHaveLength(0);
  w.operator((ctx) => {
    const wake = ctx.db.shipBuildWake.shipId.find(home)!;
    const queue = ctx.db.shipBuildQueue.shipId.find(home)!;
    ctx.db.shipBuildQueue.shipId.update({ ...queue, stepFinishesMicros: 0n });
    wakeShipBuildQueue(ctx, { wake });
  });
  expect(db.shipBuildQueue.shipId.find(home)).toBeFalsy();
  expect(autopilot).not.toThrow();
  return { ...w, home };
}

it("places a second station core like the first, keeping clear of the first", () => {
  const w = deployCore(),
    { db, shipId, pilot, characterId, home } = w;
  const { x, y, systemId } = w.motion();
  // Load a second packed core on the cargo grid while already owning Station 01.
  w.operator((ctx) => {
    const { ops, fits } = gridRoomFor(ctx, shipId, { "station-core": 1 });
    expect(fits["station-core"]).toBe(1);
    putGoods(
      ctx,
      ctx.db.character.id.find(characterId)!,
      shipId,
      ops,
      CRAFTED_ITEM_SOURCE,
    );
  });
  const offers = ownStationOffers(w.harness.viewContext(pilot.auth));
  const placeOffer = offers.find((o) => !o.ownId);
  expect(placeOffer).toMatchObject({ stationId: shipId, systemId });
  const blocks = JSON.parse(placeOffer!.blocksJson) as { name: string }[];
  expect(blocks.some((b) => b.name === "Station 01")).toBe(true);
  // Too close to Station 01 is refused.
  expect(() =>
    w.run(pilot.auth, (ctx) =>
      placeStationCore(ctx, {
        shipId,
        systemId,
        x: x + 300,
        y,
        name: "Station 02",
        operationId: "too-close",
      }),
    ),
  ).toThrow(/Station 01/);
  // Clear of Station 01 succeeds.
  w.run(pilot.auth, (ctx) =>
    placeStationCore(ctx, {
      shipId,
      systemId,
      x: x - 1_500,
      y,
      name: "Station 02",
      operationId: "place-second",
    }),
  );
  const owned = [...db.ownStation.characterId.filter(characterId)];
  expect(owned).toHaveLength(2);
  const second = owned.find((r) => r.shipId !== home)!.shipId;
  expect(shipPrefabBinding(db, second)!.doc).toMatchObject({
    station: true,
    markings: { name: "STATION 02" },
  });
}, 120_000);
function paintStation(w: ReturnType<typeof deployCore>, start: () => void) {
  const { db, characterId, home } = w;
  const queue = () => db.shipBuildQueue.shipId.find(home);
  w.operator((ctx) => {
    const blueprintId = "station-pattern-federation";
    ctx.db.characterBlueprint.insert({
      id: characterId + "|" + blueprintId,
      characterId,
      blueprintId,
      learnedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    const { ops } = gridRoomFor(ctx, home, { "hull-paint": 100 });
    putGoods(ctx, ctx.db.character.id.find(characterId)!, home, ops);
  });
  start();
  for (let i = 0; queue() && i < 3; i++) {
    expect(queue()?.status, queue()?.statusReason).toBe("active");
    w.advanceMicros(1000000000n);
    w.operator((ctx) =>
      wakeShipBuildQueue(ctx, {
        wake: ctx.db.shipBuildWake.shipId.find(home)!,
      }),
    );
  }
  expect(shipPrefabBinding(db, home)!.doc.theme).toBe("federation");
}
it("uses one core once, then builds a room by hand only aboard the deployed station", () => {
  const w = deployCore(),
    { db, shipId, home, characterId } = w;
  let { pilot } = w;
  const commands: VesselCommand[] = [
    ...(
      [
        [14, -1],
        [14, 0],
        [15, -1],
        [15, 0],
      ] as [number, number][]
    ).map((cell) => ({ do: "hull-add" as const, cell })),
    {
      do: "room-stamp",
      id: "passage",
      stamp: "room.corridor.2x2",
      at: [14, -1],
      turn: "fore",
    },
  ];
  w.operator((ctx) => {
    const tank = ctx.db.shipJumpDrive.shipId.find(home)!;
    ctx.db.shipJumpDrive.shipId.update({ ...tank, fuelL: 1.25 });
  });
  const instance = () => db.constructionInstance.id.find(home)!;
  const start = () => {
    const revision = instance().revision;
    w.run(pilot.auth, (ctx) =>
      startShipBuildQueue(ctx, {
        shipId: home,
        expectedInstanceRevision: revision,
        commandsJson: JSON.stringify(commands),
        operationId: "extend-" + revision,
      }),
    );
  };
  expect(start).toThrow(/aboard/);
  const { station, initial } = boardCore(w);
  w.run(pilot.auth, (ctx) => {
    const { db } = ctx;
    const info = JSON.parse(shipsAtCounter(ctx));
    expect(info.ships[0].problem).toBe("");
    expect(info.ships[0].droneCount).toBe(0);
    const berthed = shipInBerth(
      ctx,
      db.character.id.find(characterId)!,
      "",
      home,
      { requireStation: false },
    );
    expect(vesselPlan(berthed.design).rect).toEqual([0, -6, 18, 6]);
    const next = designAfter(berthed, commands);
    const bill = buildOrderMaterials(
      shipOrder(berthed.design, next, berthed.catalog),
      berthed.catalog,
      () => 0,
    ).required;
    const { ops, fits } = gridRoomFor(ctx, shipId, bill);
    expect(fits).toMatchObject(bill);
    putGoods(
      ctx,
      db.character.id.find(characterId)!,
      shipId,
      ops,
      CRAFTED_ITEM_SOURCE,
    );
    expect(
      Object.fromEntries(availableMaterials(ctx, characterId, home, "")),
    ).toMatchObject(bill);
  });
  start();
  const queue = () => db.shipBuildQueue.shipId.find(home);
  expect(queue()?.droneCount).toBe(0);
  const due = queue()!.stepFinishesMicros;
  w.disconnectPlayer(pilot);
  expect(queue()).toMatchObject({
    status: "paused_occupied",
    stepFinishesMicros: due,
  });
  w.advanceMicros(5000000n);
  pilot = w.reconnectDevPlayer(pilot);
  w.enterPlayer(pilot, "Pilot");
  w.operator((ctx) =>
    wakeShipBuildQueue(ctx, { wake: ctx.db.shipBuildWake.shipId.find(home)! }),
  );
  expect(queue()!.stepFinishesMicros).toBeGreaterThanOrEqual(due + 5000000n);
  for (let i = 0; queue() && i < 12; i++) {
    expect(queue()?.status, queue()?.statusReason).toBe("active");
    w.advanceMicros(1000000000n);
    w.operator((ctx) =>
      wakeShipBuildQueue(ctx, {
        wake: ctx.db.shipBuildWake.shipId.find(home)!,
      }),
    );
  }
  expect(queue()).toBeFalsy();
  expect(db.shipJumpDrive.shipId.find(home)?.fuelL).toBe(1.25);
  expect(shipPrefabBinding(db, home)!.doc.rooms.length).toBe(4);
  expect(shipMotionOf<ShipMotionRow>(db, home)).toMatchObject({
    x: initial.x,
    y: initial.y,
  });
  expect([...db.shipDockingLink.iter()][0]?.state).toBe("docked");
  const look = shipLookOf(shipPrefabBinding(db, home)!.doc);
  commands.splice(0, commands.length, {
    do: "look",
    look: { ...look, theme: "federation" },
  });
  expect(start).toThrow(/research desk/);
  paintStation(w, start);
  // A damaged station fitting uses the same recovery rule as one aboard a ship.
  const solar = "solar-array.md";
  const full = partMaterials(solar, station.catalog.get(solar)!.massKg);
  w.operator((ctx) => {
    ctx.db.shipComponentDamage.insert({
      vitalMicros: 0n,
      id: home + "|mount:solar-a",
      shipId: home,
      objectId: "mount:solar-a",
      componentId: solar,
      catalog: station.catalog.revision,
      hp: 50,
      maxHp: 100,
      state: "damaged",
      performance: 0.5,
      updatedMicros: 1n,
      revision: 1n,
    });
  });
  commands.splice(0, commands.length, { do: "remove", id: "solar-a" });
  start();
  w.advanceMicros(1000000000n);
  w.operator((ctx) =>
    wakeShipBuildQueue(ctx, {
      wake: ctx.db.shipBuildWake.shipId.find(home)!,
    }),
  );
  expect(queue()).toBeFalsy();
  w.run(pilot.auth, (ctx) => {
    const stock = availableMaterials(ctx, characterId, home, "");
    expect(stock.get("part." + solar) ?? 0).toBe(0);
    for (const [id, units] of Object.entries(full))
      expect(stock.get(id), id).toBe(Math.floor(units / 2));
  });
  const room = shipPrefabBinding(db, home)!.doc.rooms.find(
    (r) => r.stamp === "room.corridor.2x2",
  )!;
  w.operator((ctx) =>
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(characterId)!,
      localX: 0,
      localY: 8,
    }),
  );
  commands.splice(0, commands.length, { do: "room-remove", id: room.id });
  expect(start).toThrow(/clear path/);
}, 120000);

it("cools what it holds, so its owner can set up a first machine", () => {
  const { revision } = defaultPrefabComponentCatalog(),
    core = prefabById("ind.s.station-core")!;
  const budget = machineBudget(core, revision);
  expect(budget.pumpShort).toBeUndefined();
  expect(budget.heatKw).toBeGreaterThan(machineNumbers("smelter").heatKw);
  expect(budget.powerKw).toBeGreaterThan(machineNumbers("smelter").powerKw);
  // Without its pump the radiator does nothing, and the reason names the pump.
  const dry = {
    ...core,
    mounts: core.mounts.filter(({ id }) => id !== "pump"),
  };
  expect(machineBudget(dry, revision).pumpShort).toBe(true);
});

function boardCore(w: ReturnType<typeof deployCore>) {
  const { db, shipId, home, characterId, pilot } = w;
  const station = shipPrefabBinding(db, home)!,
    ship = shipPrefabBinding(db, shipId)!;
  const lock = station.eva.entries.find((e) => e.id === "dock-outer")!,
    collar = ship.eva.entries.find((e) => e.airlock)!;
  const initial = shipMotionOf<ShipMotionRow>(db, home)!;
  w.move(computeDockedPoseB(initial, lock, collar));
  w.run(pilot.auth, (ctx) =>
    requestShipDock(ctx, {
      shipId,
      entryId: collar.id,
      operationId: "dock",
      targetShipId: home,
      targetEntryId: lock.id,
    }),
  );
  expect([...db.shipDockingLink.iter()][0]?.state).toBe("docked");
  w.helm(false);
  w.stepWorldTicks(20);
  w.operator((ctx) => {
    const { hatch, normal } = collar;
    const actor = {
      ...ctx.db.character.id.find(characterId)!,
      localX: hatch[0] - normal[0] * 0.1,
      localY: hatch[1] - normal[1] * 0.1,
    };
    saveCharacter(ctx, actor);
    tryStepOut(ctx, actor, { dx: normal[0], dy: normal[1] });
  });
  expect(db.character.id.find(characterId)?.shipId).toBe(home);
  return { station, ship, initial };
}

it("builds a separate hull on station drones, pauses, refunds unspent goods and launches once", () => {
  const w = deployCore(),
    { home, shipId, db, characterId, pilot } = w;
  boardCore(w);
  const HULL = "fed.s.wren-plan";
  const room = (
    id: string,
    stamp: string,
    x: number,
    y: number,
  ): VesselCommand => ({ do: "room-stamp", id, stamp, at: [x, y] });
  const SHELL = [
    room("bridge", bridgeStampId(HULL), 10, -4),
    room("hall", "room.corridor.3x2", 7, -1),
    room("lock", "room.airlock.3x3", 7, -4),
  ];
  const part = (
    id: string,
    what: string,
    x: number,
    y: number,
    turn?: "port" | "starboard" | "aft",
  ): VesselCommand => ({ do: "place", id, what, at: [x, y], turn });
  const commands = [
    ...SHELL,
    room("plant", "room.cargo.m", 4, -2),
    room("more", "room.corridor.2x2", 8, 1),
    part("power", "reactor.sm", 4, -2),
    part("fuel", "fuel-tank.sm", 5, 0),
    part("air", "life-support.sm", 8, 2),
    part("left", "thrust-block.sm", 0, -2, "aft"),
    part("right", "thrust-block.sm", 0, 2, "aft"),
    part("jet1", "rcs.sm", 10.5, -4, "starboard"),
    part("jet2", "rcs.sm", 10.5, 4, "port"),
    part("heat1", "radiator.md", 1, 1),
    part("heat2", "radiator.md", 1, -3),
    part("pump", "coolant-pump.sm", 6, -2),
  ];

  const begin = (operationId: string, startId = HULL) =>
    w.run(pilot.auth, (ctx) =>
      startNewShip(ctx, {
        operationId,
        startId,
        commandsJson: JSON.stringify(commands),
      }),
    );
  expect(() => begin("no-drone")).toThrow(/drone bay/);
  const deviceId = "test-build-bay";
  w.operator((ctx) => {
    insertPart(ctx.db, "shipPowerDevice", {
      id: deviceId,
      shipId: home,
      mountId: "mount:test-bay",
      definition: "ship-components-v1@1/drone-bay.md@1",
      energyJ: 0,
      running: true,
      issuedMicros: 0n,
    });
    ctx.db.shipRepairBay.insert({
      deviceId,
      shipId: home,
      mountId: "mount:test-bay",
      enabled: true,
      stateJson: JSON.stringify({
        stock: {},
        bench: { facility: "fabricator_sm" },
        bay: {
          origin: [0, 0, 0],
          rangeM: 25,
          slots: 2,
          activeKw: 20,
          drones: [{ slot: 0 }, { slot: 1 }],
        },
      }),
      revision: 1n,
    });
  });
  const guest = w.connectDevPlayer("visitor-yard");
  const { characterId: visitor } = w.enterPlayer(guest, "Visitor");
  w.operator((ctx) => {
    const here = ctx.db.constructionLocation.characterId.find(characterId)!;
    const visit = ctx.db.constructionLocation.characterId.find(visitor)!;
    ctx.db.constructionLocation.characterId.update({
      ...visit,
      instanceId: home,
      deckId: here.deckId,
    });
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(visitor)!,
      shipId: home,
      localX: 2,
      localY: 0,
    });
  });
  expect(() =>
    w.run(guest.auth, (ctx) =>
      startNewShip(ctx, {
        operationId: "not-mine",
        startId: HULL,
        commandsJson: JSON.stringify(commands),
      }),
    ),
  ).toThrow();
  expect(() => w.run(guest.auth, (ctx) => shipsAtCounter(ctx))).toThrow();
  expect(() => begin("not-learned", "fed.m.wayfarer-plan")).toThrow();
  const queue = () =>
    [...db.shipBuildQueue.by_character.filter(characterId)].find(
      (q) => q.newShipJson,
    );
  const wake = () => {
    const id = queue()!.shipId;
    w.advanceMicros(1_000_000_000n);
    w.operator((ctx) =>
      wakeShipBuildQueue(ctx, { wake: ctx.db.shipBuildWake.shipId.find(id)! }),
    );
  };
  const counter = () =>
    JSON.parse(w.harness.withReducerTx(pilot.auth, shipsAtCounter)).newShip;
  expect(counter().home.droneCount).toBe(2);
  const blocked = vi.spyOn(rocks, "rockInCircle").mockReturnValue(true);
  try {
    expect(() => begin("obstructed")).toThrow(/more clear space/);
    expect(queue()).toBeUndefined();
  } finally {
    blocked.mockRestore();
  }
  begin("order-one");
  const order = queue()!;
  expect(order.status).toBe("paused_missing_material");
  const bill: Record<string, number> = {};
  for (const step of JSON.parse(order.stepsJson))
    for (const [id, n] of Object.entries(
      step.materialBill as Record<string, number>,
    ))
      bill[id] = (bill[id] ?? 0) + n;
  const stock = (vessel: string, goods: Record<string, number>) =>
    w.operator((ctx) => {
      let { ops, fits } = gridRoomFor(ctx, vessel, goods);
      for (
        let i = 0;
        i < 4 && Object.entries(goods).some(([id, n]) => fits[id] !== n);
        i++
      ) {
        issueCargoCrate(ctx, vessel);
        ({ ops, fits } = gridRoomFor(ctx, vessel, goods));
      }
      expect(fits).toMatchObject(goods);
      putGoods(
        ctx,
        ctx.db.character.id.find(characterId)!,
        vessel,
        ops,
        CRAFTED_ITEM_SOURCE,
      );
    });
  const topUp = (goods: Record<string, number>) => {
    const here = w.harness.withReducerTx(
      w.operatorAuth,
      (ctx) => gridRoomFor(ctx, home, goods).fits,
    );
    stock(home, here);
    stock(
      shipId,
      Object.fromEntries(
        Object.entries(goods).map(([id, n]) => [id, n - (here[id] ?? 0)]),
      ),
    );
  };
  topUp(bill);
  const quoted = counter().materialSources;
  for (const [id, n] of Object.entries(bill)) expect(quoted[id].crates).toBe(n);
  wake();
  expect(queue()?.status).toBe("active");
  expect(ownShipBuildQueue(w.harness.viewContext(guest.auth))).toHaveLength(0);
  expect(() =>
    w.run(guest.auth, (ctx) =>
      cancelShipBuildQueue(ctx, {
        shipId: order.shipId,
        operationId: "not-yours",
      }),
    ),
  ).toThrow(/not your/);
  const enable = (enabled: boolean) =>
    w.operator((ctx) => {
      const level = ctx.db.shipPowerState.shipId.find(home)!;
      ctx.db.shipPowerState.shipId.update({ ...level, brownout: !enabled });
    });
  enable(false);
  wake();
  expect(queue()).toMatchObject({ currentStep: 0, status: "paused_no_power" });
  enable(true);
  wake();
  wake();
  expect(queue()?.currentStep).toBe(1);
  expect(counter().building.shipId).toBe(order.shipId);
  const used = JSON.parse(queue()!.spentJson);
  w.run(pilot.auth, (ctx) =>
    cancelShipBuildQueue(ctx, {
      shipId: order.shipId,
      operationId: "cancel-first",
    }),
  );
  expect(queue()).toBeUndefined();
  const returned = counter().materialSources;
  for (const [id, n] of Object.entries(bill))
    expect(returned[id]?.crates ?? 0).toBe(n - (used[id] ?? 0));
  topUp(used);
  const before = db.ship.count();
  begin("new-build");
  begin("new-build");
  const id = queue()!.shipId;
  expect(JSON.parse(queue()!.newShipJson).berth.stationEntryId).toBeUndefined();
  // The only collar is occupied while the supply ship furnishes the order.
  // Release it before launch. The shipyard must look again before mooring.
  const release = (vessel: string) => {
    const link = [...db.shipDockingLink.by_ship_b.filter(vessel)][0]!;
    w.operator((ctx) => {
      const actor = ctx.db.character.id.find(characterId)!;
      saveCharacter(ctx, { ...actor, localX: 0, localY: 0 });
    });
    w.run(pilot.auth, (ctx) =>
      undockShip(ctx, {
        linkId: link.id,
        expectedRevision: link.revision,
        operationId: "release-" + vessel,
      }),
    );
  };
  release(shipId);
  w.move({ x: w.motion().x + 250 });
  for (let i = 0; i < 100 && queue(); i++) {
    expect(queue()?.status, queue()?.statusReason).toBe("active");
    wake();
  }
  expect(queue()).toBeUndefined();
  begin("new-build");
  expect(db.ship.count()).toBe(before + 1n);
  expect(db.gameShipAccess.shipId.find(id)?.characterId).toBe(characterId);
  const link = [...db.shipDockingLink.by_ship_b.filter(id)][0]!;
  expect(link.shipAId).toBe(home);
  w.stepWorldTicks(20);
  const lock = shipPrefabBinding(db, home)!.eva.entries.find(
    (e) => e.id === link.entryAId,
  )!;
  w.operator((ctx) => {
    const { hatch, normal } = lock;
    const actor = {
      ...ctx.db.character.id.find(characterId)!,
      localX: hatch[0] - normal[0] * 0.1,
      localY: hatch[1] - normal[1] * 0.1,
    };
    saveCharacter(ctx, actor);
    tryStepOut(ctx, actor, { dx: normal[0], dy: normal[1] });
  });
  expect(db.character.id.find(characterId)?.shipId).toBe(id);
  release(id);
  expect(db.shipDockingLink.id.find(link.id)).toBeFalsy();
  const redock = () =>
    w.run(pilot.auth, (ctx) =>
      requestShipDock(ctx, {
        shipId: id,
        entryId: link.entryBId,
        targetShipId: home,
        targetEntryId: lock.id,
        operationId: "return-home",
      }),
    );
  // The yard can deliver an empty hull and its collar can be released by
  // hand. A new approach requires a working computer.
  expect(redock).toThrow("Docking requires a working ship computer");
  w.operator((ctx) =>
    saveFuel(
      ctx.db,
      id,
      tanksOf(ctx.db, id).map((t) => ({ ...t, remainingL: t.capacityL })),
    ),
  );
  // This build installed the devices without routing their services. Filling
  // the tank alone cannot give either the reactor or the core a supply.
  w.stepShipPowerTicks(2);
  expect(tanksOf(db, id).some((tank) => tank.remainingL > 0)).toBe(true);
  expect(db.shipPowerState.shipId.find(id)).toMatchObject({
    generationW: 0,
    corePowered: false,
  });
  expect(redock).toThrow("Docking requires a working ship computer");
  expect([...db.shipDockingLink.by_ship_b.filter(id)]).toHaveLength(0);
}, 120000);

it("stamps one XL landing pad, powers it from the core and links the lobby to the workshop", () => {
  const w = deployCore(),
    { home, shipId, pilot, characterId, db } = w;
  const { station } = boardCore(w);
  expect(stationPlanErrors(HOME_PAD_PLAN)).toEqual([]);
  const quote = () =>
    JSON.parse(w.harness.withReducerTx(pilot.auth, shipsAtCounter)).ships[0]
      .pad;
  expect(quote().problem).toMatch(/XL/);
  w.operator((ctx) => {
    const row = ctx.db.characterHullPlan.characterId.find(characterId);
    if (row)
      ctx.db.characterHullPlan.characterId.update({
        ...row,
        highestPlan: "XL",
      });
    else
      ctx.db.characterHullPlan.insert({
        characterId,
        highestPlan: "XL",
        planXpSinceUnlock: 0n,
        trialDeliveredKg: 0n,
        researchDelivered: 0n,
        revision: 1n,
        updatedMicros: 0n,
        waysJson: "{}",
        madeKg: 0n,
      });
    const owner = ctx.db.character.id.find(characterId)!.owner;
    if (!ctx.db.stationTester.owner.find(owner))
      ctx.db.stationTester.insert({ owner, visitor: false, addedMicros: 0n });
  });
  const expectedRevision = db.constructionInstance.id.find(home)!.revision;
  const buy = (q: string) =>
    w.run(pilot.auth, (ctx) =>
      stampHomePad(ctx, {
        shipId: home,
        expectedRevision,
        quote: q,
        operationId: "one-pad",
      }),
    );

  expect(quote().problem).toMatch(/cargo/);
  expect(() => buy("")).toThrow(/cargo/);
  const bill = padBill();
  w.operator((ctx) => {
    const { ops, fits } = gridRoomFor(ctx, shipId, bill);
    expect(fits).toMatchObject(bill);
    putGoods(
      ctx,
      ctx.db.character.id.find(characterId)!,
      shipId,
      ops,
      CRAFTED_ITEM_SOURCE,
    );
  });
  const q = quote();
  expect(q.problem).toBe("");
  const setGrid = (brownout: boolean) =>
    w.operator((ctx) => {
      const grid = ctx.db.shipPowerState.shipId.find(home)!;
      ctx.db.shipPowerState.shipId.update({ ...grid, brownout });
    });
  setGrid(true);
  expect(() => buy(JSON.stringify(q))).toThrow(/kW spare/);
  setGrid(false);
  const block = vi.spyOn(rocks, "rockInCircle").mockReturnValue(true);
  try {
    expect(() => buy(JSON.stringify(q))).toThrow(/rock/);
  } finally {
    block.mockRestore();
  }
  expect(() => buy("{}")).toThrow(/bill/);
  const pad = homePadId(home);
  buy(JSON.stringify(q));
  buy(JSON.stringify(q));
  expect(quote()).toBeUndefined();
  expect(db.stationPlanHost.stationId.find(pad)?.planId).toBe(HOME_PAD_PLAN.id);
  w.stepWorldTicks(8);
  expect(padPowered(db, home)).toBe(true);
  w.run(pilot.auth, (ctx) => {
    const have = availableMaterials(ctx, characterId, home, "");
    for (const id of Object.keys(bill)) expect(have.get(id) ?? 0).toBe(0);
    const berthed = shipInBerth(
      ctx,
      ctx.db.character.id.find(characterId)!,
      "",
      home,
      { requireStation: false },
    );
    const grown = designAfter(berthed, [{ do: "hull-add", cell: [14, 0] }]);
    expect(padOverlap(grown)).toBe(true);
  });
  const guest = w.connectDevPlayer("uninvited-pad");
  w.enterPlayer(guest, "Other");
  expect(
    visibleStations(w.harness.viewContext(guest.auth)).some(
      (s) => s.stationId === pad,
    ),
  ).toBe(false);
  const wing = () =>
    visibleStations(w.harness.viewContext(pilot.auth)).find(
      (s) => s.stationId === pad,
    );
  expect(wing()).toMatchObject({ factionId: "", paint: station.doc.theme });
  paintStation(w, () =>
    w.run(pilot.auth, (ctx) =>
      startShipBuildQueue(ctx, {
        shipId: home,
        expectedInstanceRevision: expectedRevision,
        commandsJson: JSON.stringify([
          {
            do: "look",
            look: { ...shipLookOf(station.doc), theme: "federation" },
          },
        ]),
        operationId: "paint-hangar",
      }),
    ),
  );
  expect(wing()).toMatchObject({ factionId: "", paint: "federation" });
  const step = (localX: number, localY: number, dx: number, dy: number) =>
    w.run(pilot.auth, (ctx) => {
      const actor = {
        ...ctx.db.character.id.find(characterId)!,
        localX,
        localY,
      };
      saveCharacter(ctx, actor);
      expect(crossHomePad(ctx, actor, { dx, dy })).toBe(true);
    });
  step(2, 6.6, 0, 1);
  expect(db.stationVisit.characterId.find(characterId)?.stationId).toBe(pad);
  step(49.6, 2, 1, 0);
  expect(
    db.constructionLocation.characterId.find(characterId)?.instanceId,
  ).toBe(home);
  expect(db.character.id.find(characterId)?.shipId).toBe(home);
  expect(padOverlap(station.doc)).toBe(false);
}, 120000);
