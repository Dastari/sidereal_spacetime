import { describe, expect, it, vi } from "vitest";
import {
  aimAndFire,
  callOnFreshShipPower,
  enterNativePilotSeatFresh,
  holdWalkUntil,
  runSmokePhase,
  sendSeatedPilotIntent,
  LATE_COMMAND_MESSAGE,
  STALE_SHIP_POWER_MESSAGE,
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
  const charUpdateCbs = new Set<() => void>();
  const flightUpdateCbs = new Set<() => void>();
  const physicsUpdateCbs = new Set<() => void>();
  const actor = {
    id: "char-1",
    shipId: "ship-1",
    localX: 0,
    localY: 3.625,
    sprinting: false,
  };
  const setIntent = vi.fn(async (_args: Record<string, unknown>) => {});
  const enterAuthoredPilot = vi.fn(async (_args: Record<string, unknown>) => {
    flight.seatState = "seated";
    for (const cb of [...flightUpdateCbs]) cb();
  });

  const conn = {
    db: {
      ownCharacters: {
        iter: () => [actor],
        onInsert: (cb: () => void) => charUpdateCbs.add(cb),
        removeOnInsert: (cb: () => void) => charUpdateCbs.delete(cb),
        onUpdate: (cb: () => void) => charUpdateCbs.add(cb),
        removeOnUpdate: (cb: () => void) => charUpdateCbs.delete(cb),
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
    actor,
    flight,
    physics,
    setIntent,
    enterAuthoredPilot,
    insertCbs,
    updateCbs,
    charUpdateCbs,
    flightUpdateCbs,
    physicsUpdateCbs,
    updateActor(patch: Partial<typeof actor>) {
      Object.assign(actor, patch);
      for (const cb of [...charUpdateCbs]) cb();
    },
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

  it("steers again ONLY after an exact stale-power refusal, while the row of the power stays the same", async () => {
    const f = makeConn(100n);
    let seq = 0n;
    const nextSequence = () => ++seq;

    // Case 1: refused twice because the server is behind -> sends again with a fresh sequence.
    let calls = 0;
    f.setIntent.mockImplementation(async () => {
      calls++;
      if (calls <= 2) {
        throw Object.assign(
          new Error(
            calls === 1 ? STALE_SHIP_POWER_MESSAGE : LATE_COMMAND_MESSAGE,
          ),
          { name: "SenderError" },
        );
      }
    });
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

  it("enterNativePilotSeatFresh waits for flight, physics and power, not for a newer tick", async () => {
    const f = makeConn(50n, { seatState: "none", physicsStatus: "pending" });
    f.advanceTick(50n, false);
    const pending = enterNativePilotSeatFresh({
      phase: "alpha:hull-collision:enter-pilot",
      conn: f.conn,
      timeoutMs: 2000,
    });
    await Promise.resolve();
    expect(f.enterAuthoredPilot).not.toHaveBeenCalled();
    f.setPhysicsStatus("ready");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(f.enterAuthoredPilot).not.toHaveBeenCalled();
    // Power comes back. Somebody beside the helm sees the same tick for as long as nothing changes.
    f.advanceTick(50n, true);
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

  it("enterNativePilotSeatFresh retries strictly on exact stale-power with fresh operationId without re-walking", async () => {
    const f = makeConn(200n, { seatState: "none" });
    const walkToApproach = vi.fn(async () => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let calls = 0;
    f.enterAuthoredPilot.mockImplementation(async () => {
      calls++;
      if (calls === 1) {
        // The row can be away for a moment. The next attempt waits until it is back.
        f.clearPowerRow();
        setTimeout(() => f.advanceTick(200n, true), 150);
        throw Object.assign(new Error(STALE_SHIP_POWER_MESSAGE), {
          name: "SenderError",
        });
      }
      f.flight.seatState = "seated";
      for (const cb of [...f.flightUpdateCbs]) cb();
    });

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
    f.enterAuthoredPilot.mockImplementation(async () => {
      throw Object.assign(new Error(STALE_SHIP_POWER_MESSAGE), {
        name: "SenderError",
      });
    });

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
    "Step closer to the helm",
    "Pilot station revision conflict",
  ])(
    "enterNativePilotSeatFresh immediately rethrows non-stale authority rejection %s without retry",
    async (message) => {
      const f = makeConn(400n, { seatState: "none" });
      f.enterAuthoredPilot.mockRejectedValueOnce(
        Object.assign(new Error(message), { name: "SenderError" }),
      );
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

  it("callOnFreshShipPower retries strictly on stale/late-command power and never retries offline computer refusals (#3246)", async () => {
    const f = makeConn(500n);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      let calls = 0;
      const ask = vi.fn(async () => {
        calls++;
        if (calls === 1)
          throw Object.assign(new Error(STALE_SHIP_POWER_MESSAGE), {
            name: "SenderError",
          });
        if (calls === 2)
          throw Object.assign(new Error(LATE_COMMAND_MESSAGE), {
            name: "SenderError",
          });
        return "ok";
      });
      await expect(
        callOnFreshShipPower({
          phase: "station-pad:request-berth",
          conn: f.conn,
          call: ask,
          maxAttempts: 4,
        }),
      ).resolves.toBe("ok");
      expect(ask).toHaveBeenCalledTimes(3);

      for (const genuine of [
        "Docking requires a working ship computer",
        "Departure requires a working ship computer",
        "Take the pilot seat first",
      ]) {
        const failCall = vi.fn(async () => {
          throw Object.assign(new Error(genuine), { name: "SenderError" });
        });
        await expect(
          callOnFreshShipPower({
            phase: "station-pad:request-berth",
            conn: f.conn,
            call: failCall,
            maxAttempts: 4,
          }),
        ).rejects.toThrow(genuine);
        expect(failCall).toHaveBeenCalledTimes(1);
      }
    } finally {
      warn.mockRestore();
    }
  });

  it("holdWalkUntil wakes on ownCharacters updates and reports position/sprint diagnostics on timeout (#3216)", async () => {
    const f = makeConn(600n);
    let seq = 0n;
    const nextSequence = () => ++seq;
    f.setIntent.mockImplementationOnce(async () => {
      setTimeout(() => f.updateActor({ localX: 0.05, sprinting: true }), 5);
    });
    await holdWalkUntil({
      conn: f.conn,
      nextSequence,
      walk: { dx: 0.1, dy: 0, sprint: true },
      done: () => f.actor.sprinting && f.actor.localX > 0,
      message: "authoritative sprint displacement",
      timeoutMs: 1000,
    });
    expect(f.setIntent).toHaveBeenCalledTimes(1);
    expect(f.charUpdateCbs.size).toBe(0);

    // Timeout carries actionable position/sprint diagnostics (e.g. wall pin at x=1.75).
    f.updateActor({ localX: 1.75, sprinting: false });
    await expect(
      holdWalkUntil({
        conn: f.conn,
        nextSequence,
        walk: { dx: 1, dy: 0, sprint: true },
        done: () => f.actor.sprinting && f.actor.localX > 0,
        message: "authoritative sprint displacement",
        timeoutMs: 60,
        heartbeatMs: 30,
        pollMs: 10,
      }),
    ).rejects.toThrow(
      /Timeout: authoritative sprint displacement .*"lastPos":\[1\.75,3\.625\].*"sprinting":false/,
    );
    expect(f.charUpdateCbs.size).toBe(0);
  });
});
