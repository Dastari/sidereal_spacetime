import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CREW_STUDY, CREW_STUDY_SCALE } from "@sidereal/content/crew-study";
import type { WornModel } from "@sidereal/content/item-models";
import { looseLook, type CrewAppearance } from "./appearance";
import { flightlinePaint, loadFlightlinePart } from "./crew-flightline";
import { studyMaterials } from "./crew-study-materials";
import { garmentPalette } from "./crew-study-outfit";
import { cutToRegions } from "./voxel-crew-regions";

/** Colours of a worn item that nobody wears. Without a viewer the field backpack goes with the
 * suit that every character starts with. */
export const wornItemPalette = (
  d: { id: string },
  worn: WornModel,
  own: CrewAppearance = {},
) =>
  garmentPalette(
    {
      ...looseLook(d, own),
      equippedComponents: { [worn.slot]: worn.id },
    },
    worn.part,
  );

/** A worn item without its wearer: the same part, at the same size. */
export async function loadWornItem(
  scene: Scene,
  d: { id: string },
  worn: WornModel,
  own?: CrewAppearance,
) {
  const asset = await wornAsset(scene, d, worn, own);
  asset.addAllToScene();
  const root = new TransformNode("item-model", scene);
  for (const node of asset.rootNodes) node.parent = root;
  root.scaling.setAll(CREW_STUDY_SCALE);
  return { asset, root };
}

/** Shelves bake the same cut and palette without adding a skinned model to the scene. */
export async function wornAsset(
  scene: Scene,
  d: { id: string },
  worn: WornModel,
  own?: CrewAppearance,
) {
  const asset = await loadFlightlinePart(scene, worn.file);
  const meshes = asset.meshes.filter((mesh) => mesh.getTotalVertices() > 0);
  if (worn.regions) cutToRegions(meshes, worn.regions);
  const colours = wornItemPalette(d, worn, own);
  for (const mesh of meshes)
    if (mesh instanceof Mesh) flightlinePaint(mesh)?.(colours);
  studyMaterials(
    asset.materials,
    colours,
    CREW_STUDY.parts[worn.part].families,
  );
  return asset;
}
