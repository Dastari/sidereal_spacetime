import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import "@babylonjs/loaders/glTF";
import { expect, it } from "vitest";
import { rayIndex, raysToward } from "../../../../scripts/triangle-rays";
import {
  configureStructuralDetail,
  STRUCTURAL_PIECES,
  structuralDetail,
} from "./structural-detail";
import { STRUCTURAL_HIDDEN } from "./structural-hidden";
import type { AuthoredPrimitive } from "./wayfarer-authored-study";

const kit = new URL(
  "../../../../assets/runtime/ship-study/template-authored-r001/",
  import.meta.url,
);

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
