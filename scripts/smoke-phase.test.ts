import { describe, expect, it, vi } from "vitest";
import {
  aimAndFire,
  enterNativePilotSeatFresh,
  runSmokePhase,
  sendSeatedPilotIntent,
  LATE_COMMAND_MESSAGE,
  STALE_SHIP_POWER_MESSAGE,
  waitForFreshShipPowerTick,
} from "./smoke-phase";

function makeConn(
  initialTick = 10n,
  options?: {
    seatState?: string;
    physicsStatus?: string;
    powerInstanceRevision?: bigint;
    accessInstanceRevision?: bigint;
  },
) {
  let tick = initialTick;
  let corePowered = true;
  let powerInstanceRevision = options?.powerInstanceRevision ?? 1n;
  let accessInstanceRevision = options?.accessInstanceRevision ?? 1n;
  let powerPresent = true;
  const flight = {
    shipId: "ship-1",
    stationId: "station-1",
    seatState: options?.seatState ?? "seated",
    active: true,
    flightAdmitted: true,
    stationRevision: 3n,
  };
  const physics = {
    shipId: "ship-1",
    status: options?.physicsStatus ?? "ready",
  };
  const insertCbs = new Set<() => void>();
  const updateCbs = new Set<() => void>();
  const flightUpdateCbs = new Set<() => void>();
  const physicsUpdateCbs = new Set<() => void>();
  const setIntent = vi.fn(async (_args: Record<string, unknown>) => {});
  const enterAuthoredPilot = vi.fn(async (_args: Record<string, unknown>) => {
    flight.seatState = "seated";
    for (const cb of [...flightUpdateCbs]) cb();
  });

  const conn = {
    db: {
      ownCharacters: {
        iter: () => [{ id: "char-1", shipId: "ship-1" }],
      },
      ownAuthoredFlights: {
        iter: () => [flight],
        onInsert: (cb: () => void) => flightUpdateCbs.add(cb),
        removeOnInsert: (cb: () => void) => flightUpdateCbs.delete(cb),
        onUpdate: (cb: () => void) => flightUpdateCbs.add(cb),
        removeOnUpdate: (cb: () => void) => flightUpdateCbs.delete(cb),
      },
      ownShipPower: {
        shipId: {
          find: (id: string) =>
            id === "ship-1" && powerPresent
              ? {
                  shipId: id,
                  tick,
                  corePowered,
                  instanceRevision: powerInstanceRevision,
                }
              : undefined,
        },
        onInsert: (cb: () => void) => insertCbs.add(cb),
        removeOnInsert: (cb: () => void) => insertCbs.delete(cb),
        onUpdate: (cb: () => void) => updateCbs.add(cb),
        removeOnUpdate: (cb: () => void) => updateCbs.delete(cb),
      },
      ownAuthoredFlightPhysics: {
        shipId: {
          find: (id: string) => (id === "ship-1" ? physics : undefined),
        },
        onInsert: (cb: () => void) => physicsUpdateCbs.add(cb),
        removeOnInsert: (cb: () => void) => physicsUpdateCbs.delete(cb),
        onUpdate: (cb: () => void) => physicsUpdateCbs.add(cb),
        removeOnUpdate: (cb: () => void) => physicsUpdateCbs.delete(cb),
      },
      ownGameShipAccess: {
        shipId: {
          find: (id: string) =>
            id === "ship-1"
              ? { shipId: id, revision: accessInstanceRevision }
              : undefined,
        },
      },
    },
    reducers: {
      setIntent,
      enterAuthoredPilot,
    },
  } as any;

  return {
    conn,
    flight,
    physics,
    setIntent,
    enterAuthoredPilot,
    insertCbs,
    updateCbs,
    flightUpdateCbs,
    physicsUpdateCbs,
    advanceTick(
      nextTick: bigint,
      powered = true,
      instanceRevision = powerInstanceRevision,
    ) {
      powerPresent = true;
      tick = nextTick;
      corePowered = powered;
      powerInstanceRevision = instanceRevision;
      for (const cb of [...updateCbs]) cb();
    },
    clearPowerRow() {
      powerPresent = false;
    },
    setAccessRevision(rev: bigint) {
      accessInstanceRevision = rev;
    },
    setPhysicsStatus(status: string) {
      physics.status = status;
      for (const cb of [...physicsUpdateCbs]) cb();
    },
  };
}

describe("aimAndFire", () => {
  const shot = { itemId: "gun", expectedRevision: 3n, operationId: "op" };
  const conn = (refusals: string[]) => ({
    reducers: {
      setCombatAim: vi.fn(async () => {}),
      fireWeapon: vi.fn(async () => {
        const message = refusals.shift();
        if (message) throw new Error(message);
      }),
    },
  });

  it("sends a fresh aim and the same shot again after a late aim", async () => {
    const c = conn(["Aim intent expired", "Aim intent expired"]);
    await aimAndFire(c, 0.5, shot);
    expect(c.reducers.setCombatAim).toHaveBeenCalledTimes(3);
    expect(c.reducers.fireWeapon.mock.calls).toEqual([[shot], [shot], [shot]]);
  });

  it("sends a second shot right behind the first and says why it was refused", async () => {
    const next = { ...shot, expectedRevision: 4n, operationId: "op-2" };
    const c = conn(["Aim intent expired", "Stale", "", "Weapon cooldown"]);
    expect(await aimAndFire(c, 0.5, shot, 8, next)).toBe("Weapon cooldown");
    expect(c.reducers.fireWeapon.mock.calls).toEqual([
      [shot],
      [next],
      [shot],
      [next],
    ]);
    expect(await aimAndFire(conn([]), 0, shot, 8, next)).toBeUndefined();
  });

  it("never retries another refusal, and gives up in the end", async () => {
    const other = conn(["Reloading"]);
    await expect(aimAndFire(other, 0, shot)).rejects.toThrow("Reloading");
    expect(other.reducers.fireWeapon).toHaveBeenCalledTimes(1);
    const late = conn(Array(9).fill("Aim intent expired"));
    await expect(aimAndFire(late, 0, shot, 2)).rejects.toThrow("expired");
    expect(late.reducers.fireWeapon).toHaveBeenCalledTimes(2);
  });
});

describe("smoke-phase (#230)", () => {
  it("stamps phase name and diagnostics onto rejected reducer errors while preserving cause", async () => {
    const f = makeConn(42n);
    const rootErr = Object.assign(
      new Error("Occupy the control station to pilot"),
      { name: "SenderError" },
    );
    await expect(
      runSmokePhase(
        "alpha:asteroid-approach:set-intent",
        async () => {
          throw rootErr;
        },
        () => ({ iteration: 2, throttle: 0.15 }),
      ),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(Error);
      const e = err as Error & { cause?: unknown };
      expect(e.name).toBe("SenderError");
      expect(e.message).toContain(
        "[smoke phase=alpha:asteroid-approach:set-intent]",
      );
      expect(e.message).toContain("Occupy the control station to pilot");
      expect(e.message).toContain('"iteration":2');
      expect(e.cause).toBe(rootErr);
      return true;
    });
    expect(f.insertCbs.size).toBe(0);
  });

  it("wakes immediately on ownShipPower.onUpdate and cleans up listeners", async () => {
    const f = makeConn(10n);
    const pending = waitForFreshShipPowerTick(f.conn, {
      phase: "test-wake",
      minTickDelta: 2n,
      timeoutMs: 2000,
    });
    expect(f.insertCbs.size).toBe(1);
    expect(f.updateCbs.size).toBe(1);

    // Tick 11 is not yet >= 12.
    f.advanceTick(11n, true);
    // Tick 12 satisfies minTickDelta = 2n.
    f.advanceTick(12n, true);

    await expect(pending).resolves.toBe(12n);
    expect(f.insertCbs.size).toBe(0);
    expect(f.updateCbs.size).toBe(0);
  });

  it("re-syncs to the next fresh power tick ONLY on exact stale-power rejection and never retries occupy-station errors", async () => {
    const f = makeConn(100n);
    let seq = 0n;
    const nextSequence = () => ++seq;

    // Case 1: transient stale-power rejection on first send -> waits for next tick and succeeds with fresh sequence.
    let calls = 0;
    f.setIntent.mockImplementation(async () => {
      calls++;
      if (calls <= 2) {
        const tick = 101n + BigInt(calls);
        setTimeout(() => f.advanceTick(tick, true), 5);
        throw Object.assign(
          new Error(
            calls === 1 ? STALE_SHIP_POWER_MESSAGE : LATE_COMMAND_MESSAGE,
          ),
          { name: "SenderError" },
        );
      }
    });
    setTimeout(() => f.advanceTick(101n, true), 5);
    await sendSeatedPilotIntent({
      phase: "ifcs:accel",
      conn: f.conn,
      nextSequence,
      throttle: 1,
      turn: 1,
    });
    expect(f.setIntent).toHaveBeenCalledTimes(3);
    expect(f.setIntent.mock.calls[0]?.[0]).toMatchObject({ sequence: 1n });
    expect(f.setIntent.mock.calls[2]?.[0]).toMatchObject({ sequence: 3n });

    // Case 2: real authority rejection ("Occupy the control station to pilot") must fail IMMEDIATELY without retry.
    f.setIntent.mockReset();
    f.setIntent.mockRejectedValueOnce(
      Object.assign(new Error("Occupy the control station to pilot"), {
        name: "SenderError",
      }),
    );
    setTimeout(() => f.advanceTick(104n, true), 5);
    await expect(
      sendSeatedPilotIntent({
        phase: "alpha:authoritative-flight:set-intent",
        conn: f.conn,
        nextSequence,
        throttle: 1,
        turn: 0,
      }),
    ).rejects.toThrow(
      /\[smoke phase=alpha:authoritative-flight:set-intent\] Occupy the control station to pilot/,
    );
    expect(f.setIntent).toHaveBeenCalledTimes(1);
  });

  it("waitForFreshShipPowerTick ignores mismatched instanceRevision and honors minTick", async () => {
    const f = makeConn(20n, {
      powerInstanceRevision: 1n,
      accessInstanceRevision: 2n,
    });
    const pending = waitForFreshShipPowerTick(f.conn, {
      phase: "test-rev",
      minTickDelta: 1n,
      minTick: 22n,
      timeoutMs: 2000,
    });

    // Tick 21 is below minTick and has wrong instanceRevision.
    f.advanceTick(21n, true, 1n);
    // Tick 22 has wrong instanceRevision.
    f.advanceTick(22n, true, 1n);
    // Tick 23 matches instanceRevision === 2n and >= 22n.
    f.advanceTick(23n, true, 2n);

    await expect(pending).resolves.toBe(23n);
    expect(f.insertCbs.size).toBe(0);
    expect(f.updateCbs.size).toBe(0);
  });

  it("enterNativePilotSeatFresh waits for flight/physics readiness before observing a new live power tick", async () => {
    const f = makeConn(50n, { seatState: "none", physicsStatus: "pending" });
    const pending = enterNativePilotSeatFresh({
      phase: "alpha:hull-collision:enter-pilot",
      conn: f.conn,
      timeoutMs: 2000,
    });

    // Power ticks while physics is still pending must NOT satisfy the post-readiness freshness gate.
    f.advanceTick(51n, true);
    await Promise.resolve();
    expect(f.enterAuthoredPilot).not.toHaveBeenCalled();

    // Physics becomes ready: helper must still wait for a brand-new power tick (> 51n), not dispatch on cached 51n!
    f.setPhysicsStatus("ready");
    await Promise.resolve();
    expect(f.enterAuthoredPilot).not.toHaveBeenCalled();

    // Live power tick 52n arrives -> immediately dispatches enterAuthoredPilot and seats.
    f.advanceTick(52n, true);
    await pending;

    expect(f.enterAuthoredPilot).toHaveBeenCalledTimes(1);
    expect(f.enterAuthoredPilot).toHaveBeenCalledWith({
      stationId: "station-1",
      expectedStationRevision: 3n,
      operationId: expect.any(String),
    });
    expect(f.flight.seatState).toBe("seated");
    expect(f.insertCbs.size).toBe(0);
    expect(f.updateCbs.size).toBe(0);
    expect(f.flightUpdateCbs.size).toBe(0);
    expect(f.physicsUpdateCbs.size).toBe(0);
  });

  it("enterNativePilotSeatFresh retries strictly on exact stale-power with fresh operationId and next tick without re-walking", async () => {
    const f = makeConn(200n, { seatState: "none" });
    const walkToApproach = vi.fn(async () => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let calls = 0;
    f.enterAuthoredPilot.mockImplementation(async () => {
      calls++;
      if (calls === 1) {
        // Simulate server deleting ownShipPower row transiently during stale window before next tick arrives.
        f.clearPowerRow();
        setTimeout(() => {
          // Even if an old tick 201 somehow reappeared, minTick=202 must skip it until 202 arrives.
          f.advanceTick(201n, true);
          f.advanceTick(202n, true);
        }, 5);
        throw Object.assign(new Error(STALE_SHIP_POWER_MESSAGE), {
          name: "SenderError",
        });
      }
      f.flight.seatState = "seated";
      for (const cb of [...f.flightUpdateCbs]) cb();
    });

    setTimeout(() => f.advanceTick(201n, true), 5);
    await enterNativePilotSeatFresh({
      phase: "alpha:hull-collision:enter-pilot",
      conn: f.conn,
      walkToApproach,
      maxAttempts: 4,
      timeoutMs: 2000,
    });

    expect(walkToApproach).toHaveBeenCalledTimes(1);
    expect(f.enterAuthoredPilot).toHaveBeenCalledTimes(2);
    const op1 = f.enterAuthoredPilot.mock.calls[0]?.[0]?.operationId;
    const op2 = f.enterAuthoredPilot.mock.calls[1]?.[0]?.operationId;
    expect(typeof op1).toBe("string");
    expect(typeof op2).toBe("string");
    expect(op1).not.toBe(op2);
    expect(f.flight.seatState).toBe("seated");
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("enterNativePilotSeatFresh bounds stale-power retries to maxAttempts and surfaces phase diagnostics", async () => {
    const f = makeConn(300n, { seatState: "none" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let nextTick = 301n;
    f.enterAuthoredPilot.mockImplementation(async () => {
      const tickToEmit = ++nextTick;
      setTimeout(() => f.advanceTick(tickToEmit, true), 2);
      throw Object.assign(new Error(STALE_SHIP_POWER_MESSAGE), {
        name: "SenderError",
      });
    });

    setTimeout(() => f.advanceTick(301n, true), 2);
    await expect(
      enterNativePilotSeatFresh({
        phase: "alpha:hull-collision:enter-pilot",
        conn: f.conn,
        maxAttempts: 4,
        timeoutMs: 2000,
      }),
    ).rejects.toThrow(
      /\[smoke phase=alpha:hull-collision:enter-pilot\] Ship power state is stale; wait for the next server power tick/,
    );
    expect(f.enterAuthoredPilot).toHaveBeenCalledTimes(4);
    expect(f.insertCbs.size).toBe(0);
    expect(f.updateCbs.size).toBe(0);
    warn.mockRestore();
  });

  it.each([
    "Ship flight computer is unpowered",
    "Current pilot instance/deck permission required",
    "Pilot station is not operational",
    "Current input lease required",
    "Unoccupied station and standing actor required",
    "Move to supported pilot approach",
    "Pilot station revision conflict",
  ])(
    "enterNativePilotSeatFresh immediately rethrows non-stale authority rejection %s without retry",
    async (message) => {
      const f = makeConn(400n, { seatState: "none" });
      f.enterAuthoredPilot.mockRejectedValueOnce(
        Object.assign(new Error(message), { name: "SenderError" }),
      );
      setTimeout(() => f.advanceTick(401n, true), 2);
      await expect(
        enterNativePilotSeatFresh({
          phase: "alpha:hull-collision:enter-pilot",
          conn: f.conn,
          maxAttempts: 4,
          timeoutMs: 2000,
        }),
      ).rejects.toThrow(message);
      expect(f.enterAuthoredPilot).toHaveBeenCalledTimes(1);
      expect(f.insertCbs.size).toBe(0);
      expect(f.updateCbs.size).toBe(0);
    },
  );
});
