import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { crewArmedClass, findCrewItem } from "@sidereal/content/crew-items";
import { CREW_STUDY_SCALE } from "@sidereal/content/crew-study";
import type { ItemModel } from "@sidereal/content/item-models";
import { fitStudyHeldProp, studyHandScale } from "./crew/voxel-held-item";
import { studyMaterials } from "./crew/crew-study-materials";
import { attachSilencer } from "./equipment/silencer";
import { paintGunPattern } from "./equipment/gun-pattern";
import { handheldPalette, styleHandheld } from "./equipment/handheld-style";

/**
 * Put a loaded item model under one node, in the colours and at the size it has in the hand. The
 * caller owns the asset; the node goes with it.
 */
export function placeItemModel(
  scene: Scene,
  asset: AssetContainer,
  model: ItemModel,
  crewItemId?: string,
  /** The loaded file of `model.silencer`, for a gun that wears one. */
  silencer?: AssetContainer,
) {
  const crewItem = findCrewItem(crewItemId);
  studyMaterials(
    [...asset.materials, ...(silencer?.materials ?? [])],
    crewItem &&
      // The same colours as in the hand, not those the file was made with.
      handheldPalette(crewItem, model.item?.palette),
    model.item?.families,
  );
  asset.addAllToScene();
  for (const group of asset.animationGroups) group.stop();
  if (crewItem) {
    styleHandheld(asset, crewItem);
    paintGunPattern(crewItem, asset.meshes);
  }
  const root = new TransformNode("item-model", scene);
  for (const node of asset.rootNodes) node.parent = root;
  if (silencer) {
    attachSilencer(asset, silencer);
    root.onDisposeObservable.addOnce(() => silencer.dispose());
  }
  if (crewItem) {
    fitStudyHeldProp(root, crewArmedClass(crewItem), studyHandScale(crewItem));
    root.scaling.scaleInPlace(CREW_STUDY_SCALE);
  }
  return root;
}
