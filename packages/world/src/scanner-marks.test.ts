import { expect, it } from "vitest";
import {
  changeMarkKey,
  gatherMarkChance,
  MARK_LIFE_MICROS,
  scannerMarks,
} from "./scanner-marks";

function server(connection = "c1") {
  const rows = new Map<number, { id: number; value: string }>();
  let writes = 0;
  const ctx = {
    db: {
      scannerMarkKey: {
        id: {
          find: (id: number) => rows.get(id) ?? null,
          update: (row: { id: number; value: string }) => {
            writes++;
            rows.set(row.id, row);
          },
        },
        insert: (row: { id: number; value: string }) => {
          writes++;
          rows.set(row.id, row);
        },
      },
    },
    sender: { toHexString: () => "owner" },
    connectionId: { toHexString: () => connection },
    timestamp: { microsSinceUnixEpoch: 1000n },
    // The real one follows from the clock too, so both servers here draw the same number.
    newUuidV4: () => ({ toString: () => "same" }),
  };
  const mark = () =>
    scannerMarks(ctx.db as never, "pilot", "own")?.("met-before");
  return { ctx: ctx as never, raw: ctx, mark, writes: () => writes };
}

it("gives no mark before there is a key, then a steady one until the key is due", () => {
  const s = server();
  expect(s.mark()).toBeUndefined();
  gatherMarkChance(s.ctx);
  expect(s.mark()).toBeUndefined();
  changeMarkKey(s.ctx);
  const first = s.mark();
  expect(first).toMatch(/^[0-9a-f]{32}$/);
  const { writes } = s;
  const before = writes();
  s.raw.timestamp.microsSinceUnixEpoch += MARK_LIFE_MICROS - 1n;
  changeMarkKey(s.ctx);
  expect(writes()).toBe(before);
  expect(s.mark()).toBe(first);
  s.raw.timestamp.microsSinceUnixEpoch += 1n;
  changeMarkKey(s.ctx);
  expect(s.mark()).not.toBe(first);
});

it("depends on connections that a player cannot see, not only on the clock", () => {
  const marks = ["c1", "c2"].map((connection) => {
    const s = server(connection);
    gatherMarkChance(s.ctx);
    changeMarkKey(s.ctx);
    return s.mark();
  });
  expect(marks[0]).not.toBe(marks[1]);
});

it("makes a new key when the clock went back", () => {
  const s = server();
  changeMarkKey(s.ctx);
  const first = s.mark();
  s.raw.timestamp.microsSinceUnixEpoch = 10n;
  changeMarkKey(s.ctx);
  expect(s.mark()).not.toBe(first);
});
