import { describe, expect, test } from "vitest";
import { castEvaHullBeam } from "@sidereal/sim/eva";
import { SHIELD_SECTORS, shieldSectorOf } from "@sidereal/sim/combat-damage";
import { VOXEL_SIZE_M } from "@sidereal/sim/ship-voxel-damage";
import * as worldModule from "./index";
import { applyShipStrike } from "./ship-strike";
import { applyShipVoxelDamage } from "./ship-voxel-damage";
import { noteMountRepair, pieceShed } from "./scrap";
import { shipPrefabBinding } from "./ship-logic";
import { FED_BASTION_PIN, FED_WREN_PIN } from "./prefab-ship-pins";
import {
  createWorldTestContext,
  type WorldHarness,
} from "./module-test-harness";

function snapshotShieldTables(harness: WorldHarness, shipId: string) {
  const sectors = [...harness.db.shieldSector.by_ship.filter(shipId)]
    .map((r) => ({ ...r }))
    .sort((a, b) => a.sector - b.sector);
  const impacts = [...harness.db.shieldImpact.by_ship.filter(shipId)]
    .map((r) => ({ ...r }))
    .sort((a, b) => a.sector - b.sector);
  const ops = [...harness.db.shipOperatorOperation.iter()]
    .map((r) => ({ ...r }))
    .sort((a, b) => a.operationId.localeCompare(b.operationId));
  return { sectors, impacts, ops };
}

function snapshotVoxelTables(harness: WorldHarness, shipId: string) {
  const damage = [...harness.db.shipVoxelDamage.by_ship.filter(shipId)]
    .map((r) => ({ ...r }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const receipts = [...harness.db.shipVoxelRepairReceipt.iter()]
    .map((r) => ({ ...r }))
    .sort((a, b) => a.operationId.localeCompare(b.operationId));
  return { damage, receipts };
}

describe("production world module: combat shields, hull damage, and repair transactions", () => {
  test(
    "charges Bastion shields, absorbs combat pulses, enforces recharge delay, and rolls back invalid/unauthorized pulses",
    { timeout: 20_000 },
    () => {
      const worldCtx = createWorldTestContext();
      const { harness, operatorAuth } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice = worldCtx.connectDevPlayer("alice-shield-combat");
      const bob = worldCtx.connectDevPlayer("bob-shield-combat");
      const { characterId: aliceId, shipId } = worldCtx.enterPlayer(
        alice,
        "Alice",
      );
      const { shipId: bobShipId } = worldCtx.enterPlayer(bob, "Bob");

      // Boot real power grid & shield generators through scheduled stepWorld + deterministic power ticks
      worldCtx.stepWorldTicks(2);
      worldCtx.stepShipPowerTicks(40);

      const sector0Key = `${shipId}|0`;
      const chargedBank = harness.db.shieldSector.key.find(sector0Key)!;
      expect(chargedBank).toBeDefined();
      expect(chargedBank.powered).toBe(true);
      expect(chargedBank.capacityHp).toBeGreaterThan(0);
      expect(chargedBank.chargeHp).toBeGreaterThan(0);

      // Filtered public view exposes Alice's shield sectors only to Alice, never Bob
      const aliceShields = worldModule.ownShipShields(
        harness.viewContext(alice.auth),
      );
      expect(aliceShields).toHaveLength(SHIELD_SECTORS);
      expect(aliceShields.every((s) => s.shipId === shipId)).toBe(true);
      const bobShields = worldModule.ownShipShields(
        harness.viewContext(bob.auth),
      );
      expect(bobShields.some((s) => s.shipId === shipId)).toBe(false);
      expect(bobShields.every((s) => s.shipId === bobShipId)).toBe(true);

      const beforeDenials = snapshotShieldTables(harness, shipId);

      // 1. Non-operator cannot fire shield range pulses -> rejected & rolled back
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.operatorShieldRangePulse(ctx, {
            operationId: "alice-illegal-pulse",
            characterId: aliceId,
            shipId,
            sector: 0,
            weapons: ["autocannon.md"],
            compare: false,
          });
        }),
      ).toThrow(/operator/i);
      expect(snapshotShieldTables(harness, shipId)).toEqual(beforeDenials);

      // 2. Invalid sector index -> rejected & rolled back
      expect(() =>
        harness.withReducerTx(operatorAuth, (ctx) => {
          worldModule.operatorShieldRangePulse(ctx, {
            operationId: "op-invalid-sector",
            characterId: aliceId,
            shipId,
            sector: 99,
            weapons: ["autocannon.md"],
            compare: false,
          });
        }),
      ).toThrow(/Shield sector must be/);
      expect(snapshotShieldTables(harness, shipId)).toEqual(beforeDenials);

      // 3. Unknown weapon spec -> rejected & rolled back
      expect(() =>
        harness.withReducerTx(operatorAuth, (ctx) => {
          worldModule.operatorShieldRangePulse(ctx, {
            operationId: "op-unknown-weapon",
            characterId: aliceId,
            shipId,
            sector: 0,
            weapons: ["nonexistent-beam.xl"],
            compare: false,
          });
        }),
      ).toThrow(/Unknown ship weapon/);
      expect(snapshotShieldTables(harness, shipId)).toEqual(beforeDenials);

      // 4. Compare-mode pulse evaluates live damage rules without permanently draining the bank
      harness.withReducerTx(operatorAuth, (ctx) => {
        worldModule.operatorShieldRangePulse(ctx, {
          operationId: "op-shield-compare-1",
          characterId: aliceId,
          shipId,
          sector: 0,
          weapons: ["autocannon.md", "laser-cannon.md", "missile-pod.md:emp"],
          compare: true,
        });
      });
      expect(harness.db.shieldSector.key.find(sector0Key)!.chargeHp).toBe(
        chargedBank.chargeHp,
      );
      const compareSummary = JSON.parse(
        harness.db.shipOperatorOperation.operationId.find(
          "op-shield-compare-1",
        )!.summaryJson,
      );
      expect(compareSummary.pulses).toHaveLength(3);
      expect(
        compareSummary.pulses.every(
          (p: { beforeHp: number; drainedHp: number }) =>
            p.beforeHp === chargedBank.chargeHp && p.drainedHp > 0,
        ),
      ).toBe(true);

      // 5. Non-compare combat pulse drains private shieldSector, sets recharge delay, and records shieldImpact
      const chargeBeforeHit =
        harness.db.shieldSector.key.find(sector0Key)!.chargeHp;
      const hitMicros = harness.clock.now().microsSinceUnixEpoch;
      harness.withReducerTx(operatorAuth, (ctx) => {
        worldModule.operatorShieldRangePulse(ctx, {
          operationId: "op-shield-live-hit-1",
          characterId: aliceId,
          shipId,
          sector: 0,
          weapons: ["autocannon.md"],
          compare: false,
        });
      });

      const liveSummary = JSON.parse(
        harness.db.shipOperatorOperation.operationId.find(
          "op-shield-live-hit-1",
        )!.summaryJson,
      );
      const bankAfterHit = harness.db.shieldSector.key.find(sector0Key)!;
      expect(bankAfterHit.chargeHp).toBeCloseTo(
        chargeBeforeHit - liveSummary.pulses[0].drainedHp,
        6,
      );
      expect(bankAfterHit.chargeHp).toBeLessThan(chargeBeforeHit);
      expect(bankAfterHit.rechargeAtMicros).toBe(
        hitMicros + bankAfterHit.delayMicros,
      );

      // The next world step tells of it.
      const impactRow = harness.db.shieldImpactDue.key.find(sector0Key)!;
      expect(impactRow).toBeDefined();
      expect(impactRow.absorbed).toBeGreaterThan(0);
      expect(impactRow.offsetM).toBeGreaterThan(0);

      // 6. Deterministic recharge delay: stepping inside delayMicros must NOT regenerate charge
      worldCtx.stepShipPowerTicks(10);
      expect(harness.db.shieldSector.key.find(sector0Key)!.chargeHp).toBe(
        bankAfterHit.chargeHp,
      );

      // Advance past delayMicros and step -> shield deterministically begins recharging
      worldCtx.advanceMicros(bankAfterHit.delayMicros);
      worldCtx.stepShipPowerTicks(10);
      expect(
        harness.db.shieldSector.key.find(sector0Key)!.chargeHp,
      ).toBeGreaterThan(bankAfterHit.chargeHp);
    },
  );

  test(
    "overflows combat strike from shields into private hull voxels and enforces manual repair CAS, reach, auth, and rollback",
    { timeout: 20_000 },
    () => {
      const worldCtx = createWorldTestContext();
      const { harness, operatorAuth } = worldCtx;
      worldCtx.configureStarterPrefab(FED_BASTION_PIN);

      const alice = worldCtx.connectDevPlayer("alice-hull-repair");
      const bob = worldCtx.connectDevPlayer("bob-hull-repair");
      const { characterId: aliceId, shipId: victimShipId } =
        worldCtx.enterPlayer(alice, "Alice");
      const { shipId: attackerShipId } = worldCtx.enterPlayer(bob, "Bob");

      // Charge victim shields slightly so a heavy strike drains the shield and overflows into hull voxels
      worldCtx.stepWorldTicks(2);
      worldCtx.stepShipPowerTicks(5);

      const binding = shipPrefabBinding(harness.db, victimShipId)!;
      expect(binding).toBeDefined();
      const outward: [number, number] = [0, 1];
      const reach = binding.eva.radiusM + 5;
      const contact = castEvaHullBeam(
        binding.eva,
        { x: 0, y: 0, heading: 0 },
        [outward[0] * reach, outward[1] * reach],
        Math.atan2(-outward[0], -outward[1]),
        reach,
      )?.point;
      expect(contact).toBeDefined();
      const hitSector = shieldSectorOf(contact!);
      const bankBefore = harness.db.shieldSector.key.find(
        `${victimShipId}|${hitSector}`,
      )!;
      expect(bankBefore.chargeHp).toBeGreaterThan(0);

      // Execute real production applyShipStrike inside a real WASM transaction
      let strikeResult: ReturnType<typeof applyShipStrike> | undefined;
      harness.withReducerTx(operatorAuth, (ctx) => {
        strikeResult = applyShipStrike(
          ctx,
          attackerShipId,
          victimShipId,
          contact!,
          bankBefore.chargeHp * 3 + 250,
          "kinetic",
          "combat-strike-overflow-1",
          outward,
        );
      });
      expect(typeof strikeResult).toBe("object");
      const strikeOutcome = strikeResult as {
        damage: number;
        structural: number;
        cell?: string;
      };
      expect(strikeOutcome.structural).toBeGreaterThan(0);
      expect(strikeOutcome.cell).toBeTruthy();

      // Verify shield drained to 0, shieldImpact recorded, hull voxel damaged, and attacker recorded in shipDefense
      expect(
        harness.db.shieldSector.key.find(`${victimShipId}|${hitSector}`)!
          .chargeHp,
      ).toBe(0);
      expect(
        harness.db.shieldImpact.key.find(`${victimShipId}|${hitSector}`),
      ).toBeDefined();
      const struckVoxel = harness.db.shipVoxelDamage.id.find(
        strikeOutcome.cell!,
      )!;
      expect(struckVoxel).toBeDefined();
      expect(struckVoxel.integrity).toBeLessThan(1);
      expect(struckVoxel.revision).toBe(1n);
      expect(harness.db.shipDefense.shipId.find(victimShipId)?.attacker).toBe(
        attackerShipId,
      );

      // Filtered public view exposes hull damage only to Alice (owner), never Bob
      expect(
        worldModule
          .ownShipVoxelDamage(harness.viewContext(alice.auth))
          .some((r) => r.id === struckVoxel.id),
      ).toBe(true);
      expect(
        worldModule
          .ownShipVoxelDamage(harness.viewContext(bob.auth))
          .some((r) => r.id === struckVoxel.id),
      ).toBe(false);

      // Apply a damaged hull voxel within 4.0 m of Alice's standing position so we can verify manual repairShipVoxel
      const actor = harness.db.character.id.find(aliceId)!;
      let nearCellId = "";
      harness.withReducerTx(operatorAuth, (ctx) => {
        const applied = applyShipVoxelDamage(ctx, victimShipId, {
          deckIndex: 0,
          x: actor.localX + 0.5,
          y: actor.localY,
          z: 0.5,
          radiusM: VOXEL_SIZE_M / 2,
          damage: 0.6,
          maxCells: 1,
        });
        expect(applied.affectedCount).toBe(1);
        const cell = applied.cells[0];
        nearCellId = `${victimShipId}:${cell.deckIndex}:${cell.vx}:${cell.vy}:${cell.vz}`;
      });
      const nearRow = harness.db.shipVoxelDamage.id.find(nearCellId)!;
      expect(nearRow).toBeDefined();
      expect(nearRow.integrity).toBeCloseTo(0.4, 6);

      const beforeRepairDenials = snapshotVoxelTables(harness, victimShipId);

      // 1. Unauthorized non-owner Bob attempting repairShipVoxel -> rejected & rolled back
      expect(() =>
        harness.withReducerTx(bob.auth, (ctx) => {
          worldModule.repairShipVoxel(ctx, {
            shipId: victimShipId,
            deckIndex: nearRow.deckIndex,
            vx: nearRow.vx,
            vy: nearRow.vy,
            vz: nearRow.vz,
            amount: 0.2,
            expectedRevision: nearRow.revision,
            operationId: "bob-unauthorized-repair",
          });
        }),
      ).toThrow(/ownership or occupancy required/i);
      expect(snapshotVoxelTables(harness, victimShipId)).toEqual(
        beforeRepairDenials,
      );

      // 2. Out-of-reach voxel (> 4.0 m from Alice) -> rejected & rolled back
      const farDist = Math.hypot(
        struckVoxel.vx * VOXEL_SIZE_M - actor.localX,
        struckVoxel.vy * VOXEL_SIZE_M - actor.localY,
      );
      if (farDist > 4.2) {
        expect(() =>
          harness.withReducerTx(alice.auth, (ctx) => {
            worldModule.repairShipVoxel(ctx, {
              shipId: victimShipId,
              deckIndex: struckVoxel.deckIndex,
              vx: struckVoxel.vx,
              vy: struckVoxel.vy,
              vz: struckVoxel.vz,
              amount: 0.25,
              expectedRevision: struckVoxel.revision,
              operationId: "alice-out-of-reach-repair",
            });
          }),
        ).toThrow(/Move within 4\.0 m/);
        expect(snapshotVoxelTables(harness, victimShipId)).toEqual(
          beforeRepairDenials,
        );
      }

      // Give Alice carried patch kits for manual hull repairs.
      const alicePack = [
        ...harness.db.inventoryContainer.by_character.filter(aliceId),
      ].find((c) => c.kind === "grid" && c.carried);
      if (alicePack) {
        harness.db.inventoryItem.insert({
          grade: 1,
          id: "alice-test-patch-kits",
          characterId: aliceId,
          definitionId: "patch-kit",
          containerId: alicePack.id,
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          quantity: 4,
        });
      } else {
        harness.db.inventoryContainer.insert({
          id: "alice-test-pack",
          characterId: aliceId,
          parentItemId: "",
          kind: "grid",
          name: "Pack",
          width: 4,
          height: 4,
          maxMassKg: 40,
          capacityLitres: 0,
          amountLitres: 0,
          liquidType: "",
          shipId: "",
          localX: 0,
          localY: 0,
          carried: true,
        });
        harness.db.inventoryItem.insert({
          grade: 1,
          id: "alice-test-patch-kits",
          characterId: aliceId,
          definitionId: "patch-kit",
          containerId: "alice-test-pack",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          quantity: 4,
        });
      }

      // 3. Partial manual repair succeeds, bumps revision 1n -> 2n, and records private receipt
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.repairShipVoxel(ctx, {
          shipId: victimShipId,
          deckIndex: nearRow.deckIndex,
          vx: nearRow.vx,
          vy: nearRow.vy,
          vz: nearRow.vz,
          amount: 0.25,
          expectedRevision: 1n,
          operationId: "alice-repair-partial-1",
        });
      });
      const afterPartial = harness.db.shipVoxelDamage.id.find(nearCellId)!;
      expect(afterPartial.integrity).toBeCloseTo(0.65, 6);
      expect(afterPartial.revision).toBe(2n);

      const snapshotAfterPartial = snapshotVoxelTables(harness, victimShipId);

      // 4. Stale expectedRevision (1n) rejects & rolls back completely
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.repairShipVoxel(ctx, {
            shipId: victimShipId,
            deckIndex: nearRow.deckIndex,
            vx: nearRow.vx,
            vy: nearRow.vy,
            vz: nearRow.vz,
            amount: 0.25,
            expectedRevision: 1n,
            operationId: "alice-repair-stale-rev",
          });
        }),
      ).toThrow(/revision/i);
      expect(snapshotVoxelTables(harness, victimShipId)).toEqual(
        snapshotAfterPartial,
      );

      // 5. Reusing operationId with a different amount rejects & rolls back
      expect(() =>
        harness.withReducerTx(alice.auth, (ctx) => {
          worldModule.repairShipVoxel(ctx, {
            shipId: victimShipId,
            deckIndex: nearRow.deckIndex,
            vx: nearRow.vx,
            vy: nearRow.vy,
            vz: nearRow.vz,
            amount: 0.5,
            expectedRevision: 1n,
            operationId: "alice-repair-partial-1",
          });
        }),
      ).toThrow(/Operation ID reused with different request/);
      expect(snapshotVoxelTables(harness, victimShipId)).toEqual(
        snapshotAfterPartial,
      );

      // 6. Full repair reaches integrity 1.0 and atomically deletes the private damage row
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.repairShipVoxel(ctx, {
          shipId: victimShipId,
          deckIndex: nearRow.deckIndex,
          vx: nearRow.vx,
          vy: nearRow.vy,
          vz: nearRow.vz,
          amount: 0.5,
          expectedRevision: 2n,
          operationId: "alice-repair-complete-2",
        });
      });
      expect(harness.db.shipVoxelDamage.id.find(nearCellId)).toBeNull();
      expect(
        harness.db.shipVoxelRepairReceipt.operationId.find(
          `${alice.identity.toHexString()}:alice-repair-complete-2`,
        ),
      ).toBeDefined();

      // Replaying the completed full-repair operationId stays an idempotent no-op even after row deletion
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.repairShipVoxel(ctx, {
          shipId: victimShipId,
          deckIndex: nearRow.deckIndex,
          vx: nearRow.vx,
          vy: nearRow.vy,
          vz: nearRow.vz,
          amount: 0.5,
          expectedRevision: 2n,
          operationId: "alice-repair-complete-2",
        });
      });
      expect(harness.db.shipVoxelDamage.id.find(nearCellId)).toBeNull();
    },
  );

  test("rejects unseated combat weapon fire and defense toggles with zero private table side effects", () => {
    const worldCtx = createWorldTestContext();
    const { harness } = worldCtx;
    worldCtx.configureStarterPrefab(FED_WREN_PIN);

    const alice = worldCtx.connectDevPlayer("alice-unseated-combat");
    const { shipId } = worldCtx.enterPlayer(alice, "Alice");
    worldCtx.stepWorldTicks(2);

    const activationsBefore = [...harness.db.shipMountActivation.iter()].length;
    const tracesBefore = [...harness.db.shipMountTrace.iter()].length;
    const ammoSpentBefore = [...harness.db.shipAmmoSpent.iter()].length;
    const defenseBefore = harness.db.shipDefense.shipId.find(shipId);

    // Standing aboard without occupying the pilot station grants no weapon or defense authority
    expect(() =>
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.setShipDefense(ctx, {
          shipId,
          enabled: true,
        });
      }),
    ).toThrow(/Sit down to use the guns/);

    expect(() =>
      harness.withReducerTx(alice.auth, (ctx) => {
        worldModule.fireShipMountAt(ctx, {
          shipId,
          mountId: "mount:roof-gun",
          operationId: "unseated-shot-1",
          localHeading: 0,
        });
      }),
    ).toThrow(/Sit down to use the guns/);

    expect([...harness.db.shipMountActivation.iter()]).toHaveLength(
      activationsBefore,
    );
    expect([...harness.db.shipMountTrace.iter()]).toHaveLength(tracesBefore);
    expect([...harness.db.shipAmmoSpent.iter()]).toHaveLength(ammoSpentBefore);
    expect(harness.db.shipDefense.shipId.find(shipId)).toEqual(defenseBefore);
  });

  test("paid mount repair clears shed record only when kits cover shed scrap, and a ship disabled by a severed power route with no kits can still call a free tow (#422)", () => {
    const worldCtx = createWorldTestContext({ rngSeed: 42_201 });
    const { harness } = worldCtx;
    worldCtx.configureStarterPrefab(FED_WREN_PIN);

    const alice = worldCtx.connectDevPlayer("alice-tow-and-shed");
    const { shipId } = worldCtx.enterPlayer(alice, "Alice");
    worldCtx.stepWorldTicks(2);

    // 1. noteMountRepair keeps the shed record until cumulative paid kits cover the shed scrap.
    const piece = "mount:roof-gun";
    harness.db.shipPieceShed.insert({
      key: `${shipId}|${piece}`,
      shipId,
      piece,
      cells: 0,
      billJson: JSON.stringify({ "iron-ingot": 4 }),
      kitsSpent: 0,
    });
    expect(pieceShed(harness.db, shipId, piece)).toEqual({ "iron-ingot": 4 });
    // 1 kit does not strictly cover 4 iron-ingot -> keeps shed record, records 1 kit spent.
    expect(noteMountRepair({ db: harness.db }, shipId, piece, 1)).toBe(false);
    expect(
      harness.db.shipPieceShed.key.find(`${shipId}|${piece}`)?.kitsSpent,
    ).toBe(1);
    // Spending more kits that cover the shed scrap clears the record via forgetShed.
    expect(noteMountRepair({ db: harness.db }, shipId, piece, 5)).toBe(true);
    expect(harness.db.shipPieceShed.key.find(`${shipId}|${piece}`)).toBeNull();

    // 2. A dead ship in another star system with a severed power conduit, brownout, and 0 patch kits can call the free tow home.
    worldCtx.stepShipPowerTicks(2);
    const motion = harness.db.shipWorldMotion.shipId.find(shipId)!;
    harness.db.shipWorldMotion.shipId.update({
      ...motion,
      systemId: "frontier-reach",
    });
    const power = harness.db.shipPowerState.shipId.find(shipId)!;
    harness.db.shipPowerState.shipId.update({
      ...power,
      brownout: true,
      corePowered: false,
    });
    const compiled = harness.db.constructionFlightCompiled.shipId.find(shipId);
    if (compiled) {
      const env = JSON.parse(compiled.envelopeJson);
      harness.db.constructionFlightCompiled.shipId.update({
        ...compiled,
        envelopeJson: JSON.stringify({ ...env, forward: 0 }),
      });
    }
    harness.db.shipServiceRoute.insert({
      key: `${shipId}/pwr-main`,
      shipId,
      routeId: "pwr-main",
      deckId: "deck-0",
      networkKind: "power",
      fromNodeId: "mount:reactor",
      toNodeId: "mount:core",
      waypointsJson: JSON.stringify([
        [0, 0],
        [1, 0],
      ]),
      severed: true,
      severedByCellJson: "{}",
      revision: 1n,
    });
    harness.withReducerTx(alice.auth, (ctx) => {
      worldModule.callShipTow(ctx, { call: true });
    });
    expect(harness.db.shipTow.shipId.find(shipId)).toBeDefined();
  });
});
