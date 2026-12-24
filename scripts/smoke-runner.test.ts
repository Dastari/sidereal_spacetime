import { describe, expect, it } from "vitest";
import {
  parseSmokeGroups,
  SMOKE_GROUP_NAMES,
  SmokeStepRunner,
  waitForServerTicks,
} from "./smoke-runner";

describe("smoke-runner (#970)", () => {
  it("parses default, comma-separated, repeated, and all group selectors", () => {
    expect(parseSmokeGroups([])).toEqual([...SMOKE_GROUP_NAMES]);
    expect(parseSmokeGroups(["--group", "combat"])).toEqual(["combat"]);
    expect(parseSmokeGroups(["--group=station,ships"])).toEqual([
      "station",
      "ships",
    ]);
    expect(
      parseSmokeGroups(["--group", "combat", "--group=station,combat"]),
    ).toEqual(["combat", "station"]);
    expect(parseSmokeGroups(["--group", "all"])).toEqual([
      ...SMOKE_GROUP_NAMES,
    ]);
    expect(() => parseSmokeGroups(["--group", "bogus"])).toThrow(
      /Unknown smoke group/,
    );
    expect(() => parseSmokeGroups(["--group"])).toThrow(/requires a group/);
  });

  it("prints step start/end timings and continues collecting faults across steps", async () => {
    const lines: string[] = [];
    let clock = 1000;
    const runner = new SmokeStepRunner({
      log: (line) => lines.push(line),
      now: () => clock,
    });

    const a = await runner.step("combat", "first-step", async () => {
      clock += 250;
      return "ok";
    });
    const b = await runner.step("combat", "failing-step", async () => {
      clock += 1500;
      throw new Error("boom in step two");
    });
    const c = await runner.step("station", "after-fault", async () => {
      clock += 100;
      return 42;
    });

    expect(a).toEqual({ ok: true, value: "ok" });
    expect(b.ok).toBe(false);
    expect(c).toEqual({ ok: true, value: 42 });
    expect(runner.faults()).toHaveLength(1);
    expect(lines).toEqual([
      "[smoke:combat] START first-step",
      "[smoke:combat] PASS first-step (0.25s)",
      "[smoke:combat] START failing-step",
      "[smoke:combat] FAIL failing-step (1.50s): boom in step two",
      "[smoke:station] START after-fault",
      "[smoke:station] PASS after-fault (0.10s)",
    ]);
    const report = runner.formatReport();
    expect(report).toContain("2 passed, 1 failed, 0 skipped");
    expect(report).toContain("[combat] failing-step (1.50s): boom in step two");
  });

  it("measures waits in server ticks even when wall-clock time is slow", async () => {
    let wall = 0;
    let tick = 100n;
    let polls = 0;
    // Simulate a heavily loaded machine: 1 server tick every 5 seconds of wall time!
    // Wall-clock elapsed reaches 25s (past an old 20s timeout), while only 5 ticks pass.
    const result = await waitForServerTicks({
      done: () => tick >= 105n,
      message: "slow machine drone hit",
      readTick: () => tick,
      maxTicks: 20n,
      stallMs: 30_000,
      maxWallMs: 120_000,
      pollMs: 1,
      now: () => wall,
      sleep: async () => {
        polls++;
        wall += 5_000;
        tick += 1n;
      },
    });
    expect(polls).toBe(5);
    expect(result.elapsedTicks).toBe(5n);
    expect(result.elapsedWallMs).toBe(25_000);
  });

  it("fails once the server tick budget is exhausted or when ticks stall", async () => {
    let wall = 0;
    let tick = 10n;
    await expect(
      waitForServerTicks({
        done: () => false,
        message: "never happens",
        readTick: () => tick,
        maxTicks: 4n,
        stallMs: 60_000,
        now: () => wall,
        sleep: async () => {
          wall += 50;
          tick += 1n;
        },
        diagnostics: () => "health=100",
      }),
    ).rejects.toThrow(/ticks=4\/4.*health=100/);

    let stallWall = 0;
    await expect(
      waitForServerTicks({
        done: () => false,
        message: "stalled server",
        readTick: () => 50n,
        maxTicks: 100n,
        stallMs: 500,
        now: () => stallWall,
        sleep: async () => {
          stallWall += 200;
        },
      }),
    ).rejects.toThrow(/server-tick-stalled/);
  });
});
