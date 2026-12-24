import { describe, expect, it } from "vitest";
import { prefabById, SHIP_PLANS } from "@sidereal/content/prefabs";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabSeatPresentation } from "./seat-presentation";

describe("prefabSeatPresentation", () => {
  it("caches derived seat and helm layouts across repeated lookups for the same ship", () => {
    const wren = prefabById("fed.s.wren");
    expect(wren).toBeDefined();
    const catalog = defaultPrefabComponentCatalog();
    const ship = { doc: wren!, catalog };

    const first = prefabSeatPresentation(ship, 0, 0);
    const second = prefabSeatPresentation(ship, 0, 0);
    expect(second).toEqual(first);

    // Repeated lookups in a 20 Hz flight loop stay sub-millisecond once cached.
    const start = performance.now();
    for (let i = 0; i < 40; i++) {
      expect(prefabSeatPresentation(ship, 0, 0)).toEqual(first);
    }
    expect(performance.now() - start).toBeLessThan(50);
  });

  it("sits the pilot on the chair in front of the console", () => {
    const plan = SHIP_PLANS.find((p) => p.id === "fed.s.wren-plan")!;
    const catalog = defaultPrefabComponentCatalog();
    const [x, y] = plan.mounts.find((m) => m.id === "helm")!.at;
    const [ox, oy] = prefabOrigin(plan);
    const at = (doc: typeof plan, px: number) =>
      prefabSeatPresentation({ doc, catalog }, -(y + 0.5 - oy), px - ox);
    const withChair = {
      ...plan,
      fixtures: [
        ...plan.fixtures!,
        {
          id: "chair",
          design: "shipyard.equipment.pilot-seat",
          at: [x - 1, y] as [number, number],
          facing: "fore",
        } as const,
      ],
    };
    expect(at(plan, x + 0.5)).toBeDefined();
    expect(at(withChair, x + 0.5)).toBeUndefined();
    expect(at(withChair, x - 0.5)).toMatchObject({ facing: 0, lean: 0 });
  });
});
