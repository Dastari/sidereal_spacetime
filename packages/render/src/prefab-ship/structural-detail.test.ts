import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF";
import { expect, it } from "vitest";
import { cuttingPlanes } from "./authored-template-geometry";
import { rayIndex, raysToward } from "../../../../scripts/triangle-rays";
import {
  configureStructuralDetail,
  dropCoveredBaseTop,
  dropFloorUnderside,
  dropHullInterior,
  STRUCTURAL_PIECES,
  structuralDetail,
} from "./structural-detail";
import { STRUCTURAL_HIDDEN } from "./structural-hidden";
import type { AuthoredPrimitive } from "./wayfarer-authored-study";

const kit = new URL(
  "../../../../assets/runtime/ship-study/template-authored-r001/",
  import.meta.url,
);

it("reduces the shipped deck plate only in gameplay, preserving face splits and rejecting open or enlarged shells", async () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const bytes = readFileSync(
      new URL(
        "../../../../assets/runtime/ship-study/template-authored-r001/floor.square.plate.glb",
        import.meta.url,
      ),
    );
    const container = await LoadAssetContainerAsync(
      Uint8Array.from(bytes),
      scene,
      { pluginExtension: ".glb" },
    );
    const plate = container.meshes.find((m) => m.material?.name === "deck")!;
    const source = {
      positions: Array.from(plate.getVerticesData("position")!),
      normals: Array.from(plate.getVerticesData("normal")!),
      indices: Array.from(plate.getIndices()!),
      uvs: Array.from(plate.getVerticesData("uv")!),
    };
    const original = structuredClone(source);
    const reduce = (mesh = source) =>
      structuralDetail(scene, "floor.square.plate", "deck", mesh, true);
    expect(reduce()).toBe(source);
    configureStructuralDetail(scene);
    const reduced = reduce();
    expect(reduce()).toBe(reduced);
    expect(source).toEqual(original);
    expect(reduced.indices).toHaveLength(36);
    expect(reduced.positions).toHaveLength(24 * 3);
    expect(reduced.normals).toHaveLength(24 * 3);
    expect(reduced.uvs).toHaveLength(24 * 2);
    for (const d of [0, 1, 2]) {
      const axis = (p: number[]) => p.filter((_, i) => i % 3 === d);
      const values = axis(source.positions);
      expect(new Set(axis(reduced.positions))).toEqual(
        new Set([Math.min(...values), Math.max(...values)]),
      );
    }
    const open = { ...source, indices: source.indices.slice(3) };
    const large = { ...source, positions: source.positions.map((x) => x * 4) };
    expect(reduce(open)).toBe(open);
    expect(reduce(large)).toBe(large);
    expect(
      structuralDetail(scene, "floor.square.plate", "glass_dark", source),
    ).toBe(source);
    expect(structuralDetail(scene, "module.console", "deck", source)).toBe(
      source,
    );
    container.dispose();
  } finally {
    engine.dispose();
  }
});

it("leaves out only what no ray from outside can meet, and nothing of a piece that is cut open", async () => {
  const { pieces } = JSON.parse(
    readFileSync(new URL("manifest.json", kit), "utf8"),
  );
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    configureStructuralDetail(scene);
    for (const id of STRUCTURAL_PIECES) {
      const row = STRUCTURAL_HIDDEN[id];
      // Another file needs a new table: scripts/build-structural-hidden.ts.
      expect(row.sha256, id).toBe(
        pieces.find((p: { id: string }) => p.id === id).sha256,
      );
      const container = await LoadAssetContainerAsync(
        Uint8Array.from(readFileSync(new URL(`${id}.glb`, kit))),
        scene,
        { pluginExtension: ".glb" },
      );
      const shown: number[][] = [],
        whole: number[][] = [];
      let reduced = 0;
      for (const mesh of container.meshes) {
        if (!mesh.getTotalVertices()) continue;
        const name = mesh.material!.name;
        const source: AuthoredPrimitive = {
          positions: Array.from(mesh.getVerticesData("position")!),
          normals: Array.from(mesh.getVerticesData("normal")!),
          indices: Array.from(mesh.getIndices()!),
        };
        const cut = structuralDetail(scene, id, name, source, true),
          outside = structuralDetail(scene, id, name, source);
        if (outside !== cut) reduced++;
        if (name.startsWith("glass")) continue;
        for (const [list, { positions, indices }] of [
          [whole, cut],
          [shown, outside],
        ] as const)
          for (let t = 0; t < indices.length; t += 3)
            list.push(
              [0, 1, 2].flatMap((k) =>
                positions.slice(indices[t + k] * 3, indices[t + k] * 3 + 3),
              ),
            );
      }
      // Every row of the table found its part of the loaded piece.
      expect(reduced, id).toBe(row.parts.length);
      expect(shown.length, id).toBeLessThan(whole.length);
      const before = rayIndex(whole),
        after = rayIndex(shown);
      let hits = 0;
      for (const ray of raysToward(whole, 10_000, 7)) {
        const there = before.first(...ray),
          here = after.first(...ray);
        if (there < Infinity) hits++;
        if (there !== here && !(Math.abs(there - here) < 1e-6))
          expect.fail(`${id}: a ray meets a triangle that was left out`);
      }
      expect(hits, id).toBeGreaterThan(2_500);
      container.dispose();
    }
  } finally {
    engine.dispose();
  }
}, 30_000);

it("knows a clip plane at the end of a tile from one that cuts it", () => {
  const tile = { boundsMin: [0, -0.25, 0], boundsMax: [1, 0.5, 1] };
  // Turned a quarter: the tile runs from y = 3 to y = 4 and x = 1.5 to 2.25.
  const placed = [
    [0, -1, 0, 2],
    [1, 0, 0, 3],
    [0, 0, 1, 0],
  ];
  const ends = [
    [0, 1, 0, -3],
    [0, -1, 0, 4],
  ] as const;
  expect(cuttingPlanes(tile, placed, ends)).toEqual([]);
  const mitre = [1, -1, 0, 1] as const,
    shorter = [0, -1, 0, 3.999] as const;
  expect(cuttingPlanes(tile, placed, [...ends, mitre, shorter])).toEqual([
    mitre,
    shorter,
  ]);
});

it("drops sealed hull cabin lining, covered base deck ribs, and floor undersides without touching visible faces", async () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    configureStructuralDetail(scene);
    // 1. Straight hull exterior-only removes interior cabin lining (Z >= 0.05) and keeps exterior armor (Z < 0).
    const hull = await LoadAssetContainerAsync(
      Uint8Array.from(readFileSync(new URL("hull.straight.c.glb", kit))),
      scene,
      { pluginExtension: ".glb" },
    );
    let fullTris = 0,
      extTris = 0;
    for (const mesh of hull.meshes) {
      if (!mesh.getTotalVertices()) continue;
      const name = mesh.material!.name;
      const source: AuthoredPrimitive = {
        positions: Array.from(mesh.getVerticesData("position")!),
        normals: Array.from(mesh.getVerticesData("normal")!),
        indices: Array.from(mesh.getIndices()!),
      };
      const all = structuralDetail(scene, "hull.straight.c", name, source);
      const ext = structuralDetail(
        scene,
        "hull.straight.c",
        name,
        source,
        false,
        "hull-exterior",
      );
      fullTris += all.indices.length / 3;
      extTris += ext.indices.length / 3;
      if (name === "scr_blue@mid") expect(ext.indices.length).toBe(0);
      expect(dropHullInterior(ext)).toBe(ext);
    }
    expect(fullTris - extTris).toBeGreaterThan(600);
    hull.dispose();

    // 2. Covered :base keeps underside belly and outer slab rim, drops top ribs/trim; :floor drops underside only.
    const floor = await LoadAssetContainerAsync(
      Uint8Array.from(readFileSync(new URL("floor.square.plate.glb", kit))),
      scene,
      { pluginExtension: ".glb" },
    );
    let baseKept = 0,
      floorDropped = 0;
    for (const mesh of floor.meshes) {
      if (!mesh.getTotalVertices()) continue;
      const name = mesh.material!.name;
      const source: AuthoredPrimitive = {
        positions: Array.from(mesh.getVerticesData("position")!),
        normals: Array.from(mesh.getVerticesData("normal")!),
        indices: Array.from(mesh.getIndices()!),
      };
      const all = structuralDetail(scene, "floor.square.plate", name, source);
      const base = structuralDetail(
        scene,
        "floor.square.plate",
        name,
        source,
        false,
        "base-underside",
      );
      const top = structuralDetail(
        scene,
        "floor.square.plate",
        name,
        source,
        false,
        "floor-top",
      );
      baseKept += base.indices.length / 3;
      floorDropped += (all.indices.length - top.indices.length) / 3;
      if (name === "trim" || name === "deck")
        expect(base.indices.length).toBe(0);
      expect(dropCoveredBaseTop("floor.square.plate", base)).toBe(base);
      expect(dropFloorUnderside(top)).toBe(top);
    }
    expect(baseKept).toBe(10);
    expect(floorDropped).toBe(2);
    floor.dispose();
  } finally {
    engine.dispose();
  }
});
