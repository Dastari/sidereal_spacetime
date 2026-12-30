import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { prefabCargoSockets } from "@sidereal/sim/prefab-cargo-sockets";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { PREFAB_DECK_ID } from "@sidereal/sim/prefab-construction";
import { pieceMaterialBill } from "@sidereal/sim/ship-build-queue";
import { editVessel, PLAYER_PROFILE } from "@sidereal/sim/vessel-edit";
import { createWorldTestContext } from "./module-test-harness";
import {
  CURRENT_SHIP_PINS,
  FED_WREN_PLAN_PIN,
  SHIP_PLAN_FIXED_CRATE_PINS,
} from "./prefab-ship-pins";
import {
  installPrefabShip,
  trustedPrefabTemplateFor,
} from "./prefab-ship-authority";
import { issueEmptySocketStorage, stockShipCargo } from "./ship-cargo-operator";
import { furnishingState } from "./ship-furnishings-tables";
import {
  forgetMigratedCrateShips,
  migrateFixedCratesOnShip,
} from "./migrate-fixed-crates";
import { liftLoad } from "./crew-carry";
import { upgradePrefabShip } from "./ship-upgrade";
import { shipMotionOf } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { MAX_CONTAINERS_PER_SHIP } from "./cargo-containers";

const BASTION_R3_DOC: ShipPrefabDocumentV1 = JSON.parse(
  readFileSync(
    resolve(__dirname, "fixtures/fed-l-bastion-plan-r3.prefab.json"),
    "utf8",
  ),
);
const BASTION_R3_PIN = SHIP_PLAN_FIXED_CRATE_PINS.find(
  (p) => p.prefabId === "fed.l.bastion-plan",
)!;
const BASTION_R4_PIN = CURRENT_SHIP_PINS.find(
  (p) => p.prefabId === "fed.l.bastion-plan",
)!;

function spawnLegacyBastionR3(
  world: ReturnType<typeof createWorldTestContext>,
  characterId: string,
  x = 8000,
) {
  const catalog = defaultPrefabComponentCatalog();
  const template = trustedPrefabTemplateFor(BASTION_R3_DOC, catalog);
  const db = world.harness.db as any;
  const actor = db.character.id.find(characterId)!;
  const systemId = (shipMotionOf(db, actor.shipId) as any)!.systemId;
  return world.harness.withReducerTx(world.operatorAuth, (ctx: any) => {
    const res = installPrefabShip(
      ctx,
      ctx.db.character.id.find(characterId),
      {
        prefabId: BASTION_R3_DOC.id,
        name: "Bastion Legacy",
        pose: { kind: "at", systemId, x, y: 0, heading: 0 },
      },
      { template, boardActor: true },
    );
    for (const socket of prefabCargoSockets(BASTION_R3_DOC, 0, catalog)) {
      if (
        socket.key === "hold/cargo.standard.medium" ||
        socket.key === "hold/cargo.standard.medium#1"
      )
        continue;
      issueEmptySocketStorage(
        ctx,
        res.shipId,
        socket.key,
        socket.designId === "cargo.standard.medium"
          ? "Storage crate"
          : "Gear locker",
      );
    }
    return res;
  });
}

describe("one crate system migration, capacity, rights and builder", () => {
  it("migrates filled fixed crates while flying with a person on spot, loses nothing, and is idempotent", () => {
    forgetMigratedCrateShips();
    const world = createWorldTestContext();
    world.configureStarterPrefab(FED_WREN_PLAN_PIN);
    const alice = world.connectDevPlayer("migrate-alice");
    const { characterId } = world.enterPlayer(alice, "Alice");
    const { shipId, deckId } = spawnLegacyBastionR3(world, characterId);
    const db = world.harness.db as any;
    const catalog = defaultPrefabComponentCatalog();

    // Fill crate 1 (legacy name "Storage crate", expanded capacity) and crate 2 (custom name + large operator grid).
    world.harness.withReducerTx(world.operatorAuth, (ctx: any) => {
      stockShipCargo(ctx, {
        operationId: "stock-r3-1",
        dryRun: false,
        characterId,
        shipId,
        socketKey: "hold/cargo.standard.medium",
        containerName: "Storage crate",
        definitionIdsJson: JSON.stringify([
          "ship-ammo-ac-30mm",
          "ship-ammo-pd-20mm",
          "ship-ammo-cannon-60mm",
        ]),
      });
      stockShipCargo(ctx, {
        operationId: "stock-r3-2",
        dryRun: false,
        characterId,
        shipId,
        socketKey: "hold/cargo.standard.medium#1",
        containerName: "My Spare Ammo",
        definitionIdsJson: JSON.stringify([
          "ship-ammo-ac-30mm",
          "ship-ammo-ac-30mm",
        ]),
      });
    });

    const binding1 = db.instanceInventoryBinding.placedObjectId.find(
      `${shipId}:${deckId}:hold/cargo.standard.medium`,
    )!;
    const binding2 = db.instanceInventoryBinding.placedObjectId.find(
      `${shipId}:${deckId}:hold/cargo.standard.medium#1`,
    )!;
    const container1Id = binding1.containerId;
    const container2Id = binding2.containerId;

    // Shrink container1 to old legacy 6x4/150kg to verify expansion, and keep container2 oversized (14x14/1500kg) to verify no shrink.
    // Also add a pin, an item binding, a property lock, a ship flying velocity, and stand Alice right inside the hold cargo grid.
    const itemsBefore1 = [
      ...db.inventoryItem.by_container.filter(container1Id),
    ].map((i: any) => ({ ...i }));
    const itemsBefore2 = [
      ...db.inventoryItem.by_container.filter(container2Id),
    ].map((i: any) => ({ ...i }));
    expect(itemsBefore1.length).toBeGreaterThanOrEqual(3);
    expect(itemsBefore2.length).toBe(1);
    expect(itemsBefore2[0].quantity).toBe(2);

    const pinnedItemId = itemsBefore1[0].id;
    const boundItemId = itemsBefore1[1].id;
    world.harness.withReducerTx(world.operatorAuth, (ctx: any) => {
      const box1 = ctx.db.inventoryContainer.id.find(container1Id)!;
      ctx.db.inventoryContainer.id.update({
        ...box1,
        width: 6,
        height: 4,
        maxMassKg: 150,
      });
      const box2 = ctx.db.inventoryContainer.id.find(container2Id)!;
      ctx.db.inventoryContainer.id.update({
        ...box2,
        name: "My Spare Ammo",
        width: 14,
        height: 14,
        maxMassKg: 1500,
      });
      if (!ctx.db.inventoryItemPin.itemId.find(pinnedItemId)) {
        ctx.db.inventoryItemPin.insert({
          itemId: pinnedItemId,
          definitionId: itemsBefore1[0].definitionId,
          itemRevision: 1n,
          weaponRevision: 0n,
          source: "created",
          pinnedMicros: ctx.timestamp.microsSinceUnixEpoch,
        });
      }
      ctx.db.itemBinding.insert({
        itemId: boundItemId,
        characterId,
        cause: "pickup",
        boundMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
      ctx.db.propertyLock.insert({
        id: `lock:${container1Id}`,
        mode: "owner",
        grade: 1,
      });
      // Ship is flying.
      const m = shipMotionOf(ctx.db, shipId) as any;
      saveShipMotion(ctx.db, { ...m, vx: 18, vy: -7, omega: 0.1 });
      // Stand Alice on the hold cargo grid spot (origin of Bastion is ~[20,0] so ship local x=-(py-oy), y=px-ox).
      const sock0 = prefabCargoSockets(BASTION_R3_DOC, 0, catalog).find(
        (s) => s.key === "hold/cargo.standard.medium",
      )!;
      const actor = ctx.db.character.id.find(characterId)!;
      ctx.db.character.id.update({
        ...actor,
        shipId,
        localX: sock0.approachesM[0]![0],
        localY: sock0.approachesM[0]![1],
      });
    });

    // Run migration once.
    const first = world.harness.withReducerTx(world.operatorAuth, (ctx: any) =>
      migrateFixedCratesOnShip(ctx, shipId),
    );
    expect(first).toEqual({ converted: 4, deferred: 0 });

    // All 4 fixed crates are now real cargo-crate-small containers; zero fixed crates left.
    const crates = [...db.shipCargoContainer.by_ship.filter(shipId)];
    expect(crates).toHaveLength(4);
    expect(crates.every((c: any) => c.sizeClass === "cargo-crate-small")).toBe(
      true,
    );
    const overrides = furnishingState(db, shipId).overrides;
    expect(
      prefabCargoSockets(BASTION_R3_DOC, 0, catalog, overrides).filter(
        (s) => s.designId === "cargo.standard.medium",
      ),
    ).toEqual([]);
    expect(
      prefabShipObjects(BASTION_R3_DOC, catalog, overrides).filter(
        (o) => o.designId === "cargo.standard.medium",
      ),
    ).toEqual([]);

    // Exact container IDs, item UUIDs, stacks, pin, item binding, and property lock preserved.
    const smallSpec = cargoContainerSpec("cargo-crate-small")!;
    const box1After = db.inventoryContainer.id.find(container1Id)!;
    expect(box1After.name).toBe("Small crate");
    expect(box1After.width).toBe(smallSpec.gridWidth);
    expect(box1After.height).toBe(smallSpec.gridHeight);
    expect(box1After.maxMassKg).toBe(smallSpec.maxMassKg);

    const box2After = db.inventoryContainer.id.find(container2Id)!;
    expect(box2After.name).toBe("My Spare Ammo");
    expect(box2After.width).toBe(14);
    expect(box2After.height).toBe(14);
    expect(box2After.maxMassKg).toBe(1500);

    const itemsAfter1 = [...db.inventoryItem.by_container.filter(container1Id)];
    const itemsAfter2 = [...db.inventoryItem.by_container.filter(container2Id)];
    expect(
      itemsAfter1.map((i: any) => [i.id, i.definitionId, i.quantity]),
    ).toEqual(itemsBefore1.map((i: any) => [i.id, i.definitionId, i.quantity]));
    expect(
      itemsAfter2.map((i: any) => [i.id, i.definitionId, i.quantity]),
    ).toEqual(itemsBefore2.map((i: any) => [i.id, i.definitionId, i.quantity]));
    expect(db.inventoryItemPin.itemId.find(pinnedItemId)).toBeTruthy();
    expect(db.itemBinding.itemId.find(boundItemId)).toBeTruthy();
    expect(db.propertyLock.id.find(`lock:${container1Id}`)).toBeTruthy();
    expect(
      db.inventoryContainerScope.containerId.find(container1Id)?.placedObjectId,
    ).toBe(`cargo:${container1Id}`);
    expect(
      db.instanceInventoryBinding.placedObjectId.find(
        `${shipId}:${deckId}:hold/cargo.standard.medium`,
      ),
    ).toBeFalsy();

    // Run a SECOND time (even with cache cleared): must do nothing and write ZERO rows!
    forgetMigratedCrateShips();
    const shipRevBefore = db.ship.id.find(shipId)!.revision;
    const furnRevBefore = db.shipFurnishingState.shipId.find(shipId)!.revision;
    const scopeRevBefore =
      db.inventoryContainerScope.containerId.find(container1Id)!.revision;
    const second = world.harness.withReducerTx(world.operatorAuth, (ctx: any) =>
      migrateFixedCratesOnShip(ctx, shipId),
    );
    expect(second).toEqual({ converted: 0, deferred: 0 });
    expect(db.ship.id.find(shipId)!.revision).toBe(shipRevBefore);
    expect(db.shipFurnishingState.shipId.find(shipId)!.revision).toBe(
      furnRevBefore,
    );
    expect(
      db.inventoryContainerScope.containerId.find(container1Id)!.revision,
    ).toBe(scopeRevBefore);
  });

  it("defers safely when per-ship crate capacity is full, writes zero rows, and succeeds once room opens", () => {
    forgetMigratedCrateShips();
    const world = createWorldTestContext();
    world.configureStarterPrefab(FED_WREN_PLAN_PIN);
    const alice = world.connectDevPlayer("defer-alice");
    const { characterId } = world.enterPlayer(alice, "DeferAlice");
    const { shipId, deckId } = spawnLegacyBastionR3(world, characterId, 9000);
    const db = world.harness.db as any;

    // Fill per-ship container capacity with dummy rows so migration must defer.
    const dummies: string[] = [];
    world.harness.withReducerTx(world.operatorAuth, (ctx: any) => {
      for (let i = 0; i < MAX_CONTAINERS_PER_SHIP; i++) {
        const id = `dummy-cap-${i}`;
        dummies.push(id);
        ctx.db.shipCargoContainer.insert({
          id,
          shipId,
          deckId: "other-deck",
          sizeClass: "cargo-crate-quarter",
          x: 0,
          y: 0,
          baseZM: 0,
          quarterTurns: 0,
          label: "Quarter crate",
          revision: 1n,
          updatedMicros: 1n,
        });
      }
    });

    const shipRevBefore = db.ship.id.find(shipId)!.revision;
    const blocked = world.harness.withReducerTx(
      world.operatorAuth,
      (ctx: any) => migrateFixedCratesOnShip(ctx, shipId),
    );
    expect(blocked).toEqual({ converted: 0, deferred: 4 });
    expect(db.ship.id.find(shipId)!.revision).toBe(shipRevBefore);
    expect(db.shipFurnishingState.shipId.find(shipId)).toBeFalsy();
    const binding1 = db.instanceInventoryBinding.placedObjectId.find(
      `${shipId}:${deckId}:hold/cargo.standard.medium#2`,
    )!;
    expect(binding1).toBeTruthy();

    // Free capacity and retry: all 4 migrate cleanly.
    world.harness.withReducerTx(world.operatorAuth, (ctx: any) => {
      for (const id of dummies) ctx.db.shipCargoContainer.id.delete(id);
    });
    const retried = world.harness.withReducerTx(
      world.operatorAuth,
      (ctx: any) => migrateFixedCratesOnShip(ctx, shipId),
    );
    expect(retried).toEqual({ converted: 4, deferred: 0 });
  });

  it("enforces carry weight limits before action and enforces cargo rights after migration", () => {
    forgetMigratedCrateShips();
    const world = createWorldTestContext();
    world.configureStarterPrefab(FED_WREN_PLAN_PIN);
    const alice = world.connectDevPlayer("rights-alice");
    const bob = world.connectDevPlayer("rights-bob");
    const { characterId: aliceId } = world.enterPlayer(alice, "RightsAlice");
    const { characterId: bobId } = world.enterPlayer(bob, "RightsBob");
    const { shipId, deckId } = spawnLegacyBastionR3(world, aliceId, 10000);
    const db = world.harness.db as any;

    // Put 10 standard missiles inside (120 kg + 18 kg tare = 138 kg > 120 kg carry limit).
    world.harness.withReducerTx(world.operatorAuth, (ctx: any) => {
      stockShipCargo(ctx, {
        operationId: "stock-heavy",
        dryRun: false,
        characterId: aliceId,
        shipId,
        socketKey: "hold/cargo.standard.medium",
        containerName: "Storage crate",
        definitionIdsJson: JSON.stringify(
          Array.from({ length: 10 }, () => "ship-ammo-missile-std"),
        ),
      });
      migrateFixedCratesOnShip(ctx, shipId);
    });
    const crateId = [...db.shipCargoContainer.by_ship.filter(shipId)].find(
      (c: any) => [...db.inventoryItem.by_container.filter(c.id)].length > 0,
    )!.id;

    const scope = db.inventoryContainerScope.containerId.find(crateId)!;

    // Server refuses lifting heavy crate for Alice standing right at it.
    world.harness.withReducerTx(world.operatorAuth, (ctx: any) => {
      const a = ctx.db.character.id.find(aliceId)!;
      ctx.db.character.id.update({
        ...a,
        shipId,
        localX: scope.accessX,
        localY: scope.accessY,
      });
    });
    expect(() =>
      world.harness.withReducerTx(alice.auth, (ctx: any) =>
        liftLoad(ctx, { kind: "crate", id: crateId }),
      ),
    ).toThrow(/Too heavy to carry/);

    // Server refuses lifting even an empty migrated crate for Bob (no cargo rights on Alice's ship).
    const emptyCrate = [...db.shipCargoContainer.by_ship.filter(shipId)].find(
      (c: any) => c.id !== crateId,
    )!;
    const emptyScope = db.inventoryContainerScope.containerId.find(
      emptyCrate.id,
    )!;
    world.harness.withReducerTx(world.operatorAuth, (ctx: any) => {
      const b = ctx.db.character.id.find(bobId)!;
      ctx.db.character.id.update({
        ...b,
        shipId,
        localX: emptyScope.accessX,
        localY: emptyScope.accessY,
      });
    });
    expect(() =>
      world.harness.withReducerTx(bob.auth, (ctx: any) =>
        liftLoad(ctx, { kind: "crate", id: emptyCrate.id }),
      ),
    ).toThrow();
  });

  it("upgrades Bastion-plan r3 to r4 cleanly both before and after live migration, and builder rejects furniture crates", () => {
    forgetMigratedCrateShips();
    const world = createWorldTestContext();
    world.configureStarterPrefab(FED_WREN_PLAN_PIN);
    const alice = world.connectDevPlayer("upg-alice");
    const { characterId } = world.enterPlayer(alice, "UpgAlice");
    const { shipId, deckId } = spawnLegacyBastionR3(world, characterId, 11000);
    const db = world.harness.db as any;

    world.harness.withReducerTx(world.operatorAuth, (ctx: any) => {
      stockShipCargo(ctx, {
        operationId: "stock-upg-1",
        dryRun: false,
        characterId,
        shipId,
        socketKey: "hold/cargo.standard.medium",
        containerName: "Storage crate",
        definitionIdsJson: JSON.stringify([
          "ship-ammo-ac-30mm",
          "ship-ammo-pd-20mm",
        ]),
      });
      // Disconnect character so ship upgrade can run cleanly.
      const actor = ctx.db.character.id.find(characterId)!;
      ctx.db.character.id.update({ ...actor, connected: false });
    });
    const binding1 = db.instanceInventoryBinding.placedObjectId.find(
      `${shipId}:${deckId}:hold/cargo.standard.medium`,
    )!;
    const keptContainerId = binding1.containerId;
    const beforeItems = [
      ...db.inventoryItem.by_container.filter(keptContainerId),
    ].map((i: any) => [i.id, i.definitionId, i.quantity]);

    // Upgrade directly from unmigrated Bastion r3 -> r4.
    const inst = db.constructionInstance.id.find(shipId)!;
    world.harness.withReducerTx(world.operatorAuth, (ctx: any) =>
      upgradePrefabShip(
        ctx,
        {
          shipId,
          operationId: "upg-r3-to-r4",
          dryRun: false,
          expectedSourceBlueprintSha256: BASTION_R3_PIN.blueprintSha256,
          expectedInstanceRevision: inst.revision,
          targetPrefabId: BASTION_R4_PIN.prefabId,
          expectedTargetBlueprintSha256: BASTION_R4_PIN.blueprintSha256,
        },
        true,
      ),
    );

    const upgradedCrates = [...db.shipCargoContainer.by_ship.filter(shipId)];
    expect(
      upgradedCrates.filter((c: any) => c.sizeClass === "cargo-crate-small"),
    ).toHaveLength(4);
    expect(db.shipCargoContainer.id.find(keptContainerId)?.sizeClass).toBe(
      "cargo-crate-small",
    );
    expect(
      [...db.inventoryItem.by_container.filter(keptContainerId)].map(
        (i: any) => [i.id, i.definitionId, i.quantity],
      ),
    ).toEqual(beforeItems);
    expect(db.shipFurnishingState.shipId.find(shipId)).toBeFalsy();

    // Ship builder refuses placing cargo.standard.medium as furniture and refunds 0 materials for legacy removal.
    const catalog = defaultPrefabComponentCatalog();
    const bastionR4 = prefabById("fed.l.bastion-plan")!;
    const placeRes = editVessel(
      bastionR4,
      [
        {
          do: "place",
          id: "bad-crate",
          what: "cargo.standard.medium",
          at: [10, -7],
          turn: "fore",
        },
      ],
      { catalog, profile: PLAYER_PROFILE },
    );
    expect(placeRes.ok).toBe(false);
    if (!placeRes.ok) {
      expect(placeRes.problems[0]?.text).toMatch(/cargo, not furniture/);
    }
    expect(
      pieceMaterialBill("furniture", "cargo.standard.medium", catalog),
    ).toEqual({});
  });
});
