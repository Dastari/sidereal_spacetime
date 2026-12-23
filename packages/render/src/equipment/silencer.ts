import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { setMeshRole } from "../mesh-roles";

/**
 * Slip a loaded silencer over the muzzle of a loaded gun. Gives the tip, where shots leave now. The
 * caller owns both files.
 */
export function attachSilencer(gun: AssetContainer, silencer: AssetContainer) {
  const muzzle = gun.transformNodes.find((n) => n.name === "socket.muzzle");
  if (!muzzle) return undefined;
  silencer.addAllToScene();
  for (const mesh of silencer.meshes) setMeshRole(mesh, "equipment");
  for (const node of silencer.rootNodes)
    if (node instanceof TransformNode) {
      // Both files are in the same frame; the gun's own root has already turned it.
      node.position.setAll(0);
      node.scaling.setAll(1);
      node.rotationQuaternion = Quaternion.Identity();
      node.parent = muzzle;
    }
  return silencer.transformNodes.find((n) => n.name === "socket.tip");
}
