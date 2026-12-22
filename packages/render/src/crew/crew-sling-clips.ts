import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { setMeshRole } from "../mesh-roles";
import { GAME_PBR_LIGHT_LIMIT, setPbrLightBudget } from "../pbr-light-budget";
import { RAIL, type SlungPose } from "./crew-sling";

const VOX = 1 / 32;

/** The rack that holds a slung weapon off a back it cannot lie on. Rides on the weapon. */
export function createSlingClips(weapon: TransformNode, pose: SlungPose) {
  if (!pose.clips.length) return;
  const scene = weapon.getScene();
  const material = new PBRMaterial("sling-clip", scene);
  material.albedoColor = new Color3(0.05, 0.065, 0.095);
  material.metallic = 0.35;
  material.roughness = 0.5;
  setPbrLightBudget(material, GAME_PBR_LIGHT_LIMIT);
  // Laid out in the rest pose, square to the weapon, then carried into its frame.
  const inverse = pose.frame.clone().invert();
  const muzzle = Vector3.TransformNormal(new Vector3(0, 0, 1), pose.frame);
  const turn = Quaternion.RotationAxis(
    new Vector3(0, 0, 1),
    Math.atan2(-muzzle.x, muzzle.y),
  );
  const parts = [] as ReturnType<typeof CreateBox>[];
  const box = (w: number, h: number, from: Vector3, deep: number) => {
    const mesh = CreateBox(
      "sling-clip",
      { width: w, height: h, depth: deep },
      scene,
    );
    const at = from.add(new Vector3(0, 0, deep / 2));
    const local = Matrix.Compose(Vector3.One(), turn, at).multiply(inverse);
    mesh.parent = weapon;
    mesh.rotationQuaternion = new Quaternion();
    local.decompose(undefined, mesh.rotationQuaternion, mesh.position);
    mesh.material = material;
    mesh.isPickable = false;
    parts.push(setMeshRole(mesh, "equipment"));
  };
  for (const { from, to } of pose.clips)
    box(2.5 * VOX, 2.5 * VOX, from, Math.max(0.05 * VOX, to.z - from.z));
  const [a, b] = [pose.clips[0], pose.clips[pose.clips.length - 1]];
  if (Math.max(a.to.z - a.from.z, b.to.z - b.from.z) > RAIL.from * VOX) {
    const middle = a.from.add(b.from).scaleInPlace(0.5);
    middle.z = Math.min(a.from.z, b.from.z);
    box(
      3 * VOX,
      Math.hypot(b.from.x - a.from.x, b.from.y - a.from.y) + 3.5 * VOX,
      middle,
      RAIL.thick * VOX,
    );
  }
  return {
    dispose() {
      for (const mesh of parts) mesh.dispose();
      material.dispose();
    },
  };
}
