import { describe, expect, it } from "vitest";
import type { PartAsset, PartCategory } from "./assembly";
import {
  isExteriorAsset,
  isObjectAsset,
  isStructuralAsset,
} from "./layout-asset-scope";
import { every } from "./test-every";

function asset(category: PartCategory, designId?: string): PartAsset {
  return {
    id: "scope-test",
    label: "Component",
    category,
    nodes: [],
    bounds: { min: [0, 0, 0], max: [1, 1, 1] },
    ...(designId
      ? {
          visual: {
            url: "/test.glb",
            sha256: "test",
            designId,
            revision: 1,
            bounds: { min: [0, 0, 0], max: [1, 1, 1] },
            damagePreview: "unsupported" as const,
          },
        }
      : {}),
  };
}

describe("Shipyard component editing scope", () => {
  it("edits every object kind in Objects without changing its source category", () =>
    every(
      ["engine", "equipment", "cargo", "decoration"] as const,
      (category) => {
        const part = asset(category);
        expect(isObjectAsset(part)).toBe(true);
        expect(isExteriorAsset(part)).toBe(false);
        expect(isStructuralAsset(part)).toBe(false);
        expect(part.category).toBe(category);
      },
    ));
  it("keeps legacy shell art in Hull", () =>
    every(
      [
        ["wall", "shipyard.hull.pilot-section"],
        ["wall", "shipyard.hull.side-armor"],
        ["roof", "shipyard.roof.frontier"],
      ] as const,
      (category, designId) => {
        const part = asset(category, designId);
        expect(isExteriorAsset(part)).toBe(true);
        expect(isObjectAsset(part)).toBe(false);
        expect(isStructuralAsset(part)).toBe(false);
      },
    ));
  it("keeps structural parts out of both object palettes", () =>
    every(["floor", "wall", "roof"] as const, (category) => {
      const part = asset(category);
      expect(isStructuralAsset(part)).toBe(true);
      expect(isObjectAsset(part)).toBe(false);
      expect(isExteriorAsset(part)).toBe(false);
    }));
});
