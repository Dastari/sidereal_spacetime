import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DbConnection } from "../packages/net/src/generated";

const probe = vi.hoisted(() => ({
  afterFirstRead: () => {},
  firstReady: false,
  waitCalls: 0,
}));
vi.mock("./traversal-smoke", () => ({
  traversalWait: async (ready: () => boolean) => {
    probe.waitCalls++;
    probe.firstReady = ready();
    if (probe.firstReady) return;
    probe.afterFirstRead();
    if (!ready()) throw Error("READINESS_NOT_OBSERVED");
  },
}));
import { acquireNativePilot, walkNative } from "./native-starter-smoke";

function fixture() {
  const flight = {
    shipId: "private-fixture-ship",
    stationId: "private-fixture-station",
    stationRevision: 4n,
    active: true,
    flightAdmitted: true,
    seatState: "none",
  };
  const power = { tick: 100n, corePowered: true };
  const physics = { status: "ready" };
  const enter = vi.fn(async () => {
    flight.seatState = "seated";
  });
  const connection = {
    db: {
      ownCharacters: { iter: () => [{ shipId: flight.shipId }] },
      ownAuthoredFlights: { iter: () => [flight] },
      ownShipPower: { shipId: { find: () => power } },
      ownAuthoredFlightPhysics: { shipId: { find: () => physics } },
    },
    reducers: { enterAuthoredPilot: enter },
  } as unknown as DbConnection;
  return { flight, power, physics, enter, connection };
}

beforeEach(() => {
  probe.afterFirstRead = () => {};
  probe.firstReady = false;
  probe.waitCalls = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function darkDeck(blocked = false, ackMs = 10) {
  // Wren's last leg from life support to the helm. Model one unpowered
  // 50 ms simulation tick observed per 60 ms poll plus acknowledgement.
  const actor = { localX: 0.925, localY: -3.075 };
  const setIntent = vi.fn(async ({ dx, dy }: { dx: number; dy: number }) => {
    if (blocked) return;
    actor.localX += dx * 0.625 * 0.05;
    actor.localY += dy * 0.625 * 0.05;
    await new Promise((resolve) => setTimeout(resolve, ackMs));
  });
  const connection = {
    db: { ownCharacters: { iter: () => [actor] } },
    reducers: { setIntent },
  } as unknown as DbConnection;
  return { actor, connection, setIntent };
}

test.each([10, 30])(
  "unpowered helm walk reaches the target with %i ms acknowledgements",
  async (ackMs) => {
    vi.useFakeTimers();
    const { actor, connection, setIntent } = darkDeck(false, ackMs);
    const walk = walkNative(connection, 0, 2.625);
    await vi.advanceTimersByTimeAsync(15000);
    // With delayed acknowledgements, the actor must still be making progress
    // past the stall deadline. A responsive connection may already have arrived.
    if (ackMs === 30) {
      const remaining = Math.hypot(actor.localX, 2.625 - actor.localY);
      expect(remaining).toBeGreaterThan(0.07);
      expect(remaining).toBeLessThan(Math.hypot(0.925, 2.625 + 3.075));
    }
    await vi.runAllTimersAsync();
    await walk;
    expect(Math.hypot(actor.localX, 2.625 - actor.localY)).toBeLessThan(0.07);
    expect(setIntent).toHaveBeenLastCalledWith(
      expect.objectContaining({ dx: 0, dy: 0 }),
    );
  },
);

test("late server steps cannot carry the final approach past the point for ever", async () => {
  vi.useFakeTimers();
  // A held command keeps walking at full deck speed and is only seen again 300 ms later.
  const actor = { localX: 2.8, localY: -1.42 };
  let held = { dx: 0, dy: 0 };
  const connection = {
    db: { ownCharacters: { iter: () => [{ ...actor }] } },
    reducers: {
      setIntent: async (next: { dx: number; dy: number }) => {
        await new Promise((resolve) => setTimeout(resolve, 240));
        actor.localX += held.dx * 4.8 * 0.3;
        actor.localY += held.dy * 4.8 * 0.3;
        held = { dx: next.dx, dy: next.dy };
      },
    },
  } as unknown as DbConnection;
  const walk = walkNative(connection, 2.65, -1.25);
  const done = expect(walk).resolves.toBeUndefined();
  await vi.runAllTimersAsync();
  await done;
  expect(Math.hypot(actor.localX - 2.65, actor.localY + 1.25)).toBeLessThan(
    0.07,
  );
});

test("a stop that settles past the helm needs a second approach", async () => {
  vi.useFakeTimers();
  const { actor, connection, setIntent } = darkDeck();
  actor.localX = actor.localY = 0;
  setIntent.mockImplementationOnce(async () => {
    actor.localX = 0.45;
  });
  const walk = walkNative(connection, 0, 0);
  await vi.runAllTimersAsync();
  await walk;
  expect(Math.abs(actor.localX)).toBeLessThan(0.07);
  expect(setIntent).toHaveBeenLastCalledWith(
    expect.objectContaining({ dx: 0, dy: 0 }),
  );
});

test("a powered deck delivering four sweeps per reply still settles at the requested point", async () => {
  vi.useFakeTimers();
  const { actor, connection, setIntent } = darkDeck();
  setIntent.mockImplementation(async ({ dx, dy }) => {
    actor.localX += dx * 4.8 * 0.2;
    actor.localY += dy * 4.8 * 0.2;
  });
  const walk = walkNative(connection, 2.65, -1.25);
  await vi.runAllTimersAsync();
  await walk;
  expect(Math.hypot(actor.localX - 2.65, actor.localY + 1.25)).toBeLessThan(
    0.07,
  );
});

test("a blocked walk still fails and clears input after 15 seconds", async () => {
  vi.useFakeTimers();
  const { connection, setIntent } = darkDeck(true);
  const rejected = expect(walkNative(connection, 0, 2.625)).rejects.toThrow(
    "Native walk blocked",
  );
  await vi.advanceTimersByTimeAsync(15000);
  await rejected;
  expect(setIntent).toHaveBeenLastCalledWith(
    expect.objectContaining({ dx: 0, dy: 0 }),
  );
});

test("new server-filtered powered tick dispatches once despite tick-floor wallclock age", async () => {
  const f = fixture();
  // Reproduce a 75ms local age at the next tick floor, with only 26ms actual
  // solve age. The former client <=50ms check prevented any entry dispatch.
  vi.spyOn(Date, "now").mockReturnValue(101 * 50 + 75);
  probe.afterFirstRead = () => {
    expect(probe.firstReady).toBe(false);
    f.power.tick++;
  };
  await acquireNativePilot(f.connection);
  expect(f.enter).toHaveBeenCalledTimes(1);
  expect(f.enter).toHaveBeenCalledWith({
    stationId: f.flight.stationId,
    expectedStationRevision: 4n,
    operationId: expect.any(String),
  });
});

test("cached powered state cannot dispatch and timeout diagnostics omit private IDs", async () => {
  const f = fixture();
  const diagnostic = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(acquireNativePilot(f.connection)).rejects.toThrow(
    "READINESS_NOT_OBSERVED",
  );
  expect(f.enter).not.toHaveBeenCalled();
  const printed = JSON.stringify(diagnostic.mock.calls);
  expect(printed).not.toContain(f.flight.shipId);
  expect(printed).not.toContain(f.flight.stationId);
  expect(printed).toContain("newPoweredTickObserved");
});

test.each(["inactive", "unadmitted", "unpowered", "uncompiled"])(
  "%s current ship cannot dispatch on a newer tick",
  async (state) => {
    const f = fixture();
    vi.spyOn(console, "error").mockImplementation(() => {});
    if (state === "inactive") f.flight.active = false;
    if (state === "unadmitted") f.flight.flightAdmitted = false;
    if (state === "unpowered") f.power.corePowered = false;
    if (state === "uncompiled") f.physics.status = "pending";
    probe.afterFirstRead = () => f.power.tick++;
    await expect(acquireNativePilot(f.connection)).rejects.toThrow(
      "READINESS_NOT_OBSERVED",
    );
    expect(f.enter).not.toHaveBeenCalled();
  },
);

test("exact server station rejection propagates without retry or movement mutation", async () => {
  const f = fixture();
  probe.afterFirstRead = () => f.power.tick++;
  const denial = Error("STATION_AUTHORITY_DENIED");
  f.enter.mockRejectedValue(denial);
  await expect(acquireNativePilot(f.connection)).rejects.toBe(denial);
  expect(f.enter).toHaveBeenCalledTimes(1);
  expect(f.flight.seatState).toBe("none");
});

test("event-capable tables wake immediately on ownShipPower update without polling delay and clean up listeners", async () => {
  const f = fixture();
  const powerListeners = new Set<() => void>();
  const addPower = vi.fn((cb: () => void) => powerListeners.add(cb));
  const removePower = vi.fn((cb: () => void) => powerListeners.delete(cb));
  Object.assign(f.connection.db.ownShipPower, {
    onInsert: addPower,
    removeOnInsert: removePower,
    onUpdate: addPower,
    removeOnUpdate: removePower,
  });

  const pending = acquireNativePilot(f.connection);
  // Cached power tick must not dispatch before an update arrives.
  await Promise.resolve();
  expect(f.enter).not.toHaveBeenCalled();
  expect(powerListeners.size).toBe(1);

  // Server delivers a fresh powered tick: event wake dispatches immediately with zero polling calls for readiness.
  f.power.tick++;
  for (const cb of [...powerListeners]) cb();
  await pending;

  expect(f.enter).toHaveBeenCalledTimes(1);
  expect(powerListeners.size).toBe(0);
  // Only the post-dispatch seated check uses traversalWait (1 call, not 2).
  expect(probe.waitCalls).toBe(1);
});

test("stale-power and lease-loss SenderErrors propagate directly without blanket retries and release event listeners", async () => {
  for (const message of [
    "Ship power state is stale; wait for the next server power tick",
    "Current input lease required",
  ]) {
    const f = fixture();
    const powerListeners = new Set<() => void>();
    Object.assign(f.connection.db.ownShipPower, {
      onUpdate: (cb: () => void) => powerListeners.add(cb),
      removeOnUpdate: (cb: () => void) => powerListeners.delete(cb),
    });
    const rejection = Error(message);
    f.enter.mockRejectedValue(rejection);

    const pending = acquireNativePilot(f.connection);
    f.power.tick++;
    for (const cb of [...powerListeners]) cb();
    await expect(pending).rejects.toBe(rejection);
    expect(f.enter).toHaveBeenCalledTimes(1);
    expect(powerListeners.size).toBe(0);
  }
});
