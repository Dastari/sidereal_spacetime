import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/loaders/glTF";
import { CREW_STUDY } from "@sidereal/content/crew-study";
import { every } from "@sidereal/content/test-every";
import {
  createStudyBaseCoverage,
  partitionCrewTriangles,
} from "./voxel-crew-regions";

it("gives every triangle of the bare body one region, so clothes can hide exactly what they cover", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const body = await SceneLoader.LoadAssetContainerAsync(
    "",
    new Uint8Array(
      readFileSync(
        new URL(
          `../../../../assets/runtime/crew/${CREW_STUDY.revision}/crew-body.glb`,
          import.meta.url,
        ),
      ),
    ),
    scene,
    undefined,
    ".glb",
  );
  const base = body.meshes.filter(
    (m): m is Mesh =>
      m instanceof Mesh &&
      m.name.startsWith("GEO-crew-base-") &&
      m.getTotalVertices() > 0,
  );
  every(
    base.map((mesh) => [mesh.name, mesh] as const),
    (_, mesh) => {
      const before = [...mesh.getIndices()!];
      const groups = partitionCrewTriangles(mesh);
      expect([...groups.values()].flat()).toHaveLength(before.length);
      expect([...groups.keys()]).not.toContain("unclassified");
      expect([...mesh.getIndices()!]).toEqual(before);
    },
  );
  const coverage = createStudyBaseCoverage(base);
  body.dispose();
  expect(() =>
    coverage.refresh("male", new Set(["feet", "legs"])),
  ).not.toThrow();
  expect(() => coverage.dispose()).not.toThrow();
  scene.dispose();
  engine.dispose();
});
