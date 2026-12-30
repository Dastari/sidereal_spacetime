import {
  withEconomyFactors,
  economySettings,
} from "@sidereal/content/economy-factors";
import { shipPrefabBinding, stepShipLogic } from "./ship-logic";
import {
  startIntake,
  stepSalvageDoors,
  deliverFreight,
} from "./salvage-intake";
import { describe, expect, test } from "vitest";
import { prefabMountArcs } from "@sidereal/content/ship-prefab";
import { shipToWorld } from "@sidereal/sim/eva";
import { mountOrigin } from "@sidereal/sim/ship-defense";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import * as worldModule from "./index";
import { saveCharacter } from "./character-place";
import {
  latestSalvageReceipt,
  parseSalvageReceiptEnvelope,
} from "@sidereal/sim/salvage-receipt";
import { stepMiningContactCollect } from "./mining";
import { spawnMiningPiece, stageParcel, layScrap } from "./salvage";
import { saveShipMotion } from "./ship-place";
import {
  destroyHitShipSalvageDrone,
  findHitShipSalvageDrone,
  stepShipSalvageDrones,
} from "./ship-salvage-drone";
import { FED_BASTION_PIN, SHIP_PLAN_PINS } from "./prefab-ship-pins";
import { addCargoCrate, addGridCrate } from "./grid-storage-test-fixture";
import { stepShipSalvageBeams } from "./ship-salvage-beam";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { readConstructionFlightInput } from "./construction-flight-input";
import { floatFreight } from "./carry-freight";
import { resolveShipLocalCargoPlacement } from "./cargo-containers";
import { placeCrate } from "./station-cargo";
import {
  createWorldTestContext,
  type TestSession,
} from "./module-test-harness";

function seat(
  harness: ReturnType<typeof createWorldTestContext>["harness"],
  shipId: string,
  session: TestSession,
) {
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
}

test.each(["beam", "drone"])(
  "%s recovers empty and loaded hatch crates intact with cargo doors on or off",
  { timeout: 120000 },
  (collector) => {
    const drone = collector === "drone",
      w = createWorldTestContext(),
      { harness } = w,
      { db } = harness;
    w.configureStarterPrefab(
      drone
        ? FED_BASTION_PIN
        : SHIP_PLAN_PINS.find((p) => p.prefabId === "fed.l.bastion-plan")!,
    );
    const pilot = w.connectDevPlayer("freight-" + collector);
    const { shipId, characterId } = w.enterPlayer(pilot, "Freight");
    const session = drone
      ? w.upgradeBastionToRepairBay(pilot, shipId, "freight-bay").session
      : pilot;
    w.stepWorldTicks(2);
    seat(harness, shipId, session);
    for (const enabled of [true, false])
      withEconomyFactors(
        {
          "setting:salvage-route:enabled": {
            price: economySettings
              .get("setting:salvage-route:enabled")!
              .factor(Number(enabled)),
          },
        },
        () => {
          // Recover both an empty and a full crate, then a wrapped item.
          for (const firstFull of [false, true]) {
            for (const crate of [
              ...db.shipCargoContainer.by_ship.filter(shipId),
            ]) {
              for (const item of [
                ...db.inventoryItem.by_container.filter(crate.id),
              ]) {
                db.inventoryItem.id.delete(item.id);
                db.inventoryItemMembership.itemId.delete(item.id);
              }
              db.shipCargoContainer.id.delete(crate.id);
              db.inventoryContainerScope.containerId.delete(crate.id);
              db.inventoryContainer.id.delete(crate.id);
            }
            for (const full of [firstFull, !firstFull, undefined]) {
              const wrapped = full === undefined;
              const id =
                "freight-" +
                enabled +
                "-" +
                (wrapped ? "item" : full ? "loaded" : "empty");
              if (wrapped) {
                const root = db.inventoryContainer.id.find(
                  "freight-" + enabled + "-loaded",
                )!;
                db.inventoryContainer.insert({
                  ...root,
                  id,
                  shipId: "",
                  characterId,
                });
                db.storageBinding.insert({
                  id: characterId + ":ground:" + id,
                  characterId,
                  containerId: id,
                  placementId: "ground:" + id + "-item",
                });
              } else addGridCrate(db, shipId, id);
              if (full || wrapped)
                db.inventoryItem.insert({
                  id: id + "-item",
                  definitionId: wrapped ? "iron-ore" : "iron-ingot",
                  containerId: id,
                  quantity: 3,
                  grade: 1,
                  characterId: wrapped ? characterId : "",
                  equipmentSlot: "",
                  x: 0,
                  y: 0,
                  rotated: false,
                });
              const before = [...db.inventoryItem.by_container.filter(id)];
              for (const item of before)
                db.inventoryItemMembership.insert({
                  itemId: item.id,
                  containerId: id,
                  rootContainerId: id,
                  rootCharacterId: item.characterId,
                  revision: 1n,
                });
              const salvageId = harness.withReducerTx(w.operatorAuth, (ctx) => {
                const at = ctx.db.shipWorldMotion.shipId.find(shipId)!;
                if (!wrapped)
                  placeCrate(ctx, ctx.db.shipCargoContainer.id.find(id)!, {
                    shipId: "",
                    deckId: "",
                    x: 0,
                    y: 0,
                    quarterTurns: 3,
                    baseZM: 0,
                    centre: [0, 0],
                    access: [0, 0, 0],
                    open: false,
                  });
                floatFreight(
                  ctx,
                  {
                    systemId: at.systemId,
                    x: at.x + 60,
                    y: at.y,
                    heading: 0,
                  } as Parameters<typeof floatFreight>[1],
                  {
                    kind: wrapped ? "item" : "crate",
                    look: "cargo-crate-small",
                    subjectId: id,
                  } as Parameters<typeof floatFreight>[2],
                );
                return [...ctx.db.salvageContainer.iter()].find(
                  (p) => p.containerId === id,
                )!.id;
              });
              // Recompile the flight mass changed by taking the crate off the ship.
              w.stepWorldTicks(1);
              expect(salvageId).toMatch(
                wrapped ? /^load:item:/ : /^load:crate:/,
              );
              if (enabled && wrapped && firstFull)
                harness.withReducerTx(session.auth, (ctx) => {
                  // A fitted lock with no reachable entry cannot use the roof fallback.
                  const b = shipPrefabBinding(ctx.db, shipId)!;
                  expect(
                    startIntake(
                      ctx,
                      {
                        shipId,
                        characterId,
                        salvageId,
                        mountId: drone ? "repair" : "tractor",
                      },
                      { ...b, eva: { ...b.eva, entries: [] } },
                      ctx.db.shipWorldMotion.shipId.find(shipId)!,
                      ctx.db.salvageContainer.id.find(salvageId)!,
                      [0, 0],
                    ),
                  ).toBeTypeOf("string");
                  expect(
                    ctx.db.salvageIntake.salvageId.find(salvageId),
                  ).toBeNull();
                });
              const dispatch = () =>
                harness.withReducerTx(session.auth, (ctx) =>
                  (drone
                    ? worldModule.collectSalvageByDrone
                    : worldModule.collectSalvage)(ctx, { shipId, salvageId }),
                );
              dispatch();
              if (wrapped && enabled && !firstFull) {
                // A departing operator releases the claim without consuming any cargo.
                harness.withReducerTx(w.operatorAuth, (ctx) => {
                  const operator = ctx.db.character.id.find(characterId)!;
                  saveCharacter(ctx, { ...operator, connected: false });
                  (drone ? stepShipSalvageDrones : stepShipSalvageBeams)(ctx);
                  saveCharacter(ctx, operator);
                });
                expect(
                  latestSalvageReceipt(
                    db.shipMiningNotice.shipId.find(shipId)?.message,
                  ),
                ).toMatchObject({
                  salvageId,
                  method: collector,
                  outcome: "failed",
                  reason: "Operator left the ship",
                });
                expect(db.salvageIntake.salvageId.find(salvageId)).toBeNull();
                expect(
                  db.salvageContainer.id.find(salvageId)?.containerId,
                ).toBe(id);
                expect([...db.inventoryItem.by_container.filter(id)]).toEqual(
                  before,
                );
                expect(db.storageBinding.containerId.find(id)).toBeTruthy();
                dispatch();
              }
              const job = drone
                ? db.shipSalvageDrone.salvageId.find(salvageId)!.returnMicros
                : db.shipSalvageBeam.salvageId.find(salvageId)!.endMicros;
              w.stepShipPowerTicks(
                1,
                job - harness.clock.now().microsSinceUnixEpoch + 50_000n,
              );
              harness.withReducerTx(
                w.operatorAuth,
                drone ? stepShipSalvageDrones : stepShipSalvageBeams,
              );
              let finish;
              for (
                let i = 0;
                enabled && i < 90 && db.salvageIntake.salvageId.find(salvageId);
                i++
              ) {
                const route = db.salvageIntake.salvageId.find(salvageId)!;
                const path = JSON.parse(route.path);
                if (path.phase === "inside") {
                  const entry = shipPrefabBinding(db, shipId)!.eva.entries.find(
                    (e) => e.id === route.doorId,
                  )!;
                  expect(path.points).toHaveLength(5);
                  finish = path.points.at(-1);
                  expect(finish.h).toBe(0);
                  expect(
                    (entry.hatch[0] - finish.x) * entry.normal[0] +
                      (entry.hatch[1] - finish.y) * entry.normal[1],
                  ).toBeCloseTo(1.2);
                  // Whole crates come down onto a clear metre, including when
                  // an earlier delivery occupies the centre line of the door.
                  for (const stored of db.shipCargoContainer.by_ship.filter(
                    shipId,
                  )) {
                    const root = db.inventoryContainer.id.find(stored.id)!;
                    expect(
                      Math.max(
                        Math.abs(root.localX - finish.x),
                        Math.abs(root.localY - finish.y),
                      ),
                    ).toBeGreaterThanOrEqual(1);
                  }
                }
                w.stepShipPowerTicks(1, 500_000n);
                harness.withReducerTx(w.operatorAuth, (ctx) => {
                  stepSalvageDoors(ctx);
                  stepShipLogic(ctx);
                  (drone ? stepShipSalvageDrones : stepShipSalvageBeams)(ctx);
                });
              }
              if (enabled) expect(finish).toBeDefined();
              const receipt = latestSalvageReceipt(
                db.shipMiningNotice.shipId.find(shipId)?.message,
              );
              expect(receipt).toMatchObject({
                salvageId,
                method: collector,
                outcome: "success",
              });
              expect(db.salvageContainer.id.find(salvageId)).toBeNull();
              expect(
                db.salvageExpirySchedule.salvageId.find(salvageId),
              ).toBeNull();
              const payload = harness.withReducerTx(w.operatorAuth, (ctx) =>
                readConstructionFlightInput(ctx, shipId).cargo.filter((c) =>
                  c.containerId.startsWith("freight-"),
                ),
              );
              const count = wrapped || full !== firstFull ? 2 : 1;
              expect(payload).toHaveLength(count);
              expect(payload.reduce((sum, c) => sum + c.massKg, 0)).toBeCloseTo(
                count * cargoContainerSpec("cargo-crate-small")!.tareMassKg +
                  (full || count === 2
                    ? 3 * inventoryDefinition("iron-ingot").massKg
                    : 0) +
                  (wrapped ? 3 * inventoryDefinition("iron-ore").massKg : 0),
              );
              if (wrapped) {
                const dest = receipt!.items![0].containerId;
                expect(receipt!.landed).toBeUndefined();
                expect(db.inventoryItem.id.find(id + "-item")).toMatchObject({
                  characterId: "",
                  containerId: dest,
                  quantity: 3,
                });
                expect(
                  db.inventoryItemMembership.itemId.find(id + "-item")
                    ?.rootContainerId,
                ).toBe(dest);
                expect(db.storageBinding.containerId.find(id)).toBeNull();
                expect(db.inventoryContainer.id.find(id)).toBeNull();
                w.stepWorldTicks(1);
                continue;
              }
              expect(receipt!.landed).toMatchObject({
                kind: "crate",
                containerId: id,
                itemCount: before.length,
              });
              expect(db.shipCargoContainer.id.find(id)?.shipId).toBe(shipId);
              const landed = db.shipCargoContainer.id.find(id)!;
              expect(landed.quarterTurns).toBe(3);
              if (full !== firstFull) expect(landed.baseZM).toBe(1);
              else if (!drone && !enabled && firstFull) {
                // Leave the first legal floor corner empty. The next crate must
                // still choose this later support ahead of that free corner.
                harness.withReducerTx(w.operatorAuth, (ctx) => {
                  const to = { ...landed, y: landed.y + 2 };
                  const position = resolveShipLocalCargoPlacement(ctx, {
                    ...to,
                    containerId: id,
                    width: 1,
                    height: 1,
                    heightM: 1,
                    existingOnDeck: [],
                  });
                  placeCrate(ctx, landed, {
                    ...to,
                    centre: position.centreM,
                    access: position.accessPointM,
                    open: true,
                  });
                });
              }
              w.stepWorldTicks(1);
              expect(db.inventoryContainer.id.find(id)?.shipId).toBe(shipId);
              expect(
                db.inventoryContainerScope.containerId.find(id)?.instanceId,
              ).toBe(shipId);
              expect([...db.inventoryItem.by_container.filter(id)]).toEqual(
                before,
              );
            }
          }
        },
      );
  },
);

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
      for (const row of [
        ...harness.db.shipCargoContainer.by_ship.filter(shipId),
      ]) {
        harness.db.shipCargoContainer.id.delete(row.id);
        harness.db.inventoryContainerScope.containerId.delete(row.id);
        harness.db.inventoryContainer.id.delete(row.id);
      }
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
      seat(harness, shipId, alice0);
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
          const id = stageParcel(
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
      for (const row of [
        ...harness.db.shipCargoContainer.by_ship.filter(shipId),
      ]) {
        harness.db.shipCargoContainer.id.delete(row.id);
        harness.db.inventoryContainerScope.containerId.delete(row.id);
        harness.db.inventoryContainer.id.delete(row.id);
      }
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
            // Rebinding the admitted parcel preserves a single automatic
            // handoff. There is no indoor flight to advance after a refit.
            expect(move(), db.salvageIntake.salvageId.find(id)?.notice).toBe(1);
            expect(db.salvageIntake.salvageId.find(id)).toBeNull();
            expect(move()).toBe(0);
            expect(db.inventoryItem.id.find(before.id)?.containerId).toBe(
              "after-refit",
            );
            expect(db.salvageContainer.id.find(id)).toBeNull();
            db.inventoryItemMembership.itemId.delete(before.id);
            db.inventoryItem.id.delete(before.id);
            db.shipCargoContainer.id.delete("after-refit");
            db.inventoryContainerScope.containerId.delete("after-refit");
            db.inventoryContainer.id.delete("after-refit");
            worldCtx.stepWorldTicks(1);
          },
        );
      seat(harness, shipId, alice);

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

  test(
    "emits truthful private receipts on R89 default (route off) for grade stacking, partial capacity, multi-trip, landed crates, aborts, simultaneous completions, and beam parity without item loss",
    { timeout: 60_000 },
    () => {
      const worldCtx = createWorldTestContext();
      const { harness } = worldCtx;
      const { db } = harness;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice0 = worldCtx.connectDevPlayer("alice-r89-receipts");
      const { shipId } = worldCtx.enterPlayer(alice0, "Alice");
      worldCtx.stepWorldTicks(2);
      const { session: alice } = worldCtx.upgradeBastionToRepairBay(
        alice0,
        shipId,
        "receipt-bay",
      );
      worldCtx.stepWorldTicks(2);
      seat(harness, shipId, alice);

      // Clear any starter crates and add a valid scoped dry crate on the cargo grid.
      for (const crate of [...db.shipCargoContainer.by_ship.filter(shipId)]) {
        for (const item of [
          ...db.inventoryItem.by_container.filter(crate.id),
        ]) {
          db.inventoryItemMembership.itemId.delete(item.id);
          db.inventoryItem.id.delete(item.id);
        }
        db.shipCargoContainer.id.delete(crate.id);
        db.inventoryContainerScope.containerId.delete(crate.id);
        db.inventoryContainer.id.delete(crate.id);
      }
      addGridCrate(db, shipId, "crate-alpha");
      const pose = (source = db) => source.shipWorldMotion.shipId.find(shipId)!;
      const runDroneToReturn = (salvageId: string) => {
        const job = db.shipSalvageDrone.salvageId.find(salvageId)!;
        worldCtx.stepShipPowerTicks(
          1,
          job.returnMicros - harness.clock.now().microsSinceUnixEpoch + 50_000n,
        );
        harness.withReducerTx(worldCtx.operatorAuth, stepShipSalvageDrones);
        worldCtx.stepWorldTicks(1);
      };

      // 1. Grade preservation & non-merging: seed Grade 1 Iron Ore in crate-alpha,
      // then collect Grade 2 Iron Ore via drone (route disabled, R89 default).
      db.inventoryItem.insert({
        id: "existing-g1",
        characterId: "",
        definitionId: "iron-ore",
        containerId: "crate-alpha",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 5,
        grade: 1,
      });
      db.inventoryItemMembership.insert({
        itemId: "existing-g1",
        revision: 1n,
        containerId: "crate-alpha",
        rootContainerId: "crate-alpha",
        rootCharacterId: "",
      });
      const g2Pile = harness.withReducerTx(alice.auth, (ctx) => {
        const at = pose(ctx.db);
        return spawnMiningPiece(ctx, {
          rockId: "rock-g2",
          materialId: "iron-ore",
          materialName: "Iron Ore",
          units: 7,
          grade: 2,
          systemId: at.systemId,
          x: at.x + 60,
          y: at.y,
          theme: "",
          ttlMicros: 600_000_000n,
        })!;
      });
      const g2ItemBefore = [
        ...db.inventoryItem.by_container.filter(g2Pile.containerId),
      ][0]!;
      expect(g2ItemBefore.grade).toBe(2);

      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.collectSalvageByDrone(ctx, {
          shipId,
          salvageId: g2Pile.id,
        });
      });
      runDroneToReturn(g2Pile.id);

      // Emptied salvageContainer row is cleanly removed (no ghost row).
      expect(db.salvageContainer.id.find(g2Pile.id)).toBeNull();
      // Exact UUID & grade preserved in crate-alpha; Grade 1 stack untouched!
      const crateItemsAfterG2 = [
        ...db.inventoryItem.by_container.filter("crate-alpha"),
      ];
      expect(crateItemsAfterG2).toHaveLength(2);
      expect(db.inventoryItem.id.find("existing-g1")?.quantity).toBe(5);
      expect(db.inventoryItem.id.find(g2ItemBefore.id)).toMatchObject({
        containerId: "crate-alpha",
        quantity: 7,
        grade: 2,
      });

      // Private receipt visible to cargo-authorized owner, NOT to unauthorized passenger.
      const ownerNotice = worldModule.ownShipMiningNotice(
        harness.viewContext(alice.auth),
      );
      expect(ownerNotice).toHaveLength(1);
      const g2Receipt = latestSalvageReceipt(ownerNotice[0]!.message)!;
      expect(g2Receipt).toMatchObject({
        shipId,
        salvageId: g2Pile.id,
        method: "drone",
        outcome: "success",
        title: "Salvage stored",
      });
      expect(g2Receipt.items).toHaveLength(1);
      expect(g2Receipt.items![0]).toMatchObject({
        definitionId: "iron-ore",
        units: 7,
        grade: 2,
        containerId: "crate-alpha",
      });
      expect(g2Receipt.detail).toContain("(G2)");

      // Contact mining pickup on the next tick does NOT wipe an unexpired salvage receipt!
      const contactOre = harness.withReducerTx(alice.auth, (ctx) => {
        const at = pose(ctx.db);
        return spawnMiningPiece(ctx, {
          rockId: "rock-contact",
          materialId: "iron-ore",
          materialName: "Iron Ore",
          units: 2,
          grade: 1,
          systemId: at.systemId,
          x: at.x + 1,
          y: at.y,
          theme: "",
          ttlMicros: 600_000_000n,
        })!;
      });
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        expect(stepMiningContactCollect(ctx)).toBe(1);
      });
      // Refresh authoritative flight mass + ship power after contact pickup changes cargo mass.
      worldCtx.stepWorldTicks(1);
      expect(db.salvageContainer.id.find(contactOre.id)).toBeNull();
      expect(
        latestSalvageReceipt(
          worldModule.ownShipMiningNotice(harness.viewContext(alice.auth))[0]
            ?.message,
        )?.id,
      ).toBe(g2Receipt.id);

      // 2. Matching grade stacks cleanly (another Grade 2 Iron Ore merges into g2ItemBefore).
      const g2Pile2 = harness.withReducerTx(alice.auth, (ctx) => {
        const at = pose(ctx.db);
        return spawnMiningPiece(ctx, {
          rockId: "rock-g2-b",
          materialId: "iron-ore",
          materialName: "Iron Ore",
          units: 3,
          grade: 2,
          systemId: at.systemId,
          x: at.x + 60,
          y: at.y + 10,
          theme: "",
          ttlMicros: 600_000_000n,
        })!;
      });
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.collectSalvageByDrone(ctx, {
          shipId,
          salvageId: g2Pile2.id,
        });
      });
      runDroneToReturn(g2Pile2.id);
      expect(db.inventoryItem.id.find(g2ItemBefore.id)?.quantity).toBe(10);
      expect(
        latestSalvageReceipt(db.shipMiningNotice.shipId.find(shipId)?.message)
          ?.items?.[0],
      ).toMatchObject({
        definitionId: "iron-ore",
        units: 3,
        grade: 2,
        stacked: true,
        containerId: "crate-alpha",
      });

      // 3. Partial capacity: crate only has 1x1 cell left (mass/slot cap); pile has 2 distinct items.
      // Drone stores first item and leaves second intact in space with truthful partial receipt.
      for (const item of [
        ...db.inventoryItem.by_container.filter("crate-alpha"),
      ]) {
        db.inventoryItemMembership.itemId.delete(item.id);
        db.inventoryItem.id.delete(item.id);
      }
      const alphaContainer = db.inventoryContainer.id.find("crate-alpha")!;
      db.inventoryContainer.id.update({
        ...alphaContainer,
        width: 1,
        height: 1,
      });
      const partialPile = harness.withReducerTx(alice.auth, (ctx) => {
        const at = pose(ctx.db);
        const pile = spawnMiningPiece(ctx, {
          rockId: "rock-partial",
          materialId: "iron-ore",
          materialName: "Iron Ore",
          units: 4,
          grade: 1,
          systemId: at.systemId,
          x: at.x + 70,
          y: at.y,
          theme: "",
          ttlMicros: 600_000_000n,
        })!;
        ctx.db.inventoryItem.insert({
          id: "partial-second-item",
          characterId: "",
          definitionId: "copper-ore",
          containerId: pile.containerId,
          equipmentSlot: "",
          x: 1,
          y: 0,
          rotated: false,
          quantity: 6,
          grade: 1,
        });
        return pile;
      });
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.collectSalvageByDrone(ctx, {
          shipId,
          salvageId: partialPile.id,
        });
      });
      runDroneToReturn(partialPile.id);
      expect(db.shipSalvageDrone.salvageId.find(partialPile.id)).toBeNull();
      expect([
        ...db.inventoryItem.by_container.filter("crate-alpha"),
      ]).toHaveLength(1);
      // Remaining item preserved intact in space with zero loss!
      expect(db.salvageContainer.id.find(partialPile.id)).toBeTruthy();
      expect([
        ...db.inventoryItem.by_container.filter(partialPile.containerId),
      ]).toHaveLength(1);
      const partialReceipt = latestSalvageReceipt(
        db.shipMiningNotice.shipId.find(shipId)?.message,
      )!;
      expect(partialReceipt).toMatchObject({
        salvageId: partialPile.id,
        method: "drone",
        outcome: "partial",
        reason: "No space left. Empty a crate.",
        remainingItems: 1,
      });
      expect(partialReceipt.continuing).toBeUndefined();

      // 4. Mid-flight abort (out of range): pile preserved intact, failed abort receipt emitted.
      db.inventoryContainer.id.update({
        ...db.inventoryContainer.id.find("crate-alpha")!,
        width: 8,
        height: 4,
      });
      const abortPile = harness.withReducerTx(alice.auth, (ctx) => {
        const at = pose(ctx.db);
        return spawnMiningPiece(ctx, {
          rockId: "rock-abort",
          materialId: "iron-ore",
          materialName: "Iron Ore",
          units: 9,
          grade: 1,
          systemId: at.systemId,
          x: at.x + 80,
          y: at.y,
          theme: "",
          ttlMicros: 600_000_000n,
        })!;
      });
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.collectSalvageByDrone(ctx, {
          shipId,
          salvageId: abortPile.id,
        });
      });
      const originalPose = pose();
      harness.withReducerTx(alice.auth, (ctx) => {
        const movedX = originalPose.x + 6000;
        saveShipMotion(ctx.db, {
          ...originalPose,
          x: movedX,
          cellX: BigInt(spatialCell({ ...originalPose, x: movedX }).cellX),
        });
        stepShipSalvageDrones(ctx);
      });
      expect(db.shipSalvageDrone.salvageId.find(abortPile.id)).toBeNull();
      expect(
        [...db.inventoryItem.by_container.filter(abortPile.containerId)][0]
          ?.quantity,
      ).toBe(9);
      const abortReceipt = latestSalvageReceipt(
        db.shipMiningNotice.shipId.find(shipId)?.message,
      )!;
      expect(abortReceipt).toMatchObject({
        salvageId: abortPile.id,
        method: "drone",
        outcome: "failed",
        reason: "Moved out of drone bay range",
      });

      // Move ship back and verify simultaneous same-tick drone completions keep BOTH receipts.
      harness.withReducerTx(alice.auth, (ctx) => {
        saveShipMotion(ctx.db, originalPose);
      });
      const [simA, simB] = harness.withReducerTx(alice.auth, (ctx) => {
        const at = pose(ctx.db);
        return [
          spawnMiningPiece(ctx, {
            rockId: "rock-sim-a",
            materialId: "iron-ore",
            materialName: "Iron Ore",
            units: 4,
            grade: 1,
            systemId: at.systemId,
            x: at.x + 50,
            y: at.y,
            theme: "",
            ttlMicros: 600_000_000n,
          })!,
          spawnMiningPiece(ctx, {
            rockId: "rock-sim-b",
            materialId: "copper-ore",
            materialName: "Copper Ore",
            units: 5,
            grade: 1,
            systemId: at.systemId,
            x: at.x + 50,
            y: at.y + 5,
            theme: "",
            ttlMicros: 600_000_000n,
          })!,
        ];
      });
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.collectSalvageByDrone(ctx, { shipId, salvageId: simA.id });
        worldModule.collectSalvageByDrone(ctx, { shipId, salvageId: simB.id });
      });
      const dueBoth =
        db.shipSalvageDrone.salvageId.find(simA.id)!.returnMicros >
        db.shipSalvageDrone.salvageId.find(simB.id)!.returnMicros
          ? db.shipSalvageDrone.salvageId.find(simA.id)!.returnMicros
          : db.shipSalvageDrone.salvageId.find(simB.id)!.returnMicros;
      worldCtx.stepShipPowerTicks(
        1,
        dueBoth - harness.clock.now().microsSinceUnixEpoch + 50_000n,
      );
      harness.withReducerTx(worldCtx.operatorAuth, stepShipSalvageDrones);
      worldCtx.stepWorldTicks(1);
      const envelope = parseSalvageReceiptEnvelope(
        db.shipMiningNotice.shipId.find(shipId)?.message,
      )!;
      const bothIds = envelope.entries.slice(-2).map((e) => e.salvageId);
      expect(bothIds).toEqual(expect.arrayContaining([simA.id, simB.id]));
      expect(envelope.entries[envelope.entries.length - 1]!.id).not.toBe(
        envelope.entries[envelope.entries.length - 2]!.id,
      );

      // 5. Tractor beam parity: collects cleanly, deletes empty salvageContainer, emits method:"beam" receipt.
      const beamPile = harness.withReducerTx(alice.auth, (ctx) => {
        const at = pose(ctx.db);
        return spawnMiningPiece(ctx, {
          rockId: "rock-beam-receipt",
          materialId: "iron-ore",
          materialName: "Iron Ore",
          units: 6,
          grade: 3,
          systemId: at.systemId,
          x: at.x + 60,
          y: at.y,
          theme: "",
          ttlMicros: 600_000_000n,
        })!;
      });
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.collectSalvage(ctx, { shipId, salvageId: beamPile.id });
      });
      const beamRow = db.shipSalvageBeam.salvageId.find(beamPile.id)!;
      worldCtx.stepShipPowerTicks(
        1,
        beamRow.endMicros - harness.clock.now().microsSinceUnixEpoch + 50_000n,
      );
      harness.withReducerTx(worldCtx.operatorAuth, stepShipSalvageBeams);
      expect(db.salvageContainer.id.find(beamPile.id)).toBeNull();
      const beamReceipt = latestSalvageReceipt(
        db.shipMiningNotice.shipId.find(shipId)?.message,
      )!;
      expect(beamReceipt).toMatchObject({
        shipId,
        salvageId: beamPile.id,
        method: "beam",
        outcome: "success",
        title: "Salvage stored",
      });
      expect(beamReceipt.items?.[0]).toMatchObject({
        definitionId: "iron-ore",
        units: 6,
        grade: 3,
        containerId: "crate-alpha",
      });

      // 6. Unauthorized guest aboard cannot read private salvage receipt.
      const guest = worldCtx.connectDevPlayer("guest-no-cargo");
      const { shipId: guestShipId } = worldCtx.enterPlayer(guest, "Guest");
      const guestChar = [...db.character.iter()].find(
        (c) => c.shipId === guestShipId,
      )!;
      db.character.id.update({ ...guestChar, shipId });
      expect(
        worldModule.ownShipMiningNotice(harness.viewContext(guest.auth)),
      ).toEqual([]);
      db.character.id.update({ ...guestChar, shipId: guestShipId });
    },
  );

  test(
    "combat destruction emits a single private abort receipt for mid-flight loss, keeps salvage recoverable, and never fails after handoff or during empty return (#3174)",
    { timeout: 60_000 },
    () => {
      const worldCtx = createWorldTestContext();
      const { harness } = worldCtx;
      const { db } = harness;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice0 = worldCtx.connectDevPlayer("alice-combat-receipt");
      const { shipId } = worldCtx.enterPlayer(alice0, "Alice");
      worldCtx.stepWorldTicks(2);
      const { session: alice } = worldCtx.upgradeBastionToRepairBay(
        alice0,
        shipId,
        "combat-receipt-bay",
      );
      worldCtx.stepWorldTicks(2);
      seat(harness, shipId, alice);

      for (const crate of [...db.shipCargoContainer.by_ship.filter(shipId)]) {
        for (const item of [
          ...db.inventoryItem.by_container.filter(crate.id),
        ]) {
          db.inventoryItemMembership.itemId.delete(item.id);
          db.inventoryItem.id.delete(item.id);
        }
        db.shipCargoContainer.id.delete(crate.id);
        db.inventoryContainerScope.containerId.delete(crate.id);
        db.inventoryContainer.id.delete(crate.id);
      }
      addGridCrate(db, shipId, "crate-combat");

      const bob = worldCtx.connectDevPlayer("bob-combat-shooter");
      const { shipId: enemyShipId } = worldCtx.enterPlayer(bob, "Bob");
      worldCtx.stepWorldTicks(2);
      seat(harness, enemyShipId, bob);

      const alicePose = (source = db) =>
        source.shipWorldMotion.shipId.find(shipId)!;
      const bobPose = (source = db) =>
        source.shipWorldMotion.shipId.find(enemyShipId)!;
      const runTx = <T>(
        auth: TestSession["auth"],
        act: (
          ctx: Parameters<Parameters<typeof harness.withReducerTx>[1]>[0],
        ) => T,
      ): T => {
        let caught: unknown;
        try {
          return harness.withReducerTx(auth, (ctx) => {
            try {
              return act(ctx);
            } catch (err) {
              caught = err;
              throw err;
            }
          });
        } catch (err) {
          throw caught ?? err;
        }
      };

      // Park Bob far away first so enemyNearSalvage never blocks Alice's dispatch.
      runTx(worldCtx.operatorAuth, (ctx) => {
        const bp0 = bobPose(ctx.db);
        const ap0 = alicePose(ctx.db);
        const fx = ap0.x - 5000;
        const fy = ap0.y;
        saveShipMotion(ctx.db, {
          ...bp0,
          systemId: ap0.systemId,
          x: fx,
          y: fy,
          vx: 0,
          vy: 0,
          heading: 0,
          omega: 0,
          cellX: BigInt(spatialCell({ ...bp0, x: fx, y: fy }).cellX),
          cellY: BigInt(spatialCell({ ...bp0, x: fx, y: fy }).cellY),
        });
      });
      worldCtx.stepWorldTicks(2);

      // 1. Real combat weapon shot (`fireShipMountAt`) hits Alice's mid-flight drone:
      // single private abort receipt to Alice, 0 to attacker Bob, source salvage intact & recoverable!
      const shotPile = runTx(alice.auth, (ctx) => {
        const at = alicePose(ctx.db);
        return spawnMiningPiece(ctx, {
          rockId: "rock-combat-shot",
          materialId: "iron-ore",
          materialName: "Iron Ore",
          units: 9,
          grade: 2,
          systemId: at.systemId,
          x: at.x + 90,
          y: at.y,
          theme: "",
          ttlMicros: 600_000_000n,
        })!;
      });
      runTx(alice.auth, (ctx) => {
        worldModule.collectSalvageByDrone(ctx, {
          shipId,
          salvageId: shotPile.id,
        });
      });
      const shotJob = db.shipSalvageDrone.salvageId.find(shotPile.id)!;
      worldCtx.stepShipPowerTicks(
        1,
        shotJob.arriveMicros +
          100_000n -
          harness.clock.now().microsSinceUnixEpoch,
      );
      // Park Bob due south of the pile with Bob's `pd` turret aligned directly on targetX
      // (aimWorld === 0, clear of Alice's hull 90 m west) and fire real `pd` mount at the drone.
      const bobBinding = shipPrefabBinding(db, enemyShipId)!;
      const pdArc = prefabMountArcs(bobBinding.doc, bobBinding.catalog).find(
        (m) => m.mount === "pd",
      )!;
      const pdOrigin = mountOrigin(bobBinding.doc, pdArc);
      const bp = bobPose();
      const targetX = shotJob.targetX;
      const targetY = shotJob.targetY;
      runTx(worldCtx.operatorAuth, (ctx) => {
        const nx = targetX - pdOrigin[0];
        const ny = targetY - 90;
        saveShipMotion(ctx.db, {
          ...bp,
          systemId: shotJob.systemId,
          x: nx,
          y: ny,
          vx: 0,
          vy: 0,
          heading: 0,
          omega: 0,
          cellX: BigInt(spatialCell({ ...bp, x: nx, y: ny }).cellX),
          cellY: BigInt(spatialCell({ ...bp, x: nx, y: ny }).cellY),
        });
      });
      worldCtx.stepWorldTicks(2);
      const bobAt = bobPose();
      // Compute exact world bearing from Bob's `pd` roof turret to Alice's drone at the pile.
      const [originX, originY] = shipToWorld(bobAt, pdOrigin);
      const aimWorld = Math.atan2(targetX - originX, targetY - originY);
      const localHeading = aimWorld - bobAt.heading;
      runTx(bob.auth, (ctx) => {
        worldModule.fireShipMountAt(ctx, {
          shipId: enemyShipId,
          mountId: "pd",
          localHeading,
          operationId: "combat-shoot-salvage-drone",
        });
      });

      // Drone destroyed, source salvage remains intact in space, single private receipt to Alice!
      expect(db.shipSalvageDrone.salvageId.find(shotPile.id)).toBeNull();
      expect(db.salvageContainer.id.find(shotPile.id)).toMatchObject({
        id: shotPile.id,
        shipId: "",
      });
      expect([
        ...db.inventoryItem.by_container.filter(shotPile.containerId),
      ]).toHaveLength(1);
      expect(
        [...db.inventoryItem.by_container.filter(shotPile.containerId)][0]
          ?.quantity,
      ).toBe(9);

      const aliceNotices = worldModule.ownShipMiningNotice(
        harness.viewContext(alice.auth),
      );
      expect(aliceNotices).toHaveLength(1);
      const combatEnvelope = parseSalvageReceiptEnvelope(
        aliceNotices[0]!.message,
      )!;
      expect(combatEnvelope.entries).toHaveLength(1);
      expect(combatEnvelope.entries[0]).toMatchObject({
        shipId,
        salvageId: shotPile.id,
        method: "drone",
        outcome: "failed",
        reason: "Salvage drone destroyed in combat",
      });
      // Attacker Bob sees zero salvage receipts.
      expect(
        worldModule.ownShipMiningNotice(harness.viewContext(bob.auth)),
      ).toEqual([]);

      // Duplicate destroy call is a strict no-op (never emits a second receipt).
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        expect(destroyHitShipSalvageDrone(ctx, shotPile.id)).toBe(false);
      });
      expect(
        parseSalvageReceiptEnvelope(
          db.shipMiningNotice.shipId.find(shipId)?.message,
        )!.entries,
      ).toHaveLength(1);

      // Source salvage is still recoverable: move Bob away, send a replacement drone, and verify full transfer.
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        saveShipMotion(ctx.db, {
          ...bobAt,
          x: bobAt.x - 5000,
          cellX: BigInt(spatialCell({ ...bobAt, x: bobAt.x - 5000 }).cellX),
        });
      });
      worldCtx.stepWorldTicks(1);
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.collectSalvageByDrone(ctx, {
          shipId,
          salvageId: shotPile.id,
        });
      });
      const recoveryJob = db.shipSalvageDrone.salvageId.find(shotPile.id)!;
      worldCtx.stepShipPowerTicks(
        1,
        recoveryJob.returnMicros -
          harness.clock.now().microsSinceUnixEpoch +
          50_000n,
      );
      harness.withReducerTx(worldCtx.operatorAuth, stepShipSalvageDrones);
      worldCtx.stepWorldTicks(1);
      expect(db.salvageContainer.id.find(shotPile.id)).toBeNull();
      expect([
        ...db.inventoryItem.by_container.filter("crate-combat"),
      ]).toHaveLength(1);
      expect(
        [...db.inventoryItem.by_container.filter("crate-combat")][0],
      ).toMatchObject({
        definitionId: "iron-ore",
        quantity: 9,
        grade: 2,
      });
      expect(
        latestSalvageReceipt(db.shipMiningNotice.shipId.find(shipId)?.message),
      ).toMatchObject({
        salvageId: shotPile.id,
        outcome: "success",
        title: "Salvage stored",
      });

      // 2. After cargo handoff (staged `floor:<id>` intake) OR released remote intake (`droneReleased: true`):
      // destroying the drone deletes ONLY the drone, preserves the staged load intact, and emits NO failure receipt!
      const stagedPile = harness.withReducerTx(alice.auth, (ctx) => {
        const at = alicePose(ctx.db);
        return spawnMiningPiece(ctx, {
          rockId: "rock-staged-handoff",
          materialId: "copper-ore",
          materialName: "Copper Ore",
          units: 8,
          grade: 1,
          systemId: at.systemId,
          x: at.x + 60,
          y: at.y,
          theme: "",
          ttlMicros: 600_000_000n,
        })!;
      });
      const deckId = db.gameShipAccess.shipId.find(shipId)!.deckId;
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.collectSalvageByDrone(ctx, {
          shipId,
          salvageId: stagedPile.id,
        });
      });
      const nowMicros = harness.clock.now().microsSinceUnixEpoch;
      const stagedId = harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        const id = stageParcel(ctx, stagedPile.id, shipId, deckId, [14, 2]);
        ctx.db.salvageIntake.insert({
          salvageId: id,
          shipId,
          doorId: "d-cargo-s",
          characterId: ctx.db.shipSalvageDrone.salvageId.find(stagedPile.id)!
            .characterId,
          revision: ctx.db.constructionInstance.id.find(shipId)!.revision,
          path: JSON.stringify({
            shipId,
            mountId: "repair",
            kind: "drone",
            doorId: "d-cargo-s",
            phase: "inside",
            points: [{ x: 14, y: 2, h: 0, s: 0 }],
          }),
          transfer: JSON.stringify({ controllerId: "ctrl", way: [] }),
          startMicros: nowMicros,
          endMicros: nowMicros,
          notice: "",
        });
        return id;
      });
      const entriesBeforeStagedHit = parseSalvageReceiptEnvelope(
        db.shipMiningNotice.shipId.find(shipId)?.message,
      )!.entries.length;
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        expect(destroyHitShipSalvageDrone(ctx, stagedPile.id)).toBe(true);
      });
      expect(db.shipSalvageDrone.salvageId.find(stagedPile.id)).toBeNull();
      // Staged floor load and intake row survive untouched!
      expect(db.salvageIntake.salvageId.find(stagedId)).toBeTruthy();
      expect(db.salvageContainer.id.find(stagedId)?.shipId).toBe(shipId);
      // Zero failure receipt emitted!
      expect(
        parseSalvageReceiptEnvelope(
          db.shipMiningNotice.shipId.find(shipId)?.message,
        )!.entries,
      ).toHaveLength(entriesBeforeStagedHit);

      // 3. Remote released non-floor load (`transfer.droneReleased: true`, #3219 pattern):
      // destroying the empty returning drone MUST NOT call `releaseIntake` or emit any failure receipt!
      const releasedPile = harness.withReducerTx(alice.auth, (ctx) => {
        const at = alicePose(ctx.db);
        return spawnMiningPiece(ctx, {
          rockId: "rock-released-remote",
          materialId: "water-ice",
          materialName: "Water ice",
          units: 5,
          grade: 1,
          systemId: at.systemId,
          x: at.x + 65,
          y: at.y,
          theme: "",
          ttlMicros: 600_000_000n,
        })!;
      });
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.collectSalvageByDrone(ctx, {
          shipId,
          salvageId: releasedPile.id,
        });
      });
      const releasedJob = db.shipSalvageDrone.salvageId.find(releasedPile.id)!;
      db.salvageIntake.insert({
        salvageId: releasedPile.id,
        shipId,
        doorId: "d-cargo-s",
        characterId: releasedJob.characterId,
        revision: db.constructionInstance.id.find(shipId)!.revision,
        path: JSON.stringify({
          shipId,
          mountId: releasedJob.mountId,
          kind: "drone",
          doorId: "d-cargo-s",
          phase: "inside",
          points: [{ x: 14, y: 2, h: 0.45, s: 0 }],
        }),
        transfer: JSON.stringify({
          controllerId: "ctrl",
          way: [],
          droneReleased: true,
          tripCap: 1,
        }),
        startMicros: nowMicros,
        endMicros: nowMicros,
        notice: "",
      });
      harness.withReducerTx(worldCtx.operatorAuth, (ctx) => {
        expect(destroyHitShipSalvageDrone(ctx, releasedPile.id)).toBe(true);
      });
      expect(db.shipSalvageDrone.salvageId.find(releasedPile.id)).toBeNull();
      // Released intake row survives completely intact (NOT dropped by releaseIntake)!
      expect(db.salvageIntake.salvageId.find(releasedPile.id)).toBeTruthy();
      expect(
        parseSalvageReceiptEnvelope(
          db.shipMiningNotice.shipId.find(shipId)?.message,
        )!.entries,
      ).toHaveLength(entriesBeforeStagedHit);
    },
  );
});
