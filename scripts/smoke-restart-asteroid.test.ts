import { describe, expect, it } from "vitest";
import {
  isWithinActorDiscovery,
  readOperatorBodyMotion,
  verifyMovingAsteroidRestart,
  type OperatorSqlReader,
  type VisibleBodySample,
} from "./smoke-restart-asteroid";

const makeWait =
  (step?: () => void) => async (fn: () => boolean, msg: string) => {
    for (let i = 0; i < 20; i++) {
      if (fn()) return;
      step?.();
    }
    throw new Error("Timeout: " + msg);
  };

describe("smoke moving asteroid restart proof (#355)", () => {
  it("verifies immediate restart through both operator inspection and ordinary actor discovery within 400 m", async () => {
    let tick = 100n;
    const sql: OperatorSqlReader = () => [
      {
        body_id: "body-approach-rock",
        system_id: "sys-1",
        x: 0,
        y: 120,
        vy: 1.8,
        server_tick: tick.toString(),
      },
    ];
    const visible: VisibleBodySample[] = [
      { id: "body-star", tick: 100n, vy: 0 },
      { id: "body-approach-rock", tick: 101n, vy: 1.8 },
    ];
    const result = await verifyMovingAsteroidRestart({
      movingRockId: "body-approach-rock",
      sql,
      readObserverMotion: () => ({ systemId: "sys-1", x: 0, y: 0 }),
      readVisibleBodies: () => visible,
      wait: makeWait(() => {
        tick += 1n;
      }),
    });
    expect(result.mode).toBe("immediate-visible");
    expect(result.distanceM).toBeCloseTo(120);
    expect(BigInt(result.nextTick)).toBeGreaterThan(BigInt(result.firstTick));
  });

  it("proves delayed restart persistence via operator SQL when asteroid drifted outside 400 m and verifies no discovery leak", async () => {
    let tick = 5000n;
    const sql: OperatorSqlReader = () => [
      {
        body_id: "body-approach-rock",
        system_id: "sys-1",
        x: 0,
        y: 623,
        vy: 1.5,
        server_tick: tick.toString(),
      },
    ];
    // Only charted/nearby bodies appear in ordinary actor views; the drifted rock does not.
    const visible: VisibleBodySample[] = [
      { id: "body-star", tick: 5001n, vy: 0 },
    ];
    const result = await verifyMovingAsteroidRestart({
      movingRockId: "body-approach-rock",
      sql,
      readObserverMotion: () => ({ systemId: "sys-1", x: 0, y: 0 }),
      readVisibleBodies: () => visible,
      wait: makeWait(() => {
        tick += 1n;
      }),
    });
    expect(result.mode).toBe("delayed-outside-discovery");
    expect(result.distanceM).toBeCloseTo(623);
    expect(result.vy).toBeGreaterThan(0);
    expect(BigInt(result.nextTick)).toBeGreaterThan(BigInt(result.firstTick));
  });

  it("fails if an out-of-range asteroid leaks into ordinary actor discovery", async () => {
    let tick = 5000n;
    const sql: OperatorSqlReader = () => [
      {
        body_id: "body-approach-rock",
        system_id: "sys-1",
        x: 0,
        y: 623,
        vy: 1.5,
        server_tick: tick.toString(),
      },
    ];
    await expect(
      verifyMovingAsteroidRestart({
        movingRockId: "body-approach-rock",
        sql,
        readObserverMotion: () => ({ systemId: "sys-1", x: 0, y: 0 }),
        readVisibleBodies: () => [
          { id: "body-star", tick: 5001n, vy: 0 },
          { id: "body-approach-rock", tick: 5001n, vy: 1.5 },
        ],
        wait: makeWait(() => {
          tick += 1n;
        }),
      }),
    ).rejects.toThrow(/leaked out-of-range asteroid/);
  });

  it("fails if the moving asteroid lost momentum or stopped advancing ticks after restart", async () => {
    const sql: OperatorSqlReader = () => [
      {
        body_id: "body-approach-rock",
        system_id: "sys-1",
        x: 0,
        y: 623,
        vy: 0,
        server_tick: "5000",
      },
    ];
    await expect(
      verifyMovingAsteroidRestart({
        movingRockId: "body-approach-rock",
        sql,
        readObserverMotion: () => ({ systemId: "sys-1", x: 0, y: 0 }),
        readVisibleBodies: () => [{ id: "body-star", tick: 5000n, vy: 0 }],
        wait: makeWait(),
      }),
    ).rejects.toThrow(/moving asteroid row persisted in body_world_motion/);
  });

  it("rejects unsafe body ids and checks cross-system discovery boundaries", () => {
    expect(() => readOperatorBodyMotion(() => [], "bad'id")).toThrow(
      /Invalid moving asteroid body id/,
    );
    expect(
      isWithinActorDiscovery(
        { systemId: "sys-1", x: 0, y: 0 },
        { systemId: "sys-2", x: 10, y: 10 },
      ),
    ).toBe(false);
    expect(
      isWithinActorDiscovery(
        { systemId: "sys-1", x: 0, y: 0 },
        { systemId: "sys-1", x: 0, y: 400 },
      ),
    ).toBe(true);
    expect(
      isWithinActorDiscovery(
        { systemId: "sys-1", x: 0, y: 0 },
        { systemId: "sys-1", x: 0, y: 401 },
      ),
    ).toBe(false);
  });
});
