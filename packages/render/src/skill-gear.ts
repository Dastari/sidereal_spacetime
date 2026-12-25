/** The models of what people set down with a skill (`scripts/art_library/skill_gear`, #1465). */
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import "./gltf2-loader";
import { setMeshRole } from "./mesh-roles";

export type SkillGear = "beacon" | "triage" | "air" | "bench";
const FILES = "/assets/equipment/skill-gear-r001/";

/** Loads each model once, when the first of its kind is seen, and hands out copies of it. */
export function createSkillGear(
  scene: Scene,
  /** Puts new meshes in the light of the place. */
  light: (meshes: AbstractMesh[], name: SkillGear) => void = () => undefined,
) {
  const files = new Map<SkillGear, Promise<AssetContainer | undefined>>();
  let disposed = false;
  const load = (name: SkillGear) => {
    let file = files.get(name);
    if (!file)
      files.set(
        name,
        (file = LoadAssetContainerAsync(`${FILES}${name}.glb`, scene).catch(
          () => undefined,
        )),
      );
    return file;
  };
  return {
    /** Puts a copy under `parent`, its lamps in the colour of the skill. Answers with its moving parts by
     * name once it stands there; until then, and without the file, the lights of the caller show. */
    async put(name: SkillGear, parent: TransformNode, glow: Material) {
      const file = await load(name);
      if (!file || disposed || parent.isDisposed()) return;
      const { rootNodes } = file.instantiateModelsToScene((id) => id, false, {
          doNotInstantiate: true,
        }),
        parts = new Map<string, TransformNode>();
      for (const root of rootNodes as TransformNode[]) {
        root.parent = parent;
        const meshes = root.getChildMeshes();
        for (const mesh of meshes) {
          if (mesh.material?.name === "gear:glow") mesh.material = glow;
          mesh.isPickable = false;
          setMeshRole(mesh, "effect");
        }
        light(meshes, name);
        for (const node of root.getChildTransformNodes())
          if (node.name.startsWith("gear.")) {
            // The game turns the parts by plain angles.
            node.rotationQuaternion = null;
            parts.set(node.name.slice(5), node);
          }
      }
      return parts;
    },
    dispose() {
      disposed = true;
      for (const file of files.values()) void file.then((f) => f?.dispose());
      files.clear();
    },
  };
}
export type SkillGearModels = ReturnType<typeof createSkillGear>;
