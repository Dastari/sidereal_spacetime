import { expect, it, vi } from "vitest";
import type { DbConnection } from "@sidereal/net";
import { createNetworkMonitor } from "./network-diagnostics";

function fixture() {
  let time = 0;
  const table = () => ({
    onInsert: vi.fn(),
    onUpdate: vi.fn(),
    removeOnInsert: vi.fn(),
    removeOnUpdate: vi.fn(),
  });
  const server = {
    tick: 100n,
    tickHz: 19.6,
    physicsHz: 18,
    meanMs: 51,
    peakMs: 75,
    missedTicks: 1,
    overloadedSteps: 1,
    bodies: 26,
    impacts: 3,
  };
  const db = {
    ownShips: table(),
    visibleShipMotion: table(),
    ownEvaBody: table(),
    ownSimulationStats: { iter: () => [server] },
  };
  const c = { db } as unknown as DbConnection;
  const monitor = createNetworkMonitor(() => time);
  return {
    db,
    server,
    c,
    monitor,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

it("measures distinct motion rows against the server stamp, including coalesced deliveries and gaps", () => {
  const { db, c, monitor, advance } = fixture();
  const stop = monitor.bind(c, "ship", "main");
  const insert = db.ownShips.onInsert.mock.calls[0][0],
    update = db.ownShips.onUpdate.mock.calls[0][0];
  insert({}, { id: "foreign", tick: 200n });
  expect(monitor.read()?.age).toBeUndefined();
  insert({}, { id: "main", tick: 100n });
  advance(50);
  update({}, {}, { id: "main", tick: 101n });
  expect(monitor.read()).toMatchObject({
    hz: 20,
    interval: 50,
    ticks: 1,
    jitter: 0,
    gaps: 0,
  });
  advance(70);
  update({}, {}, { id: "main", tick: 101n });
  update({}, {}, { id: "main", tick: 99n });
  expect(monitor.read()).toMatchObject({ age: 70, regressions: 1 });
  advance(40);
  update({}, {}, { id: "main", tick: 103n });
  expect(monitor.read()).toMatchObject({
    hz: 12.5,
    interval: 110,
    ticks: 2,
    jitter: 5,
    p95: 110,
    gaps: 1,
  });
  advance(250);
  expect(monitor.read()?.stalls).toBe(1);
  update({}, {}, { id: "main", tick: 108n });
  expect(monitor.read()).toMatchObject({ stalls: 1, gaps: 5, p95: 250 });
  advance(10001);
  expect(monitor.read()).toMatchObject({
    stalls: 1,
    gaps: 0,
    hz: 0,
    p95: undefined,
  });
  stop();
  expect(db.ownShips.removeOnInsert).toHaveBeenCalledWith(insert);
  expect(db.ownShips.removeOnUpdate).toHaveBeenCalledWith(update);
  expect(monitor.read()).toBeUndefined();
});
it("drops stale server aggregates independently of local motion and switches between passenger and EVA", () => {
  const { db, c, server, monitor, advance } = fixture();
  const stop = monitor.bind(c, "passenger", "host");
  db.visibleShipMotion.onInsert.mock.calls[0][0](
    {},
    { shipId: "host", serverTick: 10n },
  );
  expect(monitor.read()).toMatchObject({ source: "passenger", age: 0, server });
  advance(3100);
  expect(monitor.read()).toMatchObject({
    age: 3100,
    reportAge: 3100,
    server: undefined,
  });
  server.tick += 20n;
  expect(monitor.read()).toMatchObject({ reportAge: 0, server });
  stop();
  monitor.bind(c, "eva", "actor");
  expect(monitor.read()?.age).toBeUndefined();
  db.ownEvaBody.onInsert.mock.calls[0][0](
    {},
    { characterId: "actor", serverTick: 501n },
  );
  expect(monitor.read()).toMatchObject({ age: 0, source: "eva" });
});
it("times actual reducer replies without serializing or swallowing failed and late requests", async () => {
  const { c, monitor, advance } = fixture();
  const stop = monitor.bind(c, "ship", "ship");
  let resolve!: () => void;
  const blocked = monitor.intent(
    c,
    () =>
      new Promise<void>((done) => {
        resolve = done;
      }),
  );
  advance(100);
  const newer = monitor.intent(c, async () => {
    advance(17);
    return 42;
  });
  expect(monitor.read()).toMatchObject({ pending: 2, oldest: 117 });
  expect(await newer).toBe(42);
  expect(monitor.read()).toMatchObject({
    pending: 1,
    ack: 17,
    ack95: 17,
    oldest: 117,
    accepted: 1,
  });
  await expect(
    monitor.intent(c, async () => {
      throw Error("declined");
    }),
  ).rejects.toThrow("declined");
  expect(monitor.read()).toMatchObject({
    pending: 1,
    accepted: 1,
    rejected: 1,
  });
  stop();
  monitor.bind(c, "ship", "new");
  resolve();
  await blocked;
  expect(monitor.read()).toMatchObject({
    pending: 0,
    accepted: 0,
    rejected: 0,
    ack: undefined,
  });
});
