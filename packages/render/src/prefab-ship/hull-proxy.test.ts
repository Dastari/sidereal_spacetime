import { expect, it } from "vitest";
import { prefabById, PREFAB_SHIPS } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { shipStructurePaint } from "@sidereal/content/ship-structure-paint";
import { proxySurface } from "./hull-proxy";
import { every } from "@sidereal/content/test-every";

it("colours the public Wren silhouette without introducing deck objects or loading art", () => {
  const doc = prefabById("fed.s.wren")!;
  const catalog = defaultPrefabComponentCatalog();
  const hull = proxySurface(doc, catalog)!;
  const exterior = proxySurface(
    {
      ...doc,
      mounts: doc.mounts.filter(
        (m) => m.attach === "top" || m.attach === "face",
      ),
    },
    catalog,
  );
  expect(exterior).toEqual(hull);
  expect(hull.indices.length).toBeLessThan(3000);
  expect(hull.colors.length).toBe((hull.positions.length / 3) * 4);
  expect(Math.max(...hull.indices)).toBeLessThan(hull.positions.length / 3);
  expect(
    new Set(hull.colors.filter((_, i) => i % 4 === 0)).size,
  ).toBeGreaterThanOrEqual(5);
  const bare = proxySurface({ ...doc, mounts: [] }, catalog)!;
  expect(bare.indices.length).toBeLessThan(hull.indices.length);
  expect(proxySurface({ ...doc, volumes: [] }, catalog)).toBeUndefined();
});

it("builds a finite cheap exterior for every ship", () =>
  every(PREFAB_SHIPS, (doc) => {
    const surface = proxySurface(doc, defaultPrefabComponentCatalog())!;
    expect(surface.indices.length).toBeGreaterThan(0);
    expect(surface.indices.length % 3).toBe(0);
    expect(surface.positions.every(Number.isFinite)).toBe(true);
    expect(surface.colors.every(Number.isFinite)).toBe(true);
    expect(
      surface.indices.every((index) => index < surface.positions.length / 3),
    ).toBe(true);
  }));

it("wears the blue of the near ship from far away, and an old hull keeps its own paint", () => {
  const saturation = (id: string) => {
    const { colors } = proxySurface(
      prefabById(id)!,
      defaultPrefabComponentCatalog(),
    )!;
    let best = 0;
    for (let i = 0; i < colors.length; i += 4)
      if (colors[i + 2]! > colors[i]! * 1.5)
        best = Math.max(best, colors[i + 2]! - colors[i]!);
    return best;
  };
  const [red, , blue] = shipStructurePaint("federation").hull.secondary;
  expect(saturation("fed.s.wren-plan")).toBeGreaterThan(blue - red);
  expect(saturation("fed.s.wren")).toBeLessThan(blue - red);
});
