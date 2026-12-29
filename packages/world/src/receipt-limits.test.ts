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
  pruneExpiredReceipts,
  RECEIPT_MAX_AGE_MICROS,
  RECEIPTS_BETWEEN,
  RECEIPTS_KEPT,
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

test("age pruning drops expired retry receipts while keeping recent rows and financial tables", () => {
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

  // Background sweep visits each safe retry table once per minute and respects the 64-row cap.
  resetReceiptSweep();
  const editRows = new Map<string, { id: string; createdMicros: bigint }>();
  for (let i = 0; i < 80; i++)
    editRows.set(`e-${i}`, { id: `e-${i}`, createdMicros: expired });
  editRows.set("e-fresh", { id: "e-fresh", createdMicros: fresh });
  editRows.set("e-zero", { id: "e-zero", createdMicros: 0n });
  const fakeDb = {
    editReceipt: {
      iter: () => editRows.values(),
      id: { delete: (k: string) => editRows.delete(k) },
    },
  };
  expect(pruneExpiredReceipts(fakeDb, now)).toBe(64);
  expect(editRows.size).toBe(18);
  expect(editRows.has("e-fresh")).toBe(true);
  expect(editRows.has("e-zero")).toBe(true);
  // Throttled within the same minute.
  expect(pruneExpiredReceipts(fakeDb, now + 10_000_000n)).toBe(0);

  // Money, item-transfer, migration and operator-audit tables must never be age-pruned.
  const prunedNames = new Set<string>(
    AGE_PRUNED_RECEIPT_TABLES.map(([t]) => t),
  );
  for (const protectedTable of [
    "stationCommerceReceipt",
    "currencyChange",
    "inventoryReceipt",
    "scopedInventoryReceipt",
    "shipCargoReceipt",
    "salvageReceipt",
    "shipMountReceipt",
    "hullPlanReceipt",
    "progressReceipt",
    "constructionFlightReceipt",
    "shipOperatorOperation",
    "shipWipeArchive",
  ])
    expect(prunedNames.has(protectedTable)).toBe(false);
});
