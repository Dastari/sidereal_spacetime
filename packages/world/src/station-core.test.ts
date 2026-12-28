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
import { expect, it } from "vitest";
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
  expect(() => deploy("another")).toThrow(/already/);
  expect(
    [...db.inventoryItem.iter()].some((i) => i.definitionId === "station-core"),
  ).toBe(false);
  const home = db.ownStation.characterId.find(characterId)!.shipId;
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
