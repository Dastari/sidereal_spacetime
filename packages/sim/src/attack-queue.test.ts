import { describe, expect, test } from "vitest";
import {
  MAX_ATTACK_QUEUE_TARGETS,
  appendAttackTargets,
  computerAttackWeaponEligibility,
  orderComputerAttackMounts,
  pruneAttackTargets,
  removeAttackTarget,
  selectContactsInScreenBox,
  skipCurrentAttackTarget,
} from "./attack-queue";

describe("attack-queue pure rules", () => {
  test("appends unique targets in order, deduplicates, and caps queue length", () => {
    const first = appendAttackTargets([], ["ship-a", "ship-b", "ship-a", ""]);
    expect(first).toEqual({
      targets: ["ship-a", "ship-b"],
      added: ["ship-a", "ship-b"],
      duplicates: 1,
      truncated: 0,
    });

    const second = appendAttackTargets(
      first.targets,
      ["ship-b", "ship-c", "ship-d", "ship-e"],
      4,
    );
    expect(second).toEqual({
      targets: ["ship-a", "ship-b", "ship-c", "ship-d"],
      added: ["ship-c", "ship-d"],
      duplicates: 1,
      truncated: 1,
    });
    expect(MAX_ATTACK_QUEUE_TARGETS).toBe(24);
  });

  test("skips current target, removes specific target, and prunes invalid contacts cleanly", () => {
    expect(skipCurrentAttackTarget(["a", "b", "c"])).toEqual({
      skipped: "a",
      targets: ["b", "c"],
    });
    expect(skipCurrentAttackTarget([])).toEqual({
      skipped: undefined,
      targets: [],
    });
    expect(removeAttackTarget(["a", "b", "c"], "b")).toEqual(["a", "c"]);

    const pruned = pruneAttackTargets(["a", "b", "c", "b"], (id) =>
      id === "b" ? "Target destroyed" : undefined,
    );
    expect(pruned).toEqual({
      targets: ["a", "c"],
      removed: [{ id: "b", reason: "Target destroyed" }],
    });
  });

  test("enforces manual hold-release for railguns and lasers and automation rules", () => {
    expect(
      computerAttackWeaponEligibility(
        {
          kind: "autocannon",
          crew: { automation: "computer" },
          weapon: { class: "ballistic" },
        },
        0,
      ),
    ).toEqual({ eligible: true, requiresLock: false });

    expect(
      computerAttackWeaponEligibility(
        {
          kind: "railgun",
          crew: { automation: "manual" },
          weapon: { class: "ballistic" },
        },
        1500,
      ),
    ).toMatchObject({ eligible: false });

    expect(
      computerAttackWeaponEligibility(
        {
          kind: "laser-cannon",
          crew: { automation: "computer" },
          weapon: { class: "energy" },
        },
        0,
      ),
    ).toMatchObject({ eligible: false, reason: "Manual charged weapon" });

    expect(
      computerAttackWeaponEligibility(
        {
          kind: "missile-pod",
          crew: { automation: "computer" },
          weapon: { class: "missile" },
        },
        0,
      ),
    ).toEqual({ eligible: true, requiresLock: true });

    expect(
      computerAttackWeaponEligibility(
        {
          kind: "torpedo-launcher",
          crew: { automation: "manual" },
          weapon: { class: "missile" },
        },
        0,
      ),
    ).toMatchObject({ eligible: false, reason: "Manual weapon only" });
  });

  test("orders computer-assigned mounts deterministically", () => {
    const ordered = orderComputerAttackMounts([
      { mountId: "m-pod", dpsScore: 300, turret: false, requiresLock: true },
      { mountId: "m-fixed", dpsScore: 120, turret: false, requiresLock: false },
      {
        mountId: "m-turret-b",
        dpsScore: 120,
        turret: true,
        requiresLock: false,
      },
      {
        mountId: "m-turret-a",
        dpsScore: 120,
        turret: true,
        requiresLock: false,
      },
      { mountId: "m-heavy", dpsScore: 260, turret: true, requiresLock: false },
    ]);
    expect(ordered.map((m) => m.mountId)).toEqual([
      "m-heavy",
      "m-turret-a",
      "m-turret-b",
      "m-fixed",
      "m-pod",
    ]);
  });

  test("hit-tests visible contacts in CSS-pixel selection box and sorts nearest first", () => {
    const hits = selectContactsInScreenBox(
      { x: 100, y: 100, w: 200, h: 150 },
      { width: 1280, height: 720 },
      [
        { id: "far", cx: 200, cy: 150, radiusPx: 12, distanceM: 900 },
        { id: "near", cx: 150, cy: 140, radiusPx: 10, distanceM: 350 },
        { id: "edge", cx: 305, cy: 180, radiusPx: 10, distanceM: 500 },
        { id: "outside", cx: 450, cy: 180, radiusPx: 10, distanceM: 120 },
        { id: "offscreen", cx: -20, cy: 150, radiusPx: 30, distanceM: 100 },
        { id: "near", cx: 150, cy: 140, radiusPx: 10, distanceM: 350 },
      ],
    );
    expect(hits).toEqual(["near", "edge", "far"]);
  });
});
