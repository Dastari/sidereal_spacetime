import { describe, expect, it, vi } from "vitest";
import {
  runSmokePhase,
  sendSeatedPilotIntent,
  STALE_SHIP_POWER_MESSAGE,
  waitForFreshShipPowerTick,
} from "./smoke-phase";

function makeConn(initialTick = 10n) {
  let tick = initialTick;
  let corePowered = true;
  const insertCbs = new Set<() => void>();
  const updateCbs = new Set<() => void>();
  const setIntent = vi.fn(async (_args: Record<string, unknown>) => {});

  const conn = {
    db: {
      ownCharacters: {
        iter: () => [{ id: "char-1", shipId: "ship-1" }],
      },
      ownAuthoredFlights: {
        iter: () => [
          {
            shipId: "ship-1",
            seatState: "seated",
            active: true,
            flightAdmitted: true,
            stationRevision: 3n,
          },
        ],
      },
      ownShipPower: {
        shipId: {
          find: (id: string) =>
            id === "ship-1" ? { shipId: id, tick, corePowered } : undefined,
        },
        onInsert: (cb: () => void) => insertCbs.add(cb),
        removeOnInsert: (cb: () => void) => insertCbs.delete(cb),
        onUpdate: (cb: () => void) => updateCbs.add(cb),
        removeOnUpdate: (cb: () => void) => updateCbs.delete(cb),
      },
      ownAuthoredFlightPhysics: {
        shipId: {
          find: (id: string) =>
            id === "ship-1" ? { shipId: id, status: "ready" } : undefined,
        },
      },
    },
    reducers: {
      setIntent,
    },
  } as any;

  return {
    conn,
    setIntent,
    insertCbs,
    updateCbs,
    advanceTick(nextTick: bigint, powered = true) {
      tick = nextTick;
      corePowered = powered;
      for (const cb of [...updateCbs]) cb();
    },
  };
}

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
      if (calls === 1) {
        setTimeout(() => f.advanceTick(102n, true), 5);
        throw Object.assign(new Error(STALE_SHIP_POWER_MESSAGE), {
          name: "SenderError",
        });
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
    expect(f.setIntent).toHaveBeenCalledTimes(2);
    expect(f.setIntent.mock.calls[0]?.[0]).toMatchObject({ sequence: 1n });
    expect(f.setIntent.mock.calls[1]?.[0]).toMatchObject({ sequence: 2n });

    // Case 2: real authority rejection ("Occupy the control station to pilot") must fail IMMEDIATELY without retry.
    f.setIntent.mockReset();
    f.setIntent.mockRejectedValueOnce(
      Object.assign(new Error("Occupy the control station to pilot"), {
        name: "SenderError",
      }),
    );
    setTimeout(() => f.advanceTick(103n, true), 5);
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
});
