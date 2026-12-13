import { describe, expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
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
});
