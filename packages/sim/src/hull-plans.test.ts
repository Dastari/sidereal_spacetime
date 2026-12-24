import { describe, expect, it } from "vitest";
import { G } from "@sidereal/content/construction-grammar";
import { FACTION_SHUTTLES, SHUTTLE_PLAN } from "@sidereal/content/prefabs";
import {
  prefabBounds,
  validateShipPrefab,
  volumeGeometry,
} from "@sidereal/content/ship-prefab";
import { prefabComponentCatalogFor } from "./prefab-catalog";
import {
  HULL_PLAN_REQUIREMENTS,
  canUseHullPlanSize,
  hullPlanProgress,
  ownedHullPlans,
} from "./hull-plans";

const catalog = prefabComponentCatalogFor("ship-components-v1@1");

describe("hull plans and size XS (#987)", () => {
  it("defines XS as 10 x 6 m with SM max mount and no mount-count cap", () => {
    expect(G.blueprintSizeClasses.XS).toEqual({
      label: "Extra small",
      maxCells: [10, 6],
      maxMount: "SM",
      maxDecks: 1,
    });
  });

  it("tests every approved shuttle against XS 10 x 6 m without modifying shuttles", () => {
    // 5 shuttles fit XS 10 x 6 m cleanly; Quint (cry.s.shuttle-plan) is 10 x 8 m due to its side spikes.
    const fitting = [
      SHUTTLE_PLAN,
      ...FACTION_SHUTTLES.filter((s) => s.id !== "cry.s.shuttle-plan"),
    ];
    expect(fitting).toHaveLength(5);

    for (const doc of fitting) {
      const [x0, y0, x1, y1] = prefabBounds(doc.volumes.map(volumeGeometry));
      expect(x1 - x0, `${doc.id} length`).toBeLessThanOrEqual(10);
      expect(y1 - y0, `${doc.id} width`).toBeLessThanOrEqual(6);
      const issues = validateShipPrefab(
        { ...doc, sizeClass: "XS" },
        catalog,
      ).filter(
        (i) =>
          i.severity === "error" &&
          (i.code === "blueprint.size-class" ||
            i.code === "mount.size-class" ||
            i.code === "structure.extent"),
      );
      expect(issues, `${doc.id} under XS`).toEqual([]);
    }

    // Report fact: Quint (cry.s.shuttle-plan) is 10 x 8 m (exceeds 10 x 6 m width by 2 m).
    const quint = FACTION_SHUTTLES.find((s) => s.id === "cry.s.shuttle-plan")!;
    const [qx0, qy0, qx1, qy1] = prefabBounds(
      quint.volumes.map(volumeGeometry),
    );
    expect([qx1 - qx0, qy1 - qy0]).toEqual([10, 8]);
    const quintIssues = validateShipPrefab(
      { ...quint, sizeClass: "XS" },
      catalog,
    ).filter((i) => i.severity === "error");
    expect(
      quintIssues.some((i) =>
        /10 x 8 m; size XS allows 10 x 6 m/.test(i.message),
      ),
    ).toBe(true);
  });

  it("gates plans above S to testers and always lets owners edit existing larger ships within size", () => {
    // Non-tester sees only XS and S.
    expect(ownedHullPlans("XL", false)).toEqual(["XS", "S"]);
    const nonTesterStatus = hullPlanProgress({
      highestPlan: "S",
      xpSinceUnlock: 50_000,
      trialDeliveredKg: 20_000,
      researchDelivered: 0,
      skillRanks: [5, 5],
      canUseAboveS: false,
    });
    expect(nonTesterStatus.gatedAboveS).toBe(true);
    expect(nonTesterStatus.next).toBeUndefined();

    // Existing L ship owned by a non-tester with only S plan: edits keeping L (or shrinking) succeed.
    expect(
      canUseHullPlanSize({
        currentSizeClass: "L",
        targetSizeClass: "L",
        highestPlan: "S",
        canUseAboveS: false,
      }),
    ).toEqual({ ok: true });
    expect(
      canUseHullPlanSize({
        currentSizeClass: "L",
        targetSizeClass: "M",
        highestPlan: "S",
        canUseAboveS: false,
      }),
    ).toEqual({ ok: true });

    // Sizing up from S -> M or creating a new M ship requires tester gate + M plan.
    expect(
      canUseHullPlanSize({
        currentSizeClass: "S",
        targetSizeClass: "M",
        highestPlan: "S",
        canUseAboveS: false,
      }).ok,
    ).toBe(false);
    expect(
      canUseHullPlanSize({
        currentSizeClass: "S",
        targetSizeClass: "M",
        highestPlan: "S",
        canUseAboveS: true,
      }).ok,
    ).toBe(false);
    expect(
      canUseHullPlanSize({
        currentSizeClass: "S",
        targetSizeClass: "M",
        highestPlan: "M",
        canUseAboveS: true,
      }),
    ).toEqual({ ok: true });
  });

  it("tracks missing XP, skill ranks, and crafted trial / research work accurately for M, L, XL", () => {
    const partial = hullPlanProgress({
      highestPlan: "S",
      xpSinceUnlock: 4_500,
      trialDeliveredKg: 800,
      researchDelivered: 0,
      skillRanks: [2, 1, 0],
      canUseAboveS: true,
    });
    expect(partial.next?.plan).toBe("M");
    expect(partial.next?.canClaim).toBe(false);
    expect(partial.next?.missing).toHaveLength(3);

    const readyByTrial = hullPlanProgress({
      highestPlan: "S",
      xpSinceUnlock: HULL_PLAN_REQUIREMENTS.M.xpSincePrevious,
      trialDeliveredKg: HULL_PLAN_REQUIREMENTS.M.trialKg,
      researchDelivered: 0,
      skillRanks: [
        HULL_PLAN_REQUIREMENTS.M.skillRankRequired,
        HULL_PLAN_REQUIREMENTS.M.skillRankRequired,
        0,
      ],
      canUseAboveS: true,
    });
    expect(readyByTrial.next?.canClaim).toBe(true);
    expect(readyByTrial.next?.missing).toEqual([]);
  });
});
