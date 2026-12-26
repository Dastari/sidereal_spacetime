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
  fit(silencer, muzzle);
  return silencer.transformNodes.find((n) => n.name === "socket.tip");
}

/** Clip a loaded lamp to the side of a loaded gun, at its place from `gun-lamp-model.ts`. */
export function attachGunLamp(
  gun: AssetContainer,
  lamp: AssetContainer,
  place: readonly number[],
) {
  const root = gun.rootNodes[0];
  if (root instanceof TransformNode) fit(lamp, root, place);
}

function fit(
  part: AssetContainer,
  parent: TransformNode,
  [x, y, z]: readonly number[] = [0, 0, 0],
) {
  part.addAllToScene();
  for (const mesh of part.meshes) setMeshRole(mesh, "equipment");
  for (const node of part.rootNodes)
    if (node instanceof TransformNode) {
      // Both files are in the same frame; the gun's own root has already turned it.
      node.position.set(x!, y!, z!);
      node.scaling.setAll(1);
      node.rotationQuaternion = Quaternion.Identity();
      node.parent = parent;
    }
}
