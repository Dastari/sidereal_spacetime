import "@babylonjs/core/Meshes/instancedMesh";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { createDrawMeshCandidates } from "./draw-mesh-candidates";

const origin = () => new Vector3(0, 0, 0);
// A frozen box out of view comes into view on a way that does not touch its matrix itself.
test.each<[string, (box: Mesh, scene: Scene) => void]>([
  [
    "a new parent",
    (box, scene) => {
      const parent = new TransformNode("parent", scene);
      parent.position.x = -100;
      box.parent = parent;
    },
  ],
  ["a new position vector", (box) => void (box.position = origin())],
  [
    "markAsDirty after a move",
    (box) => {
      box.position.x = 0;
      box.markAsDirty();
    },
  ],
  [
    "refreshBoundingInfo after other points",
    (box) => {
      const points = box.getVerticesData("position")!.slice();
      points[0] = -100;
      box.updateVerticesData("position", points);
      box.refreshBoundingInfo();
    },
  ],
  [
    "buildBoundingInfo",
    (box) =>
      void box.buildBoundingInfo(
        new Vector3(-101, -1, -1),
        new Vector3(1, 1, 1),
        box.getWorldMatrix(),
      ),
  ],
  [
    "alwaysSelectAsActiveMesh",
    (box) => void (box.alwaysSelectAsActiveMesh = true),
  ],
])("a frozen mesh is drawn after %s", (_, act) => {
  const scene = new Scene(new NullEngine());
  scene.activeCamera = new FreeCamera("eye", new Vector3(0, 0, -10), scene);
  const box = CreateBox("box", { size: 2, updatable: true }, scene);
  // As the rooms, screens and goods of a station have it; others are not kept in cells.
  box.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
  box.position.x = 100;
  box.freezeWorldMatrix();
  createDrawMeshCandidates(scene, () => true);
  const drawn = () => {
    scene.render();
    return scene.getActiveMeshes().length;
  };
  expect(drawn()).toBe(0);
  act(box, scene);
  expect(drawn()).toBe(1);
  scene.dispose();
});
