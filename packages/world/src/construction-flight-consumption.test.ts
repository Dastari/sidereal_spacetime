import { expect, test } from "vitest";
import {
  lastBurn,
  recordFlightConsumption,
} from "./construction-flight-consumption";
import { SIDE, burnTickOf, clearTransientBurns } from "./ship-running";
import { fixture as world } from "./shared-world-test-fixture";

function fixture() {
  const { db } = world();
  const fittings = [
    { id: "main", sourceDeviceId: "mount-block" },
    { id: "reverse", sourceDeviceId: "mount-block#aft" },
    { id: "side", sourceDeviceId: "mount-block#port" },
    { id: "gun", sourceDeviceId: "gun" },
  ];
  const old = new Map<string, any>();
  Object.assign(db, {
    constructionFlightCompiled: {
      shipId: { find: () => ({ status: "ready" }) },
    },
    constructionFlightFitting: { by_ship: { filter: () => fittings } },
    constructionFlightConsumption: {
      shipId: {
        find: (id: string) => old.get(id),
        delete: (id: string) => old.delete(id),
      },
    },
  });
  const usage = [
    {
      bodyId: "ship",
      actuators: [
        { id: "main", newtonSeconds: 10.1 },
        { id: "reverse", newtonSeconds: 2 },
        { id: "side", newtonSeconds: 3 },
        { id: "gun", newtonSeconds: 5 },
      ],
    },
  ];
  return { ctx: { db } as never, db, old, usage };
}
test("the last burn is kept by drive, replays exactly and stays quiet when idle", () => {
  const f = fixture();
  recordFlightConsumption(f.ctx, 10n, f.usage);
  const burn = {
    tick: 10n,
    burns: new Map([
      ["mount:block", Math.fround(12.1)],
      ["mount:block" + SIDE, 3],
    ]),
  };
  expect(lastBurn(f.db, "ship")).toEqual(burn);
  const writes = f.db.shipRunning.writes;
  recordFlightConsumption(f.ctx, 10n, f.usage);
  recordFlightConsumption(f.ctx, 11n, [
    { bodyId: "ship", actuators: [{ id: "main", newtonSeconds: 0 }] },
  ]);
  expect(f.db.shipRunning.writes).toBe(writes);
  expect(lastBurn(f.db, "ship")).toEqual(burn);
  expect(() => recordFlightConsumption(f.ctx, 9n, f.usage)).toThrow("conflict");
});
test("a nozzle that rests keeps its place, so the list of names is not written again", () => {
  const f = fixture();
  recordFlightConsumption(f.ctx, 10n, f.usage);
  const writes = f.db.shipRunningOrder.writes;
  recordFlightConsumption(f.ctx, 11n, [
    { bodyId: "ship", actuators: [{ id: "side", newtonSeconds: 4 }] },
  ]);
  expect(f.db.shipRunningOrder.writes).toBe(writes);
  expect(lastBurn(f.db, "ship")!.burns).toEqual(
    new Map([
      ["mount:block", 0],
      ["mount:block" + SIDE, 4],
    ]),
  );
});
test("a burn from before the small rows still counts, until the next one", () => {
  const f = fixture();
  f.old.set("ship", {
    shipId: "ship",
    sampleTick: 8n,
    actuatorsJson: JSON.stringify(f.usage[0]!.actuators),
  });
  const before = lastBurn(f.db, "ship")!;
  expect(before.tick).toBe(8n);
  expect(before.burns.get("mount:block")).toBe(12.1);
  expect(() => recordFlightConsumption(f.ctx, 7n, f.usage)).toThrow("conflict");
  recordFlightConsumption(f.ctx, 9n, f.usage);
  expect(f.old.size).toBe(0);
  expect(lastBurn(f.db, "ship")!.tick).toBe(9n);
});
test("transient burns hand off impulse without writing ship_running or ship_running_order", () => {
  clearTransientBurns();
  const f = fixture();
  recordFlightConsumption(f.ctx, 20n, f.usage, { transient: true });
  expect(f.db.shipRunning.writes).toBe(0);
  expect(f.db.shipRunningOrder.writes).toBe(0);
  expect(burnTickOf(f.db, "ship")).toBe(20n);
  expect(lastBurn(f.db, "ship", 20n)).toEqual({
    tick: 20n,
    burns: new Map([
      ["mount:block", Math.fround(12.1)],
      ["mount:block" + SIDE, 3],
    ]),
  });
  clearTransientBurns("ship");
  expect(burnTickOf(f.db, "ship")).toBe(0n);
});
test("invalid later samples reject before any records are written", () => {
  const f = fixture();
  expect(() =>
    recordFlightConsumption(f.ctx, 1n, [
      ...f.usage,
      { bodyId: "other", actuators: [{ id: "bad", newtonSeconds: NaN }] },
    ]),
  ).toThrow("Invalid flight consumption");
  expect(f.db.shipRunning.writes).toBe(0);
  expect(() =>
    recordFlightConsumption(f.ctx, 1n, [...f.usage, ...f.usage]),
  ).toThrow("Invalid flight consumption");
});
