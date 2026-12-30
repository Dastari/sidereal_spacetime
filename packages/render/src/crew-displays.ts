import type { Scene } from "@babylonjs/core/scene";
import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createVoxelItemVisual } from "./equipment/voxel-items";
import { setMeshRole } from "./mesh-roles";
import "./gltf2-loader";

export const suitModels = {
  "suit-locker-glass": "suit-locker",
  "suit-locker-open": "suit-rack",
  "suit-mannequin": "mannequin-plinth",
} as const;
type FixtureModel =
  | (typeof suitModels)[keyof typeof suitModels]
  | "practice-dummy"
  | "gear-rack"
  | "supply-crate";

/** Authored in metres with the front facing -Z. The owning scene controls placement. */
export async function createCrewDisplay(
  scene: Scene,
  model: FixtureModel,
  x: number,
  z: number,
  yaw = Math.PI,
  stock: readonly string[] = [],
) {
  const container = await SceneLoader.LoadAssetContainerAsync(
    `/assets/crew/displays/${model === "supply-crate" ? "r003" : "r002"}/`,
    model + ".glb",
    scene,
  );
  if (scene.isDisposed) {
    container.dispose();
    return;
  }
  const root = new TransformNode(model, scene);
  root.position.set(x, 0, z);
  root.rotation.y = yaw;
  for (const node of container.rootNodes) node.parent = root;
  for (const mesh of container.meshes) setMeshRole(mesh, "equipment");
  container.addAllToScene();
  const items = await Promise.all(
    stock.slice(0, 3).map(async (id, i) => {
      const item = await createVoxelItemVisual(scene, root, id, {});
      // Normalize the hanging pose by the actual mesh envelope, including off-centre grips.
      item.root.rotation.set(Math.PI / 2, 0.39, 0);
      const bounds = item.root.getHierarchyBoundingVectors(true);
      const centre = bounds.min.add(bounds.max).scale(0.5);
      const desired = Vector3.TransformCoordinates(
        new Vector3((i - 1) * 0.5, 0.93, -0.07),
        root.computeWorldMatrix(true),
      );
      item.root.position.copyFrom(
        Vector3.TransformNormal(
          desired.subtract(centre),
          root.getWorldMatrix().clone().invert(),
        ),
      );
      return item;
    }),
  );
  return {
    root,
    dispose() {
      for (const item of items) item.dispose();
      container.dispose();
      root.dispose();
    },
  };
}
