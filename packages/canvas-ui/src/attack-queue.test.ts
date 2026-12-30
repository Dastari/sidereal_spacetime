import { describe, expect, test, vi } from "vitest";
import {
  attackQueueRect,
  attackQueueRevision,
  drawAttackQueuePanel,
  type AttackQueueHudState,
} from "./attack-queue";
import { kitFixture } from "./kit/test-fixture";

const sampleQueue: AttackQueueHudState = {
  active: { id: "pirate-1", name: "Jackal Raider", distance: "340 m" },
  next: { id: "pirate-2", name: "Corsair Scout", distance: "620 m" },
  remainingCount: 2,
  total: 3,
  status: "Engaging",
  assignedCount: 2,
  note: "Added 3 targets",
};

describe("attack-queue canvas HUD panel", () => {
  test("draws nothing when queue is empty and has no note", () => {
    const f = kitFixture(1280, 720);
    let drawn: ReturnType<typeof drawAttackQueuePanel>;
    f.ui.draw = () => {
      drawn = drawAttackQueuePanel(
        f.ui,
        attackQueueRect(1280, 64, {
          remainingCount: 0,
          total: 0,
          status: "Idle",
          assignedCount: 0,
        }),
        {
          remainingCount: 0,
          total: 0,
          status: "Idle",
          assignedCount: 0,
        },
      );
    };
    f.paint();
    expect(drawn).toBeUndefined();
    expect(f.has("attack-queue-skip")).toBe(false);
    expect(f.has("attack-queue-clear")).toBe(false);
  });

  test("renders active target, queue controls, and triggers skip, clear, and select actions", () => {
    const f = kitFixture(1280, 720);
    const skip = vi.fn();
    const clear = vi.fn();
    const select = vi.fn();
    const rect = attackQueueRect(1280, 64, sampleQueue);
    f.ui.draw = () => {
      drawAttackQueuePanel(f.ui, rect, sampleQueue, { skip, clear, select });
    };
    f.paint();

    expect(f.has("attack-queue-active")).toBe(true);
    expect(f.has("attack-queue-skip")).toBe(true);
    expect(f.has("attack-queue-clear")).toBe(true);

    f.click("attack-queue-active");
    expect(select).toHaveBeenCalledWith("pirate-1");

    f.click("attack-queue-skip");
    expect(skip).toHaveBeenCalledTimes(1);

    f.click("attack-queue-clear");
    expect(clear).toHaveBeenCalledTimes(1);
  });

  test("revision string changes when active target, count, or status changes", () => {
    const base = attackQueueRevision(sampleQueue);
    expect(
      attackQueueRevision({ ...sampleQueue, status: "Tracking" }),
    ).not.toBe(base);
    expect(
      attackQueueRevision({ ...sampleQueue, remainingCount: 1, total: 2 }),
    ).not.toBe(base);
    expect(attackQueueRevision(undefined)).toBe("");
  });
});
