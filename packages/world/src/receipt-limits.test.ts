import { prefabPilotPose } from "@sidereal/sim/construction-pilot";
import { prefabFlightModel } from "@sidereal/sim/prefab-flight";
import { expect, test } from "vitest";
import { receipt } from "./construction";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { FED_WREN_PIN } from "./prefab-ship-pins";
import {
  AGE_PRUNED_RECEIPT_TABLES,
  makeRoomForReceipt,
  makeRoomNowAndThen,
  makeRoomNowAndThenByRevision,
  pruneExpiredReceipts,
  RECEIPT_MAX_AGE_MICROS,
  RECEIPTS_BETWEEN,
  RECEIPTS_KEPT,
  resetReceiptCounters,
  resetReceiptSweep,
} from "./receipt-limits";
import { shipPrefabBinding } from "./ship-logic";

test("only the newest receipts stay, and a long list shrinks bit by bit", () => {
  const rows = new Map(
    Array.from({ length: 1_000 }, (_, i) => [i, { i, createdMicros: 0n }]),
  );
  const add = (i: number) => {
    const before = rows.size;
    makeRoomForReceipt(rows.values(), (r) => rows.delete(r.i));
    expect(before - rows.size).toBeLessThanOrEqual(64);
    rows.set(i, { i, createdMicros: BigInt(i) });
  };
  for (let i = 1_000; i < 1_200; i++) add(i);
  expect(rows.size).toBe(RECEIPTS_KEPT);
  expect(Math.min(...rows.keys())).toBe(1_200 - RECEIPTS_KEPT);
});

test("a gun reads its old receipts now and then, and still never hoards them", () => {
  const rows = new Map<number, { i: number; createdMicros: bigint }>();
  let read = 0,
    most = 0;
  for (let i = 0; i < 1_000; i++) {
    makeRoomNowAndThen(
      "gunner",
      () => (read++, rows.values()),
      (r) => rows.delete(r.i),
    );
    rows.set(i, { i, createdMicros: BigInt(i) });
    most = Math.max(most, rows.size);
  }
  expect(read).toBe(Math.ceil(1_000 / RECEIPTS_BETWEEN));
  expect(most).toBeLessThan(RECEIPTS_KEPT + RECEIPTS_BETWEEN);
  // The newest are all there, for a request that comes twice.
  expect(Math.min(...rows.keys())).toBeLessThanOrEqual(1_000 - RECEIPTS_KEPT);
});

test("a ship may be renamed for ever without a growing list", () => {
  const world = createWorldTestContext(),
    { db } = world.harness;
  world.configureStarterPrefab();
  const session = world.connectDevPlayer("Renamer"),
    { shipId } = world.enterPlayer(session, "Renamer"),
    rename = (n: number, expectedRevision: bigint) =>
      world.harness.withReducerTx(session.auth, (ctx) =>
        worldModule.renameShip(ctx, {
          shipId,
          expectedRevision,
          operationId: `rename-${n}`,
          name: `Name ${n}`,
        }),
      );
  for (let n = 10; n < 60; n++) rename(n, db.ship.id.find(shipId)!.revision);
  expect([...db.editReceipt.iter()]).toHaveLength(16);
  // The last request again changes nothing.
  rename(59, 1n);
  expect(db.ship.id.find(shipId)!.name).toBe("Name 59");
});

test("a helm remembers only who took it last", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab(FED_WREN_PIN);
  const session = w.connectDevPlayer("Pilot"),
    { shipId, characterId } = w.enterPlayer(session, "Pilot"),
    db = w.harness.db,
    does = (act: (ctx: any) => void) =>
      w.harness.withReducerTx(session.auth, act);
  does((ctx) => worldModule.claimInputControl(ctx, {}));
  const { doc, catalog } = shipPrefabBinding(db as any, shipId)!,
    [localX, localY] = prefabPilotPose(
      prefabFlightModel(doc, catalog).station!,
    ).approach;
  does((ctx) =>
    ctx.db.character.id.update({
      ...ctx.db.character.id.find(characterId)!,
      localX,
      localY,
    }),
  );
  w.stepWorldTicks(2);
  const station = [...db.station.iter()].find((s) => s.shipId === shipId)!;
  // What was done to the ship for good stays.
  does((ctx) =>
    ctx.db.constructionFlightReceipt.insert({
      id: "repaired-once",
      owner: ctx.sender,
      requestJson: "{}",
      instanceId: shipId,
      shipId,
      stationId: station.id,
      revision: 0n,
    }),
  );
  for (let n = 0; n < 24; n++) {
    const [seat] = (worldModule.ownAuthoredFlights as any)(
      w.harness.viewContext(session.auth),
    );
    does((ctx) =>
      worldModule.enterAuthoredPilot(ctx, {
        stationId: station.id,
        expectedStationRevision: seat.stationRevision,
        operationId: `helm-${n}`,
      }),
    );
    does((ctx) => worldModule.leaveAuthoredPilot(ctx, {}));
  }
  const kept = [...db.constructionFlightReceipt.iter()].map(({ id }) => id);
  expect(kept).toContain("repaired-once");
  expect(kept.filter((id) => id.includes("helm-"))).toHaveLength(16);
  expect(kept.some((id) => id.includes("helm-23"))).toBe(true);
});

test("moving crates never fills the list of permanent receipts", () => {
  const w = createWorldTestContext();
  w.configureStarterPrefab();
  const session = w.connectDevPlayer("Mover"),
    write = (key: string, kind: string, revision: bigint) =>
      w.harness.withReducerTx(session.auth, (ctx) =>
        receipt(
          ctx as any,
          key,
          JSON.stringify({ instanceId: "ship", kind }),
          "ship",
          revision,
        ),
      );
  write("published", "publish", 1n);
  for (let n = 0; n < 150; n++)
    write(`crate-${n}`, "ship-furnishing", BigInt(n));
  const kept = [...w.harness.db.constructionReceipt.iter()].map((r) => r.id);
  expect(kept).toHaveLength(RECEIPTS_KEPT + 1);
  expect(kept).toContain("published");
  expect(kept).toContain("crate-149");
});

test("age pruning is strictly restricted to proven non-resettable monotonic-revision retry tables", () => {
  expect(AGE_PRUNED_RECEIPT_TABLES.map(([name]) => name)).toEqual([
    "combatReceipt",
    "characterSelectionReceipt",
  ]);

  const now = 20n * 24n * 3_600_000_000n;
  const expired = now - RECEIPT_MAX_AGE_MICROS - 1n;
  const fresh = now - 60_000_000n;
  const rows = new Map<string, { id: string; createdMicros: bigint }>([
    ["old-1", { id: "old-1", createdMicros: expired }],
    ["old-2", { id: "old-2", createdMicros: expired - 1_000_000n }],
    ["legacy-zero", { id: "legacy-zero", createdMicros: 0n }],
    ["recent", { id: "recent", createdMicros: fresh }],
  ]);
  makeRoomForReceipt(rows.values(), (r) => rows.delete(r.id), 128, now);
  expect([...rows.keys()].sort()).toEqual(["legacy-zero", "recent"]);

  // Background sweep visits each eligible table once per minute and respects the 64-row cap,
  // while never touching excluded correctness, audit or ship-upgrade-resettable tables.
  resetReceiptSweep();
  const combatRows = new Map<string, { id: string; createdMicros: bigint }>();
  for (let i = 0; i < 80; i++)
    combatRows.set(`c-${i}`, { id: `c-${i}`, createdMicros: expired });
  combatRows.set("c-fresh", { id: "c-fresh", createdMicros: fresh });
  combatRows.set("c-zero", { id: "c-zero", createdMicros: 0n });

  const selectionRows = new Map<string, { key: string; createdMicros: bigint }>(
    [
      ["s-old", { key: "s-old", createdMicros: expired }],
      ["s-fresh", { key: "s-fresh", createdMicros: fresh }],
    ],
  );
  const excludedTables = {
    interactionReceipt: new Map([
      ["i-old", { id: "i-old", createdMicros: expired }],
    ]),
    compartmentVentReceipt: new Map([
      ["v-old", { id: "v-old", createdMicros: expired }],
    ]),
    stationCommerceReceipt: new Map([
      ["sc-old", { id: "sc-old", createdMicros: expired }],
    ]),
    editReceipt: new Map([["e-old", { id: "e-old", createdMicros: expired }]]),
    shipOperatorOperation: new Map([
      ["op-old", { operationId: "op-old", createdMicros: expired }],
    ]),
  };
  const fakeDb: Record<string, unknown> = {
    combatReceipt: {
      iter: () => combatRows.values(),
      id: { delete: (k: string) => combatRows.delete(k) },
    },
    characterSelectionReceipt: {
      iter: () => selectionRows.values(),
      key: { delete: (k: string) => selectionRows.delete(k) },
    },
    ...Object.fromEntries(
      Object.entries(excludedTables).map(([name, m]) => [
        name,
        {
          iter: () => m.values(),
          id: { delete: (k: string) => m.delete(k) },
          operationId: { delete: (k: string) => m.delete(k) },
        },
      ]),
    ),
  };

  expect(pruneExpiredReceipts(fakeDb, now)).toBe(64);
  expect(combatRows.size).toBe(18);
  expect(combatRows.has("c-fresh")).toBe(true);
  expect(combatRows.has("c-zero")).toBe(true);
  // Rate-limited within the same minute.
  expect(pruneExpiredReceipts(fakeDb, now + 10_000_000n)).toBe(0);
  // Next minute sweeps characterSelectionReceipt.
  expect(pruneExpiredReceipts(fakeDb, now + 60_000_000n)).toBe(1);
  expect([...selectionRows.keys()]).toEqual(["s-fresh"]);
  // Next minute finishes remaining 16 expired combatReceipt rows.
  expect(pruneExpiredReceipts(fakeDb, now + 120_000_000n)).toBe(16);
  expect([...combatRows.keys()].sort()).toEqual(["c-fresh", "c-zero"]);
  // Every excluded table stays 100% untouched.
  for (const m of Object.values(excludedTables)) expect(m.size).toBe(1);
});

test("amortized revision-ordered receipt pruning reads 1-in-32 writes while keeping at least most newest rows", () => {
  resetReceiptCounters();
  const rows = new Map<number, { id: number; revision: bigint }>();
  let reads = 0;
  for (let i = 1; i <= 400; i++) {
    makeRoomNowAndThenByRevision(
      "inventory:actor-1",
      () => (reads++, rows.values()),
      (r) => rows.delete(r.id),
      128,
    );
    rows.set(i, { id: i, revision: BigInt(i) });
  }
  expect(reads).toBe(Math.ceil(400 / RECEIPTS_BETWEEN));
  expect(rows.size).toBeGreaterThanOrEqual(128);
  expect(rows.size).toBeLessThan(128 + RECEIPTS_BETWEEN);
  expect(rows.has(400)).toBe(true);
  expect(rows.has(400 - 127)).toBe(true);
});

test("expired combatReceipt and characterSelectionReceipt replays are rejected by monotonic revisions without duplicate mutation", () => {
  resetReceiptSweep();
  resetReceiptCounters();
  const w = createWorldTestContext();
  w.configureStarterPrefab(FED_WREN_PIN);
  const session = w.connectDevPlayer("AgeReplay");
  const { characterId } = w.enterPlayer(session, "AgeReplay");
  const db = w.harness.db;
  const run = (fn: (ctx: any) => void) =>
    w.harness.withReducerTx(session.auth, fn);
  run((ctx) => worldModule.claimInputControl(ctx, {}));

  const sweepAll = (nowMicros: bigint) => {
    for (let i = 0; i < AGE_PRUNED_RECEIPT_TABLES.length; i++) {
      pruneExpiredReceipts(
        db as unknown as Record<string, unknown>,
        nowMicros,
        {
          force: true,
        },
      );
    }
  };

  // 1. characterSelectionReceipt: replay before expiry is idempotent; after expiry, monotonic revision rejects it.
  const owner = db.character.id.find(characterId)!.owner;
  const revBefore = db.activeCharacterSession.owner.find(owner)?.revision ?? 0n;
  const selectArgs = {
    characterId,
    expectedRevision: revBefore,
    operationId: "select-replay-op",
  };
  run((ctx) => worldModule.selectCharacter(ctx, selectArgs));
  const revAfter = db.activeCharacterSession.owner.find(owner)!.revision;
  expect(revAfter).toBe(revBefore + 1n);
  // Before expiry: idempotent no-op.
  run((ctx) => worldModule.selectCharacter(ctx, selectArgs));
  expect(db.activeCharacterSession.owner.find(owner)!.revision).toBe(revAfter);
  const selExpiry =
    (db.characterSelectionReceipt.iter().next().value?.createdMicros ?? 1n) +
    RECEIPT_MAX_AGE_MICROS +
    1_000_000n;
  sweepAll(selExpiry);
  expect([...db.characterSelectionReceipt.iter()]).toHaveLength(0);
  expect(() =>
    run((ctx) => worldModule.selectCharacter(ctx, selectArgs)),
  ).toThrow(/Character selection revision conflict/i);
  expect(db.activeCharacterSession.owner.find(owner)!.revision).toBe(revAfter);

  // 2. combatReceipt: replay before expiry is idempotent; after expiry, monotonic weaponEnergy.revision rejects it.
  const handContainer = [...db.inventoryContainer.iter()].find(
    (c) => c.characterId === characterId,
  )!;
  const weaponItemId = "replay-handgun-item";
  run((ctx) => {
    for (const existing of ctx.db.inventoryItem.by_character.filter(
      characterId,
    )) {
      if (existing.equipmentSlot === "hand")
        ctx.db.inventoryItem.id.update({ ...existing, equipmentSlot: "" });
    }
    ctx.db.inventoryItem.insert({
      id: weaponItemId,
      characterId,
      containerId: handContainer.id,
      definitionId: "heavy-handgun",
      equipmentSlot: "hand",
      x: 0,
      y: 0,
      rotated: false,
      quantity: 1,
    });
  });
  const fireArgs = {
    itemId: weaponItemId,
    expectedRevision: 0n,
    operationId: "combat-replay-op",
    aimAngle: 0,
  };
  run((ctx) => worldModule.fireWeaponWithAim(ctx, fireArgs));
  const energyAfter = db.weaponEnergy.itemId.find(weaponItemId)!;
  expect(energyAfter.revision).toBe(1n);
  // Before expiry: idempotent no-op.
  run((ctx) => worldModule.fireWeaponWithAim(ctx, fireArgs));
  expect(db.weaponEnergy.itemId.find(weaponItemId)!.revision).toBe(
    energyAfter.revision,
  );
  const combatExpiry =
    (db.combatReceipt.iter().next().value?.createdMicros ?? 1n) +
    RECEIPT_MAX_AGE_MICROS +
    1_000_000n;
  sweepAll(combatExpiry);
  expect([...db.combatReceipt.iter()]).toHaveLength(0);
  expect(() =>
    run((ctx) => worldModule.fireWeaponWithAim(ctx, fireArgs)),
  ).toThrow(/Weapon revision conflict/i);
  expect(db.weaponEnergy.itemId.find(weaponItemId)!.revision).toBe(
    energyAfter.revision,
  );
  expect(db.weaponEnergy.itemId.find(weaponItemId)!.energy).toBe(
    energyAfter.energy,
  );
});
