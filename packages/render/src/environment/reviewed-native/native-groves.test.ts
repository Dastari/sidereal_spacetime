import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { nativeGroves } from "./native-groves";
import { seeded } from "./native_reference_assembly";
import type { ReviewedComposerInput } from "./reviewed-composer-input";

function shelf(width: number, slope = 0): ReviewedComposerInput {
  return {
    schema: "sidereal.native-planet-kit.v1",
    materials: [
      {
        name: "island-finish-plateau-green",
        linearColor: [0, 1, 0],
        roughness: 1,
      },
    ],
    variants: [
      {
        name: "island",
        positions: [
          -width,
          -1,
          0,
          width,
          -1,
          0,
          width,
          1,
          slope,
          -width,
          1,
          slope,
        ],
        indices: [0, 1, 2, 0, 2, 3],
        triangleMaterials: [0, 0],
      },
    ],
  };
}

it("keeps entire groves off slopes and strips narrower than their trunk rings", () => {
  for (const kit of [shelf(0.001), shelf(1, 0.2)]) {
    const place = nativeGroves(kit);
    expect(place("island", seeded(348112), 10, true)).toEqual([]);
  }
});

it("samples terraces deterministically and keeps existing groves fixed as density rises", () => {
  const place = nativeGroves(shelf(1));
  const sparse = place("island", seeded(348112), 5, true);
  const dense = place("island", seeded(348112), 19, true);
  expect(dense).toHaveLength(19);
  expect(dense.slice(0, 5)).toEqual(sparse);
  expect(dense).toEqual(place("island", seeded(348112), 19, true));
  expect(dense).not.toEqual(place("island", seeded(348113), 19, true));
  expect(dense.filter((g) => g.name === "tree-grove")).toHaveLength(3);
  expect(new Set(dense.map((g) => g.height)).size).toBeGreaterThan(10);
});

it("excludes submerged shelves at the same XY position", () => {
  const kit = shelf(1);
  const base = kit.variants[0];
  const place = nativeGroves({
    ...kit,
    variants: [
      {
        ...base,
        positions: [
          ...base.positions,
          ...base.positions.map((v, i) => (i % 3 === 2 ? 0.3 : v)),
        ],
        indices: [...base.indices, ...base.indices.map((i) => i + 4)],
        triangleMaterials: [0, 0, 0, 0],
      },
    ],
  });
  const sites = place("island", seeded(17), 12, false);
  expect(sites.length).toBeGreaterThan(0);
  expect(sites.every((site) => site.centre[2] === 0.3)).toBe(true);
});

it("fills broad shelves and scales groups down for narrow rooted strips", () => {
  const broad = nativeGroves(shelf(1))("island", seeded(348112), 8, true);
  expect(broad.length).toBe(8);
  expect(broad.filter((g) => g.scale >= 0.39).length).toBeGreaterThanOrEqual(6);
  const narrow = nativeGroves(shelf(0.041))(
    "island",
    seeded(348112),
    10,
    false,
  );
  expect(narrow.length).toBeGreaterThan(0);
  for (const g of narrow) {
    expect(g.scale).toBeLessThan(0.345);
    for (const [x, y] of [
      [-0.16, 0],
      [0.03, 0.14],
      [0.19, 0.02],
      [0.01, -0.16],
    ]) {
      const trunk =
        g.centre[0] + (x * Math.cos(g.spin) - y * Math.sin(g.spin)) * g.scale;
      expect(Math.abs(trunk)).toBeLessThanOrEqual(0.041);
    }
  }
});

it("places a rooted group on every outlying island of the ocean kit", () => {
  const kit = JSON.parse(
    readFileSync(
      new URL(
        "../../../../../assets/reviewed-celestials/reviewed-planets/ocean-r007/kit.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as ReviewedComposerInput;
  const place = nativeGroves(kit);
  for (const i of [1, 3, 8]) {
    const sites = place(
      "archipelago",
      seeded(348112 ^ Math.imul(i + 1, 0x67479fea)),
      5,
      false,
    );
    expect(new Set(sites.map((g) => g.centre[2])).size).toBe(5);
  }
  for (let i = 0; i < 5; i++) {
    const sites = place(
      "tiny-islet",
      seeded(348112 ^ Math.imul(i + 1, 0x45d9f3b)),
      1,
      false,
    );
    expect(sites).toHaveLength(1);
  }
});
