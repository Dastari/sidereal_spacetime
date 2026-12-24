import { describe, expect, it } from "vitest";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { editVessel, PLAYER_PROFILE, type VesselCommand } from "./vessel-edit";
import { planDesignUpgrade } from "./ship-design-upgrade";

const catalog = defaultPrefabComponentCatalog();

describe("planDesignUpgrade (#1065)", () => {
  it("returns undefined when the design is already on the latest revision", () => {
    expect(
      planDesignUpgrade({
        current: WREN_PLAN,
        latest: WREN_PLAN,
        catalog,
        base: WREN_PLAN,
      }),
    ).toBeUndefined();
  });

  it("replays player edits cleanly onto a newer revision of the same design", () => {
    const cmds: VesselCommand[] = [
      { do: "remove", id: "locker-a" },
      { do: "remove", id: "locker-b" },
      { do: "move", id: "table", at: [5.9, 1] },
      {
        do: "place",
        id: "b1-1",
        what: "crew-bunk.sm",
        at: [6, 3],
        turn: "starboard",
      },
    ];
    const edited = editVessel(WREN_PLAN, cmds, {
      catalog,
      profile: PLAYER_PROFILE,
    });
    if (!edited.ok) throw Error("Expected edit to succeed");
    // Simulate a newer revision r2 of WREN_PLAN with an upgraded reactor/mount elsewhere.
    const latest = {
      ...WREN_PLAN,
      revision: WREN_PLAN.revision + 1,
      mounts: WREN_PLAN.mounts.map((m) =>
        m.id === "guns-a" || m.id === "guns-b"
          ? { ...m, component: "flak-cannon.sm" }
          : m,
      ),
    };
    const plan = planDesignUpgrade({
      current: edited.document,
      latest,
      catalog,
      base: WREN_PLAN,
      history: [cmds],
    })!;
    expect(plan).toBeDefined();
    expect(plan.canApply).toBe(true);
    expect(plan.conflicts).toEqual([]);
    expect(plan.buildProblem).toBeUndefined();
    expect(plan.fromRevision).toBe(WREN_PLAN.revision);
    expect(plan.toRevision).toBe(WREN_PLAN.revision + 1);
    expect(plan.whatsNew.length).toBeGreaterThan(0);
    // Player's second bunk is kept AND the newer design's flak cannons are kept!
    expect(
      plan.merged.mounts.filter((m) => m.component === "crew-bunk.sm"),
    ).toHaveLength(2);
    expect(
      plan.merged.mounts.filter((m) => m.component === "flak-cannon.sm"),
    ).toHaveLength(2);
  });

  it("reports every conflict with its reason when a player edit no longer fits", () => {
    const cmds: VesselCommand[] = [
      { do: "remove", id: "locker-a" },
      { do: "remove", id: "locker-b" },
      { do: "move", id: "table", at: [5.9, 1] },
      {
        do: "place",
        id: "b1-1",
        what: "crew-bunk.sm",
        at: [6, 3],
        turn: "starboard",
      },
    ];
    const edited = editVessel(WREN_PLAN, cmds, {
      catalog,
      profile: PLAYER_PROFILE,
    });
    if (!edited.ok) throw Error("Expected edit to succeed");
    // Newer revision puts a permanent machine on [6, 3] where the player placed their extra bunk.
    const latest = {
      ...WREN_PLAN,
      revision: WREN_PLAN.revision + 1,
      mounts: [
        ...WREN_PLAN.mounts,
        {
          id: "new-battery",
          component: "battery.sm",
          attach: "interior" as const,
          at: [6, 3] as [number, number],
          normal: "starboard" as const,
        },
      ],
    };
    const plan = planDesignUpgrade({
      current: edited.document,
      latest,
      catalog,
      base: WREN_PLAN,
      history: [cmds],
    })!;
    expect(plan.canApply).toBe(false);
    expect(plan.conflicts).toHaveLength(1);
    expect(plan.conflicts[0]!.label).toMatch(/Crew bunk/i);
    expect(plan.conflicts[0]!.reason).toBeTruthy();
  });

  it("falls back to recorded ship_build history when the base revision is no longer bundled", () => {
    const history: VesselCommand[][] = [
      [{ do: "remove", id: "locker-a" }],
      [{ do: "move", id: "shower", at: [8.2, 2.9] }],
    ];
    let current = WREN_PLAN;
    for (const batch of history) {
      const next = editVessel(current, batch, {
        catalog,
        profile: PLAYER_PROFILE,
      });
      if (!next.ok) throw Error("Expected history step to succeed");
      current = next.document;
    }
    const latest = { ...WREN_PLAN, revision: WREN_PLAN.revision + 1 };
    const plan = planDesignUpgrade({
      current,
      latest,
      catalog,
      history,
    })!;
    expect(plan.canApply).toBe(true);
    expect(plan.applied).toHaveLength(2);
    expect(plan.merged.fixtures?.some((f) => f.id === "locker-a")).toBe(false);
  });
});
