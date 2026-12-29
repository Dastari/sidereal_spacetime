import { expect, test } from "vitest";
import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { SHIP_PLANS, WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabCargoGrids } from "@sidereal/content/ship-prefab";
import { evaSolids, prefabEvaModel, shipToWorld } from "@sidereal/sim/eva";
import { shipLogicModel } from "@sidereal/sim/ship-logic-model";
import {
  blocked,
  receivingDoor,
  routeAround,
} from "@sidereal/sim/salvage-route";
import * as world from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { saveCharacter } from "./character-place";
import { shipMotionOf } from "./ship-motion";
import { SHIP_PLAN_PINS } from "./prefab-ship-pins";
import { addCargoCrate } from "./grid-storage-test-fixture";
import { layScrap } from "./salvage";
import {
  logicDeviceState,
  logicDoorOpen,
  shipPrefabBinding,
  stepShipLogic,
} from "./ship-logic";
import { stepSalvageDoors } from "./salvage-intake";
import { stepShipSalvageBeams } from "./ship-salvage-beam";

test("every current grid has an interlocked intake and a tow clears intervening hulls", () => {
  const catalog = defaultPrefabComponentCatalog();
  for (const doc of [...SHIP_PLANS, WREN_PLAN]) {
    const eva = prefabEvaModel(doc, catalog),
      logic = shipLogicModel(doc, catalog);
    for (const grid of prefabCargoGrids(doc)) {
      const choice = receivingDoor(
        doc,
        eva,
        logic,
        [grid.rect[0], grid.rect[1]],
        catalog,
      );
      expect(choice, doc.id).toBeDefined();
      if (doc.id === "fed.l.bastion-plan")
        expect(choice?.entry.id).toBe("hold-outer");
    }
  }
  const hull = evaSolids([
    {
      id: "box",
      outer: [
        [-5, -5],
        [5, -5],
        [5, 5],
        [-5, 5],
      ],
    },
  ]);
  const walls = [0, 20, 40].map((x) => ({
    model: hull,
    pose: { x, y: 0, heading: x / 30, vx: 0, vy: 0, omega: 0 },
  }));
  const path = routeAround(walls, [-12, 0], [50, 0], 1.6)!;
  expect(path.length).toBeGreaterThan(2);
  for (let i = 1; i < path.length; i++)
    expect(blocked(walls, path[i - 1], path[i], 1.5)).toBe(false);
  expect(routeAround(walls, [-12, 0], [40, 0], 1.6)).toBeUndefined();
});

test.each(["hold", "control", "interrupted"])(
  "Bastion protects the crew and accounts for a load (%s)",
  { timeout: 60000 },
  (delivery) => {
    const w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    w.configureStarterPrefab(
      SHIP_PLAN_PINS.find((p) => p.prefabId === "fed.l.bastion-plan")!,
    );
    const alice = w.connectDevPlayer("tractor-test"),
      { shipId, characterId } = w.enterPlayer(alice, "Alice");
    const bob = w.connectDevPlayer("tractor-guest"),
      guest = w.enterPlayer(bob, "Bob");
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
    harness.withReducerTx(alice.auth, (ctx) =>
      world.enterAuthoredPilot(ctx, {
        stationId: flight.stationId,
        expectedStationRevision: flight.stationRevision,
        operationId: "seat-tractor",
      }),
    );
    for (const { id } of [...db.shipCargoContainer.by_ship.filter(shipId)]) {
      db.shipCargoContainer.id.delete(id);
      db.inventoryContainerScope.containerId.delete(id);
      db.inventoryContainer.id.delete(id);
    }
    addCargoCrate(db, shipId, "tractor-crate");
    db.shipCargoContainer.id.update({
      ...db.shipCargoContainer.id.find("tractor-crate")!,
      x: delivery === "control" ? 12 : 10,
      y: delivery === "control" ? -2 : -9,
      baseZM: delivery === "control" ? 1 : 0,
    });
    const binding = shipPrefabBinding(db, shipId)!;
    const door = () => logicDoorOpen(db, binding, "hold-outer");
    const lock = () => logicDeviceState(db, binding, "hold-controller");
    const guestAt = (x: number) =>
      harness.withReducerTx(bob.auth, (ctx) =>
        saveCharacter(ctx, {
          ...ctx.db.character.id.find(guest.characterId)!,
          shipId,
          localX: x,
          localY: -9,
        }),
      );
    const step = (seconds: number) => {
      w.stepShipPowerTicks(1, BigInt(seconds * 1e6));
      harness.withReducerTx(w.operatorAuth, (ctx) => {
        stepSalvageDoors(ctx);
        stepShipLogic(ctx);
        stepShipSalvageBeams(ctx);
      });
    };
    withEconomyFactors(
      { "setting:salvage-route:enabled": { price: 2 } },
      () => {
        const pose = shipMotionOf(db, shipId)!;
        const [x, y] = shipToWorld(pose, [-60, 0]);
        harness.withReducerTx(alice.auth, (ctx) => {
          layScrap(
            ctx,
            {
              sourceId: "test-pile",
              systemId: pose.systemId,
              x,
              y,
              sourceName: "Scrap",
              theme: "",
              debris: "hull:400",
            },
            { "iron-ingot": 2 },
            24,
          );
        });
        const salvageId = [...db.salvageContainer.iter()].at(-1)!.id;
        harness.withReducerTx(alice.auth, (ctx) =>
          world.collectSalvage(ctx, { shipId, salvageId }),
        );
        const route = () => db.salvageIntake.salvageId.find(salvageId);
        expect(route()?.doorId).toBe("hold-outer");
        expect(JSON.parse(route()!.path).points[1].s).toBe(0.8);
        const peek = () =>
          [
            ...world.visibleSalvageContainers(harness.viewContext(alice.auth)),
          ].find((r) => r.id === salvageId);
        expect(peek()?.pullPath).toBe(route()?.path);
        if (delivery === "interrupted") {
          const st = db.station.shipId.find(shipId)!;
          db.station.id.update({ ...st, occupantId: undefined });
          step(1);
          expect(route()).toBeNull();
          expect(peek()?.pulledBy).toBe("");
          expect(door()).toBe(false);
          expect([
            ...db.inventoryItem.by_container.filter("tractor-crate"),
          ]).toHaveLength(0);
          return;
        }
        guestAt(6);
        step(6);
        expect(door()).toBe(false);
        expect(route()?.notice).toContain("Seal suits");
        guestAt(0);
        step(0.1);
        expect(lock()).toMatchObject({ phase: "depressurising" });
        guestAt(6);
        step(4);
        expect(door()).toBe(false);
        guestAt(0);
        step(4);
        step(4);
        expect(door()).toBe(true);
        expect(JSON.parse(route()!.path).phase).toBe("hold");
        step(0.75);
        expect(JSON.parse(route()!.path).phase).toBe("hold");
        step(0.05);
        expect(JSON.parse(route()!.path).phase).toBe("inside");
        if (delivery === "hold")
          expect(JSON.parse(route()!.path).points.at(-1)).toMatchObject({
            x: 8.75,
            y: -9.75,
            h: 0.5,
            s: 1.8,
          });
        expect(db.salvageContainer.id.find(salvageId)).toBeTruthy();
        step(2);
        if (delivery === "control") {
          expect(door()).toBe(false);
          expect(lock()).toMatchObject({ phase: "pressurising" });
          step(4);
          expect(JSON.parse(route()!.path).points.at(-1)).toMatchObject({
            x: 1.75,
            y: -7.75,
            h: 1.5,
          });
          step(2);
        }
        expect(route()).toBeNull();
        expect(peek()).toBeUndefined();
        expect(
          [...db.inventoryItem.by_container.filter("tractor-crate")].reduce(
            (n, row) => n + row.quantity,
            0,
          ),
        ).toBe(2);
        step(0.1);
        step(4);
        expect(door()).toBe(false);
        step(4);
        expect(lock()).toMatchObject({ phase: "pressurised" });
        expect([...db.salvageDoor.iter()]).toHaveLength(0);
      },
    );
  },
);
