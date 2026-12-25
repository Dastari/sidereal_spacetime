import { expect, test, vi } from "vitest";
vi.mock("spacetimedb/server", async () =>
  (await import("./spacetimedb-server-mock")).createSpacetimeServerMock(),
);
import {
  commitFlightCharacter,
  commitWalkingCharacter,
} from "./construction-flight-dirty";
test("physical character writes dirty both ships, preserving queue age; sprint and connection changes are quiet", () => {
  const dirty = new Map<string, any>();
  let actor = {
    id: "crew",
    shipId: "a",
    localX: 1,
    localY: 2,
    connected: true,
    sprinting: false,
  };
  const ctx: any = {
    timestamp: { microsSinceUnixEpoch: 10n },
    db: {
      character: { id: { find: () => actor } },
      constructionFlightBinding: {
        shipId: { find: (shipId: string) => ({ shipId }) },
      },
      constructionFlightDirty: {
        shipId: { find: (id: string) => dirty.get(id) },
        insert: (row: any) => dirty.set(row.shipId, row),
      },
    },
  };
  const write = (row: typeof actor) => {
    actor = row;
  };
  commitFlightCharacter(ctx, { ...actor, sprinting: true }, write);
  expect(dirty.size).toBe(0);
  commitFlightCharacter(ctx, { ...actor, shipId: "b", localX: 3 }, write);
  expect([...dirty.keys()]).toEqual(["a", "b"]);
  ctx.timestamp.microsSinceUnixEpoch = 20n;
  commitFlightCharacter(ctx, { ...actor, localY: 4 }, write);
  expect(dirty.get("b").revision).toBe(10n);
  expect(actor).toMatchObject({ shipId: "b", localX: 3, localY: 4 });
});
test("walking steps wait until they move the ship's centre of mass by a centimetre", () => {
  const dirty: string[] = [];
  let actor = { id: "crew", shipId: "a", localX: 1, localY: 2 };
  let compiled = {
    status: "ready",
    massKg: 40_000,
    contributionsJson: JSON.stringify([
      { source: "part", sourceId: "crew", massKg: 39_900, x: 0, y: 0 },
      { source: "crew", sourceId: "crew", massKg: 100, x: 1, y: 2 },
    ]),
  };
  const ctx: any = {
    timestamp: { microsSinceUnixEpoch: 10n },
    db: {
      character: { id: { find: () => actor } },
      constructionFlightCompiled: { shipId: { find: () => compiled } },
      constructionFlightBinding: { shipId: { find: () => ({}) } },
      constructionFlightDirty: {
        shipId: { find: () => undefined },
        insert: (row: any) => dirty.push(row.shipId),
      },
    },
  };
  const walk = (change: Partial<typeof actor>) => {
    dirty.length = 0;
    commitWalkingCharacter(ctx, { ...actor, ...change }, (row) => {
      actor = row;
    });
    return [...new Set(dirty)];
  };
  // 100 kg of 40 t: four metres of walking are one centimetre of centre.
  expect(walk({ localX: 1.24 })).toEqual([]);
  expect(walk({ localX: 4.9 })).toEqual([]);
  expect(walk({ localX: 5.1 })).toEqual(["a"]);
  expect(walk({ localX: 1 })).toEqual([]);
  expect(walk({ shipId: "b" })).toEqual(["a", "b"]);
  compiled = { ...compiled, contributionsJson: "[]" };
  expect(walk({ localY: 2.1 })).toEqual(["b"]);
  compiled = { ...compiled, status: "rejected" };
  expect(walk({ localY: 2.2 })).toEqual(["b"]);
});
