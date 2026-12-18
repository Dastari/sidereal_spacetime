import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF";
import { expect, it } from "vitest";
import {
  configureStructuralDetail,
  structuralDetail,
} from "./structural-detail";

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
      structuralDetail(scene, "floor.square.plate", "deck", mesh);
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
