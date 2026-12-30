import { describe, expect, test } from "vitest";
import {
  DEFAULT_FIELD_RESPAWN_SECONDS,
  newAsteroidField,
  newSystemMap,
  type AsteroidField,
} from "@sidereal/content/system-map";
import { EXPERIENCE } from "@sidereal/content/progression";
import { uniqueModel } from "@sidereal/content/roll-models";
import { fieldRocksInCell } from "@sidereal/sim/asteroid-fields";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import {
  clearCompiledFieldCache,
  nearbyFieldRocksForMover,
  resolveProceduralFieldRock,
  stepFieldRespawns,
} from "./asteroid-fields";
import { saveCharacter } from "./character-place";
import * as worldModule from "./index";
import { stepMiningContactCollect, stepShipMiningBeams } from "./mining";
import { bindBought } from "./item-binding";
import { gridCorner } from "./grid-storage-test-fixture";
import { createWorldTestContext } from "./module-test-harness";
import { FED_BASTION_PIN, SHIP_PLAN_PINS } from "./prefab-ship-pins";
import { stepSalvageDoors, deliverFreight } from "./salvage-intake";
import { stepShipLogic } from "./ship-logic";
import { stepShipSalvageBeams } from "./ship-salvage-beam";
import { stepShipSalvageDrones } from "./ship-salvage-drone";
import { setSecret } from "./mining-test-field";
import { AMMO_MAGAZINE_KIND } from "@sidereal/sim/ship-ammo-store";
import { holdRefusal, spawnMiningPiece } from "./salvage";

const MULE_PIN = SHIP_PLAN_PINS.find((p) => p.prefabId === "ind.m.mule-plan")!;

function addCargoCrate(
  db: ReturnType<typeof createWorldTestContext>["harness"]["db"],
  shipId: string,
  id: string,
  width = 6,
  height = 6,
) {
  const deck = [...db.constructionDeck.iter()].find(
    (d) => d.instanceId === shipId,
  );
  const deckId = deck?.id ?? "deck-0";
  db.shipCargoContainer.insert({
    id,
    shipId,
    deckId,
    sizeClass: "cargo-crate-quarter",
    label: "Cargo Crate",
    ...gridCorner(db, shipId),
    baseZM: 0,
    quarterTurns: 0,
    revision: 1n,
    updatedMicros: 0n,
  });
  db.inventoryContainer.insert({
    id,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: "Cargo Crate",
    width,
    height,
    maxMassKg: 100_000,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId,
    localX: 0,
    localY: 0,
    carried: false,
  });
  const instanceRev = db.constructionInstance.id.find(shipId)?.revision ?? 1n;
  db.inventoryContainerScope.insert({
    containerId: id,
    rootContainerId: id,
    rootKind: "instance",
    rootCharacterId: "",
    instanceId: shipId,
    deckId,
    placedObjectId: `cargo:${id}`,
    instanceRevision: instanceRev,
    definitionRevision: "cargo-container:cargo-crate-quarter",
    accessX: 0,
    accessY: 0,
    accessZ: 0,
    lifecycle: "active",
    revision: 1n,
  });
}

function setSystemField(
  db: ReturnType<typeof createWorldTestContext>["harness"]["db"],
  systemId: string,
  field: AsteroidField,
) {
  clearCompiledFieldCache();
  const doc = newSystemMap(systemId);
  doc.radius = 50_000;
  doc.fields = [field];
  const existing = db.systemMapDefinition.id.find(systemId);
  const row = {
    id: systemId,
    revision: (existing?.revision ?? 0n) + 1n,
    documentJson: JSON.stringify(doc),
    updatedMicros: 1n,
    updatedBy: "test",
  };
  if (existing) db.systemMapDefinition.id.update(row);
  else db.systemMapDefinition.insert(row);
  return doc;
}

describe("asteroid mining loop (#1180, #1045)", () => {
  test(
    "mining laser cuts veins into floating pieces, collects by contact and tractor beam, reports cargo full, depletes for 3 days and relocates, and spawns finds once",
    { timeout: 30_000 },
    () => {
      const worldCtx = createWorldTestContext();
      const { harness } = worldCtx;
      worldCtx.configureStarterPrefab(MULE_PIN);

      const alice = worldCtx.connectDevPlayer("alice-miner");
      const { shipId } = worldCtx.enterPlayer(alice, "Alice");
      worldCtx.stepWorldTicks(2);
      // Without the crate it comes with: the hold of this test is a small one.
      for (const { id } of [
        ...harness.db.shipCargoContainer.by_ship.filter(shipId),
      ]) {
        harness.db.shipCargoContainer.id.delete(id);
        harness.db.inventoryContainerScope.containerId.delete(id);
        harness.db.inventoryContainer.id.delete(id);
      }

      // Seat Alice at the helm of Rinsey (2x mining-laser.md + 1x tractor-projector.md).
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
          operationId: "seat-miner",
        });
      });

      const pose = () => harness.db.shipWorldMotion.shipId.find(shipId)!;
      const moveShip = (x: number, y: number) => {
        const cur = pose();
        const cell = spatialCell({ x, y });
        harness.db.shipWorldMotion.shipId.update({
          ...cur,
          x,
          y,
          vx: 0,
          vy: 0,
          cellX: BigInt(cell.cellX),
          cellY: BigInt(cell.cellY),
        });
        harness.db.shipVicinity.shipId.delete(shipId);
        harness.db.shipCell.shipId.delete(shipId);
      };

      // Idle check: zero beams & zero ore chunks -> 0 work, 0 rows.
      harness.withReducerTx(alice.auth, (ctx) => {
        expect(stepShipMiningBeams(ctx)).toBe(0);
        expect(stepMiningContactCollect(ctx)).toBe(0);
      });
      expect([...harness.db.shipMiningBeam.iter()]).toHaveLength(0);
      expect([...harness.db.shipMiningNotice.iter()]).toHaveLength(0);

      // Author a procedural disc field around the ship's region with iron-ore + loot-crate + wreck finds.
      const startPose = pose();
      const field: AsteroidField = {
        ...newAsteroidField("mining-disc", startPose.x, startPose.y),
        procedural: true,
        shape: "disc",
        outerRadius: 1600,
        depth: 6,
        density: 70,
        edgeFalloff: 0.15,
        minRadius: 5,
        maxRadius: 12,
        seed: 4242,
        resources: [],
        materials: [
          {
            materialId: "iron-ore",
            chancePct: 100,
            richness: { small: 30, medium: 30, large: 30 },
          },
        ],
        finds: [
          {
            kind: "loot-crate",
            chancePct: 50,
            rarity: "rare",
            minLevel: 8,
            maxLevel: 12,
          },
          {
            kind: "wreck",
            chancePct: 100,
            rarity: "uncommon",
            minLevel: 5,
            maxLevel: 8,
          },
        ],
      };
      const doc = setSystemField(harness.db, startPose.systemId, field);

      // Find one rock with a loot-crate find and one rock with a wreck find.
      const baseCell = spatialCell(startPose);
      setSecret(harness.db);
      const cellRocks = [
        ...fieldRocksInCell(field, doc.bodies, baseCell.cellX, baseCell.cellY, {
          systemId: startPose.systemId,
        }),
        ...fieldRocksInCell(
          field,
          doc.bodies,
          baseCell.cellX + 1,
          baseCell.cellY,
          { systemId: startPose.systemId },
        ),
      ].map(
        ({ id }) =>
          resolveProceduralFieldRock(harness.db, startPose.systemId, id)!.rock,
      );
      const lootRock = cellRocks.find((r) => r.find?.kind === "loot-crate")!;
      const wreckRock = cellRocks.find(
        (r) => r.find?.kind === "wreck" && r.id !== lootRock.id,
      )!;
      expect(lootRock).toBeDefined();
      expect(wreckRock).toBeDefined();

      // Park within mining laser range of `lootRock`.
      moveShip(lootRock.x - lootRock.radius - 45, lootRock.y);

      // 1. Nearby vein view exposes visible vein look ("iron") and find indicator.
      const veinsView = worldModule.nearbyFieldRockVeins(
        harness.viewContext(alice.auth),
      );
      const shownVein = veinsView.find((v) => v.rockId === lootRock.id)!;
      expect(shownVein).toBeDefined();
      expect(shownVein.veinAppearance).toBe("iron");
      expect(shownVein.remainingUnits).toBeGreaterThan(0);
      expect(shownVein.hasFind).toBe(true);
      expect(shownVein.findClaimed).toBe(false);

      // Rocks stand still: while the ship flies on, their views do not read where it is (#616).
      const { systemId, x, y } = pose();
      harness.db.shipVicinity.insert({ shipId, systemId, x, y });
      const inFlight = () => {
        const ctx = harness.viewContext(alice.auth);
        return {
          ...ctx,
          db: Object.create(ctx.db, {
            shipWorldMotion: {
              value: {
                shipId: {
                  find() {
                    throw Error("reads the exact position");
                  },
                },
              },
            },
          }) as typeof ctx.db,
        };
      };
      expect(worldModule.nearbyFieldRockVeins(inFlight())).toEqual(veinsView);
      expect(worldModule.nearbyFieldAsteroids(inFlight())).toEqual(
        worldModule.nearbyFieldAsteroids(harness.viewContext(alice.auth)),
      );

      // 2. Start mining -> visible beam appears -> advancing clock cuts a floating ore_chunk piece!
      // One press starts both lasers of the ship, and one press stops them.
      const beams = () =>
        worldModule.visibleMiningBeams(harness.viewContext(alice.auth));
      const start = () =>
        harness.withReducerTx(alice.auth, (ctx) =>
          worldModule.startMiningRock(ctx, { shipId, rockId: lootRock.id }),
        );
      start();
      expect(beams()).toHaveLength(2);
      harness.withReducerTx(alice.auth, (ctx) =>
        worldModule.stopMiningRock(ctx, { shipId }),
      );
      expect(beams()).toHaveLength(0);
      start();
      expect(worldModule.visibleMiningBeams(inFlight())).toHaveLength(2);

      // Step forward past one cut duration (10 seconds) with fresh ship power.
      worldCtx.advanceMicros(10_000_000n);
      worldCtx.stepShipPowerTicks(1);
      harness.withReducerTx(alice.auth, (ctx) => {
        expect(stepShipMiningBeams(ctx)).toBeGreaterThanOrEqual(1);
      });

      const oreChunks = [...harness.db.salvageContainer.iter()].filter(
        (p) => p.kind === "ore_chunk",
      );
      expect(oreChunks.length).toBeGreaterThanOrEqual(1);
      const firstPiece = oreChunks[0]!;

      // Mining into `lootRock` also revealed its loot-crate find ONCE with real rolled items!
      const lootCrates = [...harness.db.salvageContainer.iter()].filter(
        (p) => p.kind === "loot_crate" && p.sourceId === lootRock.id,
      );
      expect(lootCrates).toHaveLength(1);
      const crateItems = [...harness.db.inventoryItem.iter()].filter(
        (i) => i.containerId === lootCrates[0]!.containerId,
      );
      expect(crateItems.length).toBeGreaterThan(0);
      for (const item of crateItems) {
        expect(uniqueModel(item.definitionId)).toBeUndefined();
        const roll = harness.db.itemRoll.itemId.find(item.id);
        expect(roll).toBeDefined();
        expect(roll!.quality).toBe("rare");
        expect(roll!.itemLevel).toBeGreaterThanOrEqual(8);
        expect(roll!.itemLevel).toBeLessThanOrEqual(12);
      }
      // Trying to reveal the same rock find again fails (nothing endless for free).
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.revealRockFind(ctx, { shipId, rockId: lootRock.id });
        }),
      ).toThrow("Already searched");

      // No general cargo space, even when the shell rack looks empty.
      const checkHold = () =>
        harness.withReducerTx(alice.auth, (ctx) =>
          holdRefusal(ctx, firstPiece, shipId),
        );
      expect(checkHold()).toBe("No crate on grid. Use Cargo manager.");
      addCargoCrate(harness.db, shipId, "crate-full", 1, 1);
      harness.db.inventoryContainerSlotPolicy.insert({
        containerId: "crate-full",
        instanceId: shipId,
        fixtureKind: AMMO_MAGAZINE_KIND,
        policyJson: "{}",
        revision: 1n,
      });
      expect(checkHold()).toBe("Ammo crates only. Add a cargo crate.");
      harness.db.inventoryContainerSlotPolicy.containerId.delete("crate-full");

      // 3. A full ordinary crate leaves the piece outside and explains why.
      harness.db.inventoryItem.insert({
        grade: 1,
        id: "blocker-full",
        characterId: "",
        containerId: "crate-full",
        definitionId: "iron-ingot",
        x: 0,
        y: 0,
        rotated: false,
        quantity: 20,
        equipmentSlot: "",
      });
      // Scheduled world tick runs with module/non-owner ctx.sender — contact collect must check
      // actor.owner (the pilot's identity), not ctx.sender.
      const schedulerAuth = worldCtx.connectDevPlayer("scheduler-tick").auth;
      moveShip(firstPiece.x + 2, firstPiece.y);
      harness.withReducerTx(schedulerAuth, (ctx) => {
        expect(stepMiningContactCollect(ctx)).toBe(0);
      });
      const noticesFull = worldModule.ownShipMiningNotice(
        harness.viewContext(alice.auth),
      );
      expect(noticesFull).toHaveLength(1);
      expect(noticesFull[0]!.message).toBe("No space left. Empty a crate.");
      expect(harness.db.salvageContainer.id.find(firstPiece.id)).toBeDefined();
      // Tractor beam also refuses when hold is full.
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.collectSalvage(ctx, {
            shipId,
            salvageId: firstPiece.id,
          });
        }),
      ).toThrow("No space left. Empty a crate.");

      // A bound crate and a full hold give different refusals. Keep one
      // notice without touching it again, even beyond the normal timeout.
      const boundId = "load:crate:bound";
      harness.withReducerTx(schedulerAuth, (ctx) => {
        ctx.db.salvageContainer.insert({
          ...firstPiece,
          id: boundId,
          kind: "loot_crate",
          containerId: "bound-box",
        });
        ctx.db.inventoryItem.insert({
          ...ctx.db.inventoryItem.id.find("blocker-full")!,
          id: "bound",
          containerId: "bound-box",
        });
        bindBought(ctx, "owner", "bound");
        expect(stepMiningContactCollect(ctx)).toBe(0);
      });
      const notice = () => harness.db.shipMiningNotice.shipId.find(shipId);
      const steady = notice();
      expect(steady).toBeTruthy();
      for (let i = 0; i < 20; i++) {
        worldCtx.advanceMicros(250_000n);
        harness.withReducerTx(schedulerAuth, (ctx) =>
          expect(stepMiningContactCollect(ctx)).toBe(0),
        );
        expect(notice()).toEqual(steady);
      }
      harness.db.salvageContainer.id.delete(boundId);
      harness.db.itemBinding.itemId.delete("bound");
      harness.db.inventoryItem.id.delete("bound");

      // 4. Contact pickup (no window): clear blocker & expand hold, step -> ore enters hold, piece vanishes, notice clears.
      harness.db.inventoryItem.id.delete("blocker-full");
      const holdRow = harness.db.inventoryContainer.id.find("crate-full")!;
      harness.db.inventoryContainer.id.update({
        ...holdRow,
        width: 6,
        height: 6,
      });
      harness.withReducerTx(schedulerAuth, (ctx) => {
        // Each laser has cut a piece, and they float side by side.
        expect(stepMiningContactCollect(ctx)).toBe(2);
      });
      expect(harness.db.salvageContainer.id.find(firstPiece.id)).toBeNull();
      expect(
        worldModule.ownShipMiningNotice(harness.viewContext(alice.auth)),
      ).toHaveLength(0);
      const oreInHold = () =>
        [...harness.db.inventoryItem.iter()]
          .filter(
            (i) =>
              i.containerId === "crate-full" && i.definitionId === "iron-ore",
          )
          .reduce((sum, i) => sum + i.quantity, 0);
      expect(oreInHold()).toBe(10);

      // 5. Cut remaining veins until `lootRock` empties -> collect second piece via ship tractor beam!
      moveShip(lootRock.x - lootRock.radius - 45, lootRock.y);
      for (let step = 0; step < 60; step++) {
        if (![...harness.db.shipMiningBeam.iter()].length) break;
        worldCtx.advanceMicros(10_000_000n);
        worldCtx.stepShipPowerTicks(1);
        harness.withReducerTx(alice.auth, (ctx) => {
          stepShipMiningBeams(ctx);
        });
      }
      // One command went through all of its pieces.
      expect([...harness.db.asteroidRockPiece.iter()]).toHaveLength(0);
      // Whoever steered is paid for the whole vein, once, and it counts towards a hull plan (#987). Each
      // of the two lasers rounds down.
      const [plan] = [...harness.db.characterHullPlan.iter()];
      const paid = JSON.parse(plan!.waysJson).mining,
        whole = Math.floor(shownVein.remainingUnits / EXPERIENCE.minedKg);
      expect(paid).toBeGreaterThanOrEqual(whole - 1);
      expect(paid).toBeLessThanOrEqual(whole);
      // Rock is now depleted: beams stopped, hidden from view & physics, cannot mine again.
      expect([...harness.db.shipMiningBeam.iter()]).toHaveLength(0);
      expect(
        resolveProceduralFieldRock(harness.db, startPose.systemId, lootRock.id),
      ).toBeUndefined();
      expect(
        worldModule
          .nearbyFieldAsteroids(harness.viewContext(alice.auth))
          .some((r) => r.id === lootRock.id),
      ).toBe(false);
      expect(
        nearbyFieldRocksForMover(harness.db, startPose.systemId, {
          id: shipId,
          x: lootRock.x,
          y: lootRock.y,
          nextX: lootRock.x,
          nextY: lootRock.y,
          boundRadius: 12,
        }).some((r) => r.id === lootRock.id),
      ).toBe(false);
      const refreshPilot = () => {
        worldCtx.stepWorldTicks(1);
        const compiled =
          harness.db.constructionFlightCompiled.shipId.find(shipId);
        expect({ status: compiled?.status, reason: compiled?.reason }).toEqual({
          status: "ready",
          reason: "",
        });
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.claimInputControl(ctx, {});
        });
      };
      refreshPilot();
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.startMiningRock(ctx, { shipId, rockId: lootRock.id });
        }),
      ).toThrow("Rock is no longer there");

      // Collect the remaining floating piece with the ship tractor projector!
      const nextPiece = [...harness.db.salvageContainer.iter()].find(
        (p) => p.kind === "ore_chunk",
      )!;
      expect(nextPiece).toBeDefined();
      const piece = () =>
        worldModule
          .visibleSalvageContainers(harness.viewContext(alice.auth))
          .find((p) => p.id === nextPiece.id);
      expect(piece()?.oreRock).toBe(lootRock.id);
      expect(piece()?.looseKg).toBeGreaterThan(0);
      const helm = harness.db.station.shipId.find(shipId)!;
      harness.db.station.id.update({ ...helm, occupantId: undefined });
      expect(piece()).toMatchObject({ oreRock: "", looseKg: 0 });
      harness.db.station.id.update(helm);
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.collectSalvage(ctx, { shipId, salvageId: nextPiece.id });
      });
      for (let i = 0; i < 60 && oreInHold() <= 10; i++) {
        worldCtx.advanceMicros(1_000_000n);
        worldCtx.stepShipPowerTicks(1);
        harness.withReducerTx(alice.auth, (ctx) => {
          stepSalvageDoors(ctx);
          stepShipLogic(ctx);
          stepShipSalvageBeams(ctx);
          deliverFreight(ctx, 24);
        });
      }
      expect(oreInHold()).toBeGreaterThan(10);

      // 6. Wreck find goes through scrap rules (`layScrap`) and only spawns once!
      moveShip(wreckRock.x - wreckRock.radius - 40, wreckRock.y);
      refreshPilot();
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.revealRockFind(ctx, { shipId, rockId: wreckRock.id });
      });
      const wreckPile = [...harness.db.salvageContainer.iter()].find(
        (p) => p.sourceId === wreckRock.id && p.sourceName === "Field wreck",
      )!;
      expect(wreckPile).toBeDefined();
      const wreckItems = [...harness.db.inventoryItem.iter()].filter(
        (i) => i.containerId === wreckPile.containerId,
      );
      expect(wreckItems.some((i) => i.definitionId === "alloy-sheet")).toBe(
        true,
      );
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.revealRockFind(ctx, { shipId, rockId: wreckRock.id });
        }),
      ).toThrow("Already searched");

      // 7. 3-day depletion & relocation: still gone after 1 day, back at a new spot after 3 days!
      const stateAfterDeplete = harness.db.asteroidRockState.rockId.find(
        lootRock.id,
      )!;
      expect(stateAfterDeplete.depleted).toBe(true);
      const oneDayLater = stateAfterDeplete.updatedMicros + 86_400_000_000n;
      expect(
        stepFieldRespawns(harness.db, startPose.systemId, oneDayLater),
      ).toBe(0);
      const threeDaysLater =
        stateAfterDeplete.updatedMicros +
        BigInt(DEFAULT_FIELD_RESPAWN_SECONDS) * 1_000_000n;
      expect(
        stepFieldRespawns(harness.db, startPose.systemId, threeDaysLater),
      ).toBe(1);

      const relocated = resolveProceduralFieldRock(
        harness.db,
        startPose.systemId,
        lootRock.id,
      )!;
      expect(relocated).toBeDefined();
      expect(
        Math.hypot(
          relocated.rock.x - lootRock.x,
          relocated.rock.y - lootRock.y,
        ),
      ).toBeGreaterThan(10);
      // Visible at its NEW relocated spot with fresh veins!
      moveShip(relocated.rock.x - relocated.rock.radius - 30, relocated.rock.y);
      expect(
        worldModule
          .nearbyFieldAsteroids(harness.viewContext(alice.auth))
          .some((r) => r.id === lootRock.id),
      ).toBe(true);
    },
  );

  test(
    "salvage drone bay collects floating mining pieces into ship cargo",
    { timeout: 30_000 },
    () => {
      const worldCtx = createWorldTestContext();
      const { harness } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const bob0 = worldCtx.connectDevPlayer("bob-drone-miner");
      const { shipId } = worldCtx.enterPlayer(bob0, "Bob");
      worldCtx.stepWorldTicks(2);
      const { session: bob } = worldCtx.upgradeBastionToRepairBay(
        bob0,
        shipId,
        "drone-ore-pickup",
      );
      worldCtx.stepWorldTicks(2);

      const st = harness.db.station.shipId.find(shipId)!;
      harness.withReducerTx(bob.auth, (ctx) => {
        worldModule.claimInputControl(ctx, {});
        const actor = [...ctx.db.character.iter()].find((c) =>
          c.owner.isEqual(ctx.sender),
        )!;
        saveCharacter(ctx, { ...actor, localX: st.localX, localY: st.localY });
      });
      const flight = [
        ...worldModule.ownAuthoredFlights(harness.viewContext(bob.auth)),
      ].find((row) => row.shipId === shipId)!;
      harness.withReducerTx(bob.auth, (ctx) => {
        worldModule.enterAuthoredPilot(ctx, {
          stationId: flight.stationId,
          expectedStationRevision: flight.stationRevision,
          operationId: "seat-bob-drone",
        });
      });

      for (const row of [
        ...harness.db.shipCargoContainer.by_ship.filter(shipId),
      ]) {
        harness.db.shipCargoContainer.id.delete(row.id);
        harness.db.inventoryContainerScope.containerId.delete(row.id);
        harness.db.inventoryContainer.id.delete(row.id);
      }
      addCargoCrate(harness.db, shipId, "bob-hold", 6, 6);
      const at = harness.db.shipWorldMotion.shipId.find(shipId)!;
      let pieceId = "";
      // Spawn a real floating ore_chunk 70 m away (within drone bay range).
      harness.withReducerTx(bob.auth, (ctx) => {
        const row = spawnMiningPiece(ctx, {
          rockId: "test-rock:1",
          materialId: "water-ice",
          materialName: "Water Ice",
          units: 5,
          systemId: at.systemId,
          x: at.x + 70,
          y: at.y,
          theme: "ice",
          ttlMicros: 30n * 60n * 1_000_000n,
        });
        pieceId = row!.id;
      });

      harness.withReducerTx(bob.auth, (ctx) => {
        worldModule.collectSalvageByDrone(ctx, { shipId, salvageId: pieceId });
      });
      const iceInHold = () =>
        [...harness.db.inventoryItem.iter()]
          .filter(
            (i) =>
              i.containerId === "bob-hold" && i.definitionId === "water-ice",
          )
          .reduce((sum, i) => sum + i.quantity, 0);
      // Step through outbound, gather, open cargo door cycle, inside delivery, open-door exit and over-hull bay return.
      for (let i = 0; i < 120; i++) {
        const job = harness.db.shipSalvageDrone.salvageId.find(pieceId);
        const route = harness.db.salvageIntake.salvageId.find(pieceId);
        if (!job && iceInHold() >= 5) break;
        const now = harness.clock.now().microsSinceUnixEpoch;
        let step = 1_000_000n;
        if (job && !job.returnPath && !route && job.departMicros > now) {
          step = job.departMicros - now + 100_000n;
        } else if (route && route.endMicros > now) {
          step = route.endMicros - now + 100_000n;
        } else if (job?.returnPath && job.returnEndMicros > now) {
          step = job.returnEndMicros - now + 100_000n;
        }
        worldCtx.advanceMicros(step);
        worldCtx.stepShipPowerTicks(1);
        harness.withReducerTx(bob.auth, (ctx) => {
          stepSalvageDoors(ctx);
          stepShipLogic(ctx);
          stepShipSalvageDrones(ctx);
          deliverFreight(ctx, 24);
        });
      }
      expect(iceInHold()).toBe(5);
      expect(harness.db.shipSalvageDrone.salvageId.find(pieceId)).toBeNull();
    },
  );
});
