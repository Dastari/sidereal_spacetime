import { expect, test } from "vitest";
import * as worldModule from "./index";
import { createWorldTestContext } from "./module-test-harness";
import { makeRoomForReceipt, RECEIPTS_KEPT } from "./receipt-limits";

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
