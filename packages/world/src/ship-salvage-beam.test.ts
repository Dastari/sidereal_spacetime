import { inventoryDefinition } from "@sidereal/content/inventory";
import { expect, test } from "vitest";
import {
  economySettings,
  withEconomyFactors,
} from "@sidereal/content/economy-factors";
import { catalogAfterBuild } from "@sidereal/sim/prefab-catalog";
import { shipToWorld } from "@sidereal/sim/eva";
import { salvageProjectors } from "@sidereal/sim/salvage-projector";
import * as world from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { SHIP_PLAN_PINS } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import {
  installPrefabShip,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import { readShipArmament } from "./ship-mount-activation";
import { saveCharacter } from "./character-place";
import { addGridCrate } from "./grid-storage-test-fixture";
import { layScrap } from "./salvage";
import { stepShipSalvageBeams } from "./ship-salvage-beam";

function fixture(plan: "albatross" | "bastion", component?: string) {
  const w = createWorldTestContext();
  const { harness } = w,
    { db } = harness;
  w.configureStarterPrefab(
    SHIP_PLAN_PINS.find((p) => p.prefabId === `fed.l.${plan}-plan`)!,
  );
  const alice = w.connectDevPlayer("tractor-capacity");
  const { shipId: starter, characterId } = w.enterPlayer(alice, "Alice");
  let shipId = starter;
  if (component) {
    // Install the whole upgraded design so its flight, fittings and power
    // network use the same catalogue. The larger head takes a radiator pad.
    const { doc, catalog } = shipPrefabBinding(db, starter)!;
    const pad = component.endsWith(".lg") ? "rad-3" : "tractor";
    const design = {
      ...doc,
      mounts: doc.mounts
        .filter((m) => m.id !== "tractor" || pad === "tractor")
        .map((m) => (m.id === pad ? { ...m, id: "tractor", component } : m)),
    };
    const template = trustedPrefabTemplateFor(
      design,
      catalogAfterBuild(catalog.revision, design),
    );
    harness.withReducerTx(w.operatorAuth, (ctx) => {
      shipId = installPrefabShip(
        ctx,
        ctx.db.character.id.find(characterId)!,
        { prefabId: doc.id, pose: { kind: "berth" } },
        { template },
      ).shipId;
    });
  }
  w.stepWorldTicks(2);
  const seat = db.station.shipId.find(shipId)!;
  harness.withReducerTx(alice.auth, (ctx) => {
    world.claimInputControl(ctx, {});
    saveCharacter(ctx, {
      ...ctx.db.character.id.find(characterId)!,
      localX: seat.localX,
      localY: seat.localY,
    });
  });
  const flight = [
    ...world.ownAuthoredFlights(harness.viewContext(alice.auth)),
  ].find((row) => row.shipId === shipId)!;
  harness.withReducerTx(alice.auth, (ctx) => {
    world.enterAuthoredPilot(ctx, {
      stationId: flight.stationId,
      expectedStationRevision: flight.stationRevision,
      operationId: "seat-tractor",
    });
  });
  for (const { id } of [...db.shipCargoContainer.by_ship.filter(shipId)]) {
    db.shipCargoContainer.id.delete(id);
    db.inventoryContainerScope.containerId.delete(id);
    db.inventoryContainer.id.delete(id);
  }
  const crate = addGridCrate(db, shipId, "tractor-crate");
  const rig = readShipArmament({ db }, shipId)!;
  const heads = salvageProjectors(rig.doc, rig.catalog, rig.installed);
  const pose = db.shipWorldMotion.shipId.find(shipId)!;
  const [x, y] = shipToWorld(pose, heads[0]!.at);
  let serial = 0;
  function spawn(angle: number, distance = 90, quantity = 1) {
    const sourceId = "scrap-" + ++serial;
    harness.withReducerTx(w.operatorAuth, (ctx) => {
      layScrap(
        ctx,
        {
          sourceId,
          sourceName: "Scrap",
          systemId: pose.systemId,
          x: x + distance * Math.cos((angle * Math.PI) / 180),
          y: y + distance * Math.sin((angle * Math.PI) / 180),
          theme: "",
          debris: "hull:400",
        },
        { "iron-ingot": quantity },
        24,
      );
    });
    return [...db.salvageContainer.iter()].find((p) => p.sourceId === sourceId)!
      .id;
  }
  const pull = (salvageId: string) =>
    harness.withReducerTx(alice.auth, (ctx) =>
      world.collectSalvage(ctx, { shipId, salvageId }),
    );
  const beams = () => [...db.shipSalvageBeam.by_ship.filter(shipId)];
  const step = () =>
    harness.withReducerTx(w.operatorAuth, stepShipSalvageBeams);
  const count = (containerId: string) =>
    [...db.inventoryItem.by_container.filter(containerId)].reduce(
      (n, i) => n + i.quantity,
      0,
    );
  return { w, db, shipId, crate, heads, spawn, pull, beams, step, count };
}

const direct = (run: () => void) =>
  withEconomyFactors(
    {
      "setting:salvage-route:enabled": {
        price: economySettings.get("setting:salvage-route:enabled")!.factor(0),
      },
    },
    run,
  );

test(
  "two SM fittings claim different selected loads and backfill only the free head",
  { timeout: 60000 },
  () =>
    direct(() => {
      const { w, db, crate, heads, spawn, pull, beams, step, count } =
        fixture("albatross");
      const a = spawn(0, 55),
        b = spawn(0, 95),
        c = spawn(0, 75),
        other = spawn(0, 85);
      pull(a);
      pull(a);
      pull(b);
      expect(new Set(beams().map((b) => b.mountId))).toEqual(
        new Set(heads.map((h) => h.mountId)),
      );
      expect(() => pull(c)).toThrow("The beam still has something");
      const current = db.shipSalvageBeam.salvageId.find(b)!;
      w.stepShipPowerTicks(
        1,
        db.shipSalvageBeam.salvageId.find(a)!.endMicros -
          w.harness.clock.now().microsSinceUnixEpoch,
      );
      step();
      expect(count(crate)).toBe(1);
      pull(c);
      expect(db.shipSalvageBeam.salvageId.find(b)).toEqual(current);
      expect(beams()).toHaveLength(2);
      w.stepShipPowerTicks(1, 15_000_000n);
      step();
      expect(count(crate)).toBe(3);
      expect(beams()).toHaveLength(0);
      expect(db.salvageContainer.id.find(other)).toBeTruthy();
    }),
);

test(
  "a standard MD takes two scattered loads and releases both on core loss",
  { timeout: 60000 },
  () =>
    direct(() => {
      const { w, db, shipId, crate, spawn, pull, beams, step, count } =
        fixture("bastion");
      const a = spawn(0),
        b = spawn(180),
        c = spawn(45);
      pull(a);
      pull(b);
      expect(() => pull(c)).toThrow("The beam still has something");
      expect(beams().map((b) => b.mountId)).toEqual(["tractor", "tractor"]);
      const power = db.shipPowerState.shipId.find(shipId)!;
      db.shipPowerState.shipId.update({ ...power, corePowered: false });
      step();
      expect(beams()).toHaveLength(0);
      expect(count(crate)).toBe(0);
      for (const id of [a, b, c])
        expect(count(db.salvageContainer.id.find(id)!.containerId)).toBe(1);
      db.shipPowerState.shipId.update(power);
      w.advanceMicros(150_000n);
      expect(() => pull(c)).toThrow();
      expect(beams()).toHaveLength(0);
    }),
);

test.each([
  ["md", 4, 60],
  ["lg", 6, 90],
] as const)(
  "a fitted technology 3 %s holds a single sector and accounts for every simultaneous arrival",
  { timeout: 60000 },
  (size, limit, width) =>
    direct(() => {
      const { w, db, crate, spawn, pull, beams, step, count } = fixture(
        "bastion",
        "tractor-projector.t3." + size,
      );
      const ids = Array.from({ length: limit }, (_, i) =>
        spawn(180 - width / 2 + (i * width) / (limit - 1)),
      );
      const outside = spawn(0),
        extra = spawn(180, 120);
      ids.slice(0, limit / 2).forEach(pull);
      expect(() => pull(outside)).toThrow("The beam still has something");
      ids.slice(limit / 2).forEach(pull);
      expect(() => pull(extra)).toThrow("The beam still has something");
      expect(beams()).toHaveLength(limit);
      expect(new Set(beams().map((b) => b.mountId))).toEqual(
        new Set(["tractor"]),
      );
      w.stepShipPowerTicks(1, 15_000_000n);
      step();
      expect(count(crate)).toBe(limit);
      expect(beams()).toHaveLength(0);
      for (const id of [outside, extra])
        expect(count(db.salvageContainer.id.find(id)!.containerId)).toBe(1);
    }),
);

test(
  "a switch cuts every channel immediately and leaves partial cargo recoverable on retry",
  { timeout: 60000 },
  () =>
    direct(() => {
      const { w, db, shipId, crate, spawn, pull, beams, step, count } =
        fixture("bastion");
      const ids = [spawn(0, 90, 3), spawn(45, 90, 3)];
      const containers = ids.map(
        (id) => db.salvageContainer.id.find(id)!.containerId,
      );
      ids.forEach(pull);
      const device = [...db.shipPowerDevice.by_ship.filter(shipId)].find(
        (d) => d.mountId === "mount:tractor",
      )!;
      db.shipDeviceSwitch.insert({
        shipId,
        deviceId: device.id,
        enabled: false,
        revision: 1n,
      });
      step();
      expect(beams()).toHaveLength(0);
      expect(() => pull(ids[0]!)).toThrow("switched off");
      expect(containers.map(count)).toEqual([3, 3]);
      db.shipDeviceSwitch.deviceId.delete(device.id);
      ids.forEach(pull);
      // Both fit individually at launch, but only one can fit at arrival.
      const hold = db.inventoryContainer.id.find(crate)!;
      db.inventoryContainer.id.update({
        ...hold,
        maxMassKg: inventoryDefinition("iron-ingot").massKg * 3,
      });
      w.stepShipPowerTicks(1, 15_000_000n);
      step();
      expect(count(crate)).toBe(3);
      expect(containers.map(count).sort()).toEqual([0, 3]);
      expect(beams()).toHaveLength(0);
    }),
);
