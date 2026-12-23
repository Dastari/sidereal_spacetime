import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CREW_STUDY, CREW_STUDY_SCALE } from "@sidereal/content/crew-study";
import type { WornModel } from "@sidereal/content/item-models";
import { flightlinePaint, loadFlightlinePart } from "./crew-flightline";
import { studyMaterials } from "./crew-study-materials";
import { garmentPalette } from "./crew-study-outfit";
import { cutToRegions } from "./voxel-crew-regions";

/** A worn item without its wearer: the same part, at the same size, in its own colours. */
export async function loadWornItem(scene: Scene, worn: WornModel) {
  const asset = await loadFlightlinePart(scene, worn.file);
  const meshes = asset.meshes.filter((mesh) => mesh.getTotalVertices() > 0);
  if (worn.regions) cutToRegions(meshes, worn.regions);
  const colours = garmentPalette(
    { equippedComponents: { [worn.slot]: worn.id } },
    worn.part,
  );
  for (const mesh of meshes)
    if (mesh instanceof Mesh) flightlinePaint(mesh)?.(colours);
  studyMaterials(
    asset.materials,
    colours,
    CREW_STUDY.parts[worn.part].families,
  );
  asset.addAllToScene();
  const root = new TransformNode("item-model", scene);
  for (const node of asset.rootNodes) node.parent = root;
  root.scaling.setAll(CREW_STUDY_SCALE);
  return { asset, root };
}
