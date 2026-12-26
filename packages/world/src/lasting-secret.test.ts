import { expect, it } from "vitest";
import { bytesToHex } from "@noble/hashes/utils.js";
import { lastingSecret, makeLastingSecret } from "./lasting-secret";

function server(pool: string) {
  const rows: { id: number; value: string }[] = [];
  let writes = 0;
  const ctx = {
    db: {
      scannerMarkKey: { id: { find: () => (pool ? { value: pool } : null) } },
      lastingSecretRow: {
        id: { find: (id: number) => rows.find((r) => r.id === id) },
        insert: (row: { id: number; value: string }) => {
          writes++;
          rows.push(row);
        },
      },
    },
    // Both follow from the clock, so two servers here draw the same.
    timestamp: { microsSinceUnixEpoch: 1000n },
    newUuidV4: () => ({ toString: () => "same" }),
  };
  const of = (purpose: string, id: string) => {
    const bytes = lastingSecret(ctx.db, purpose, id);
    return bytes && bytesToHex(bytes);
  };
  return {
    step: () => makeLastingSecret(ctx as never),
    of,
    writes: () => writes,
  };
}

it("waits for chance from the connections, then never changes", () => {
  const empty = server("");
  empty.step();
  expect(empty.of("ore", "rock-1")).toBeUndefined();

  const s = server("pool-a");
  expect(s.of("ore", "rock-1")).toBeUndefined();
  s.step();
  const first = s.of("ore", "rock-1");
  s.step();
  expect(first).toMatch(/^[0-9a-f]{64}$/);
  expect(s.of("ore", "rock-1")).toBe(first);
  expect(s.writes()).toBe(1);
});

it("differs by thing, by purpose and by server", () => {
  const a = server("pool-a"),
    b = server("pool-b");
  a.step();
  b.step();
  const all = [
    a.of("ore", "rock-1"),
    a.of("ore", "rock-2"),
    a.of("find", "rock-1"),
    // Neither runs into the other.
    a.of("orerock", "-1"),
    b.of("ore", "rock-1"),
  ];
  expect(new Set(all).size).toBe(all.length);
});
