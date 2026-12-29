import { withEconomyFactors } from "@sidereal/content/economy-factors";
import { shipPrefabBinding, stepShipLogic } from "./ship-logic";
import {
  startIntake,
  stepSalvageDoors,
  deliverFreight,
} from "./salvage-intake";
import { describe, expect, test } from "vitest";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import * as worldModule from "./index";
import { saveCharacter } from "./character-place";
import { landFreight, layScrap } from "./salvage";
import { saveShipMotion } from "./ship-place";
import {
  findHitShipSalvageDrone,
  stepShipSalvageDrones,
} from "./ship-salvage-drone";
import { FED_BASTION_PIN } from "./prefab-ship-pins";
import { addCargoCrate } from "./grid-storage-test-fixture";
import { createWorldTestContext } from "./module-test-harness";

describe("ship salvage drones (#1034)", () => {
  test.each([false, true])(
    "cargo door %s, refuses clearly when no bay, no crate, full, too far, enemy near, or already claimed; collects via collectPile; destroyed if shot",
    { timeout: 30_000 },
    (routed) => {
      const worldCtx = createWorldTestContext();
      const { harness } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice0 = worldCtx.connectDevPlayer("alice-salvage-drone");
      const { shipId } = worldCtx.enterPlayer(alice0, "Alice");

      // Step world once so power is fresh, then seat Alice at the helm.
      worldCtx.stepWorldTicks(2);
      const seat = (session: typeof alice0) => {
        const st = harness.db.station.shipId.find(shipId)!;
        harness.withReducerTx(session.auth, (ctx) => {
          worldModule.claimInputControl(ctx, {});
          const actor = [...ctx.db.character.iter()].find((c) =>
            c.owner.isEqual(ctx.sender),
          )!;
          saveCharacter(ctx, {
            ...actor,
            localX: st.localX,
            localY: st.localY,
          });
        });
        const flight = [
          ...worldModule.ownAuthoredFlights(harness.viewContext(session.auth)),
        ].find((row) => row.shipId === shipId)!;
        harness.withReducerTx(session.auth, (ctx) => {
          worldModule.enterAuthoredPilot(ctx, {
            stationId: flight.stationId,
            expectedStationRevision: flight.stationRevision,
            operationId: `seat-${Math.random()}`,
          });
        });
      };

      const pose = () => harness.db.shipWorldMotion.shipId.find(shipId)!;
      const spawnPile = (dx: number, dy: number, units = 30) => {
        const at = pose();
        let salvageId = "";
        harness.withReducerTx(alice0.auth, (ctx) => {
          layScrap(
            ctx,
            {
              sourceId: `raider-${dx}-${dy}`,
              systemId: at.systemId,
              x: at.x + dx,
              y: at.y + dy,
              sourceName: "Raider Scrap",
              theme: "riftjack",
              debris: "hull:400",
            },
            { "iron-ingot": units },
            24,
          );
          const all = [...ctx.db.salvageContainer.iter()];
          salvageId = all[all.length - 1]!.id;
        });
        return salvageId;
      };

      // 1. Ship without a drone bay refuses cleanly.
      seat(alice0);
      const pileNoBay = spawnPile(60, 0, 20);
      expect(() =>
        harness.withReducerTx(alice0.auth, (ctx) => {
          worldModule.collectSalvageByDrone(ctx, {
            shipId,
            salvageId: pileNoBay,
          });
        }),
      ).toThrow("This ship has no drone bay");

      // During an operator upgrade the physical pile stays in space. Seed
      // the active tow on this old plan before the real dry run and apply.
      if (routed)
        harness.withReducerTx(alice0.auth, (ctx) => {
          addCargoCrate(ctx.db, shipId, "before-refit", 8, 8);
          const pile = ctx.db.salvageContainer.id.find(pileNoBay)!;
          const job = {
            salvageId: pileNoBay,
            shipId,
            characterId: ctx.db.activeCharacterSession.owner.find(
              alice0.identity,
            )!.characterId,
            mountId: "tractor",
          };
          const endMicros = startIntake(
            ctx,
            job,
            shipPrefabBinding(ctx.db, shipId)!,
            ctx.db.shipWorldMotion.shipId.find(shipId)!,
            pile,
            [0, 0],
          );
          if (typeof endMicros === "string") throw Error(endMicros);
          ctx.db.shipCargoContainer.id.delete("before-refit");
          ctx.db.inventoryContainerScope.containerId.delete("before-refit");
          ctx.db.inventoryContainer.id.delete("before-refit");
          ctx.db.shipSalvageBeam.insert({
            ...job,
            startMicros: ctx.timestamp.microsSinceUnixEpoch,
            endMicros,
          });
        });
      const staged = routed ? spawnPile(100, 10, 1) : undefined;
      if (staged)
        harness.withReducerTx(alice0.auth, (ctx) => {
          const id = landFreight(
            ctx,
            staged,
            shipId,
            ctx.db.gameShipAccess.shipId.find(shipId)!.deckId,
            [6, -10],
          );
          const job = ctx.db.salvageIntake.salvageId.find(pileNoBay)!;
          ctx.db.salvageIntake.insert({
            ...job,
            salvageId: id,
            transfer: JSON.stringify({
              controllerId: shipPrefabBinding(ctx.db, shipId)!.logic!
                .chambers[0].controllerId,
              way: [],
              floor: {
                deckId: ctx.db.gameShipAccess.shipId.find(shipId)!.deckId,
                at: [6, -10],
              },
            }),
          });
        });
      // Leave helm, upgrade Bastion to have a drone bay, and re-seat.
      harness.withReducerTx(alice0.auth, (ctx) => {
        worldModule.leaveAuthoredPilot(ctx, {});
      });
      const { session: alice } = worldCtx.upgradeBastionToRepairBay(
        alice0,
        shipId,
        "salvage-drone-refit",
      );
      if (routed) {
        const kept = harness.db.salvageContainer.id.find("floor:" + staged)!;
        expect(kept.shipId).toBe(shipId);
        expect(harness.db.salvageIntake.salvageId.find(kept.id)?.shipId).toBe(
          shipId,
        );
        expect([
          ...harness.db.inventoryItem.by_container.filter(kept.containerId),
        ]).toHaveLength(1);
        expect(harness.db.salvageIntake.salvageId.find(pileNoBay)).toBeNull();
        expect(harness.db.shipSalvageBeam.salvageId.find(pileNoBay)).toBeNull();
        expect(harness.db.salvageContainer.id.find(pileNoBay)).toBeTruthy();
      }
      worldCtx.stepWorldTicks(2);
      if (staged)
        withEconomyFactors(
          { "setting:salvage-route:enabled": { price: 2 } },
          () => {
            const db = harness.db;
            addCargoCrate(db, shipId, "after-refit", 8, 8);
            const id = "floor:" + staged;
            const parcel = db.salvageContainer.id.find(id)!;
            const [before] = [
              ...db.inventoryItem.by_container.filter(parcel.containerId),
            ];
            const move = () =>
              harness.withReducerTx(worldCtx.operatorAuth, (ctx) =>
                deliverFreight(ctx, 10),
              );
            move();
            worldCtx.stepShipPowerTicks(1, 4_000_000n);
            expect(move(), db.salvageIntake.salvageId.find(id)?.notice).toBe(1);
            expect(db.inventoryItem.id.find(before.id)?.containerId).toBe(
              "after-refit",
            );
            expect(db.salvageContainer.id.find(id)).toBeNull();
            db.inventoryItem.id.delete(before.id);
            db.shipCargoContainer.id.delete("after-refit");
            db.inventoryContainerScope.containerId.delete("after-refit");
            db.inventoryContainer.id.delete("after-refit");
          },
        );
      seat(alice);

      // 2. No crate on the cargo grid -> clear refusal, also with one that stands beside it.
      addCargoCrate(harness.db, shipId, "crate-aside", 8, 8);
      harness.db.shipCargoContainer.id.update({
        ...harness.db.shipCargoContainer.id.find("crate-aside")!,
        x: 0,
        y: 0,
      });
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.collectSalvageByDrone(ctx, {
            shipId,
            salvageId: pileNoBay,
          });
        }),
      ).toThrow("No crate on grid");

      harness.db.inventoryContainer.id.delete("crate-aside");
      harness.db.shipCargoContainer.id.delete("crate-aside");

      // 3. Add a tiny 1x1 cargo crate, fill it -> "No space left. Empty a crate.".
      addCargoCrate(harness.db, shipId, "crate-tiny", 1, 1);
      harness.db.inventoryItem.insert({
        grade: 1,
        id: "blocker-item",
        characterId: "",
        containerId: "crate-tiny",
        definitionId: "iron-ingot",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 20,
        equipmentSlot: "",
      });
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.collectSalvageByDrone(ctx, {
            shipId,
            salvageId: pileNoBay,
          });
        }),
      ).toThrow("No space left. Empty a crate.");

      // Replace with a roomy cargo crate.
      harness.db.inventoryItem.id.delete("blocker-item");
      harness.db.inventoryContainer.id.delete("crate-tiny");
      harness.db.shipCargoContainer.id.delete("crate-tiny");
      addCargoCrate(harness.db, shipId, "crate-main", 8, 8);

      // 4. Pile beyond bay range (drone-bay.lg = 3500 m) -> "Too far away".
      const farPile = spawnPile(4200, 0, 10);
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.collectSalvageByDrone(ctx, {
            shipId,
            salvageId: farPile,
          });
        }),
      ).toThrow("Too far away");

      // 5. Enemy near -> "Enemy near".
      const bob = worldCtx.connectDevPlayer("bob-hostile");
      const { shipId: enemyShipId } = worldCtx.enterPlayer(bob, "Bob");
      const at = pose();
      const enemyMotion = harness.db.shipWorldMotion.shipId.find(enemyShipId)!;
      harness.db.shipWorldMotion.shipId.update({
        ...enemyMotion,
        systemId: at.systemId,
        x: at.x + 120,
        y: at.y + 40,
      });
      const now = harness.clock.now().microsSinceUnixEpoch;
      harness.db.shipDefense.insert({
        shipId,
        attacker: enemyShipId,
        untilMicros: now + 60_000_000n,
        connection: "",
        dueMicros: now,
        heading: 0,
        lastDamage: 0,
        pilotId: "",
        shotsLeft: 0,
        status: "",
        updatedMicros: now,
      });
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.collectSalvageByDrone(ctx, {
            shipId,
            salvageId: pileNoBay,
          });
        }),
      ).toThrow("Enemy near");

      // Clear enemy threat.
      harness.db.shipDefense.shipId.delete(shipId);

      // 6. Dispatch salvage drone -> visible in view, mutually exclusive with ship beam!
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.collectSalvageByDrone(ctx, {
          shipId,
          salvageId: pileNoBay,
        });
      });
      const visible = worldModule.visibleShipSalvageDrones(
        harness.viewContext(alice.auth),
      );
      expect(visible).toHaveLength(1);
      expect(visible[0]).toMatchObject({ salvageId: pileNoBay, shipId });
      // Somebody at the pile who cannot see the ship is not told whose drone it is, nor where from.
      const mine = pose();
      const move = (east: number) =>
        harness.withReducerTx(alice.auth, (ctx) =>
          saveShipMotion(ctx.db, {
            ...mine,
            x: mine.x + east,
            cellX: BigInt(spatialCell({ ...mine, x: mine.x + east }).cellX),
          }),
        );
      move(50_000);
      const [seen, ...others] = worldModule.visibleShipSalvageDrones(
        harness.viewContext(bob.auth),
      );
      move(0);
      const flying = harness.db.shipSalvageDrone.salvageId.find(pileNoBay)!;
      expect(others).toEqual([]);
      expect(seen).toMatchObject({
        salvageId: pileNoBay,
        shipId: "",
        mountId: "",
        targetX: flying.targetX,
        arriveMicros: flying.arriveMicros,
      });
      expect(seen!.fromX).not.toBe(flying.fromX);

      // Beam cannot steal a pile held by a drone.
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.collectSalvage(ctx, {
            shipId,
            salvageId: pileNoBay,
          });
        }),
      ).toThrow("Another beam has it");

      // Advance halfway through flight (keep power fresh): row stays intact (no per-step mutation) and pile is not yet unloaded.
      const job = harness.db.shipSalvageDrone.salvageId.find(pileNoBay)!;
      const beforeItems = [
        ...harness.db.inventoryItem.by_container.filter("crate-main"),
      ].length;
      expect(beforeItems).toBe(0);
      worldCtx.advanceMicros(
        job.arriveMicros + 100_000n - harness.clock.now().microsSinceUnixEpoch,
      );
      worldCtx.stepShipPowerTicks(1);
      harness.withReducerTx(alice.auth, (ctx) => {
        stepShipSalvageDrones(ctx);
      });
      expect(
        harness.db.shipSalvageDrone.salvageId.find(pileNoBay),
      ).toBeDefined();
      expect([
        ...harness.db.inventoryItem.by_container.filter("crate-main"),
      ]).toHaveLength(0);

      // Advance past returnMicros across real multi-trip flights (Common Lv 1 carries 1 item/trip at 4.5 m/s) ->
      // drone delivers goods into crate-main via collectPile until the pile is emptied!
      let trips = 0;
      for (let guard = 0; guard < 10; guard++) {
        const current = harness.db.shipSalvageDrone.salvageId.find(pileNoBay);
        if (!current) break;
        trips++;
        const advanceTo = (due: bigint) => {
          worldCtx.advanceMicros(
            due + 100_000n - harness.clock.now().microsSinceUnixEpoch,
          );
          worldCtx.stepShipPowerTicks(1);
          harness.withReducerTx(alice.auth, (ctx) => {
            stepSalvageDoors(ctx);
            stepShipLogic(ctx);
            stepShipSalvageDrones(ctx);
          });
        };
        if (!routed) advanceTo(current.returnMicros);
        else
          withEconomyFactors(
            { "setting:salvage-route:enabled": { price: 2 } },
            () => {
              advanceTo(current.departMicros);
              const route = () =>
                harness.db.salvageIntake.salvageId.find(pileNoBay);
              expect(JSON.parse(route()!.path)).toMatchObject({
                kind: "drone",
                phase: "approach",
              });
              for (let n = 0; n < 8 && route(); n++) {
                const due = route()!.endMicros,
                  now = harness.clock.now().microsSinceUnixEpoch;
                advanceTo(due > now ? due : now + 4_000_000n);
              }
              expect(route()).toBeNull();
            },
          );
      }
      expect(trips).toBeGreaterThanOrEqual(1);
      expect(harness.db.shipSalvageDrone.salvageId.find(pileNoBay)).toBeNull();
      const emptiedPile = harness.db.salvageContainer.id.find(pileNoBay);
      expect(
        emptiedPile
          ? [
              ...harness.db.inventoryItem.by_container.filter(
                emptiedPile.containerId,
              ),
            ]
          : [],
      ).toHaveLength(0);
      expect(
        worldModule
          .visibleSalvageContainers(harness.viewContext(alice.auth))
          .some((row) => row.id === pileNoBay),
      ).toBe(false);
      const delivered = [
        ...harness.db.inventoryItem.by_container.filter("crate-main"),
      ];
      expect(delivered.length).toBeGreaterThan(0);

      if (routed)
        withEconomyFactors(
          { "setting:salvage-route:enabled": { price: 2 } },
          () => {
            const salvageId = spawnPile(80, 0, 1);
            // Repeat the completed job with another pile. A ship moved over
            // it while the drone was gathering its load.
            const pile = harness.db.salvageContainer.id.find(salvageId)!;
            harness.db.shipSalvageDrone.insert({
              ...job,
              salvageId,
              targetX: pile.x,
              targetY: pile.y,
            });
            worldCtx.stepShipPowerTicks(1);
            harness.db.shipWorldMotion.shipId.update({
              ...enemyMotion,
              systemId: job.systemId,
              x: pile.x,
              y: pile.y,
            });
            harness.withReducerTx(alice.auth, stepShipSalvageDrones);
            expect(
              harness.db.shipSalvageDrone.salvageId.find(salvageId),
            ).toBeNull();
            expect(harness.db.salvageContainer.id.find(salvageId)).toBeTruthy();
            expect(
              harness.db.shipMiningNotice.shipId.find(shipId)?.message,
            ).toContain("No clear path");
          },
        );
      // Zero work when no salvage drone jobs exist.
      harness.withReducerTx(alice.auth, (ctx) => {
        stepShipSalvageDrones(ctx);
      });
    },
  );

  test(
    "destroys a flying salvage drone when shot in space and leaves the pile intact",
    { timeout: 30_000 },
    () => {
      const worldCtx = createWorldTestContext();
      const { harness } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice0 = worldCtx.connectDevPlayer("alice-drone-shot");
      const { shipId } = worldCtx.enterPlayer(alice0, "Alice");
      worldCtx.stepWorldTicks(2);
      const { session: alice } = worldCtx.upgradeBastionToRepairBay(
        alice0,
        shipId,
        "salvage-drone-shot-refit",
      );
      worldCtx.stepWorldTicks(2);
      addCargoCrate(harness.db, shipId, "crate-shot", 6, 6);

      const st = harness.db.station.shipId.find(shipId)!;
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.claimInputControl(ctx, {});
        const actor = [...ctx.db.character.iter()].find((c) =>
          c.owner.isEqual(ctx.sender),
        )!;
        saveCharacter(ctx, { ...actor, localX: st.localX, localY: st.localY });
      });
      const flight = [
        ...worldModule.ownAuthoredFlights(harness.viewContext(alice.auth)),
      ].find((row) => row.shipId === shipId)!;
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.enterAuthoredPilot(ctx, {
          stationId: flight.stationId,
          expectedStationRevision: flight.stationRevision,
          operationId: "seat-shot-test",
        });
      });

      const bob = worldCtx.connectDevPlayer("bob-shooter");
      const { shipId: enemyShipId } = worldCtx.enterPlayer(bob, "Bob");
      const at = harness.db.shipWorldMotion.shipId.find(shipId)!;
      let shotPile = "";
      harness.withReducerTx(alice.auth, (ctx) => {
        layScrap(
          ctx,
          {
            sourceId: "raider-shot",
            systemId: at.systemId,
            x: at.x,
            y: at.y + 80,
            sourceName: "Raider Scrap",
            theme: "riftjack",
            debris: "hull:400",
          },
          { "iron-ingot": 15 },
          24,
        );
        const all = [...ctx.db.salvageContainer.iter()];
        shotPile = all[all.length - 1]!.id;
        worldModule.collectSalvageByDrone(ctx, {
          shipId,
          salvageId: shotPile,
        });
      });

      const shotJob = harness.db.shipSalvageDrone.salvageId.find(shotPile)!;
      worldCtx.advanceMicros(
        shotJob.arriveMicros +
          100_000n -
          harness.clock.now().microsSinceUnixEpoch,
      );
      let hitResult: ReturnType<typeof findHitShipSalvageDrone>;
      harness.withReducerTx(bob.auth, (ctx) => {
        const origin: [number, number] = [
          shotJob.targetX - 30,
          shotJob.targetY,
        ];
        hitResult = findHitShipSalvageDrone(
          ctx,
          shotJob.systemId,
          origin,
          Math.PI / 2,
          100,
          enemyShipId,
        );
        if (hitResult)
          ctx.db.shipSalvageDrone.salvageId.delete(hitResult.salvageId);
      });
      expect(hitResult!).toBeDefined();
      expect(hitResult!.salvageId).toBe(shotPile);
      expect(harness.db.shipSalvageDrone.salvageId.find(shotPile)).toBeNull();
      expect(harness.db.salvageContainer.id.find(shotPile)).toBeDefined();
      expect([
        ...harness.db.inventoryItem.by_container.filter("crate-shot"),
      ]).toHaveLength(0);
    },
  );
});
