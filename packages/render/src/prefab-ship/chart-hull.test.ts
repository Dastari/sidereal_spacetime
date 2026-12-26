import { it, expect, vi } from "vitest";
import { chartDesign, chartHull } from "./chart-hull";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";

it("draws public ship and platform silhouettes once per immutable design", () => {
  const fill = vi.fn();
  const ctx = new Proxy(
    { fill },
    { get: (t, k) => Reflect.get(t, k) ?? vi.fn() },
  );
  const createElement = vi.fn(() => ({ getContext: () => ctx }));
  vi.stubGlobal("document", { createElement });
  try {
    const design = {
      doc: prefabById("fed.l.bastion")!,
      catalog: defaultPrefabComponentCatalog(),
    };
    expect(chartHull("ship")).toBeUndefined();
    const first = chartHull("ship", design);
    expect(first).toBeDefined();
    expect(fill).toHaveBeenCalled();
    expect(chartHull("ship", design)).toBe(first);
    expect(chartHull("ship", { ...design, doc: { ...design.doc } })).not.toBe(
      first,
    );
    const station = chartHull("sentinel");
    expect(station).toBeDefined();
    expect(chartHull("sentinel")).toBe(station);
    expect(createElement).toHaveBeenCalledTimes(3);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("shows what the owner changed on the outside, worked out once", () => {
  const plain = chartDesign("prefab:fed.s.wren-plan", 1n)!,
    green = chartDesign("prefab:fed.s.wren-plan;theme=aurelian", 1n)!;
  expect(plain.theme).not.toBe("aurelian");
  expect(green.theme).toBe("aurelian");
  expect(chartDesign("prefab:fed.s.wren-plan;theme=aurelian", 1n)).toBe(green);
});
