import type { Scene } from "@babylonjs/core/scene";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { crewArmedClass, crewItem } from "@sidereal/content/crew-items";
import {
  fitStudyDataPad,
  fitStudyHeldProp,
  studyHandScale,
  studyItemPalette,
} from "./voxel-held-item";
import { createVoxelItemVisual } from "../equipment/voxel-items";
import type { createVoxelCrewVisual } from "./voxel-crew";

type VoxelCrew = Awaited<ReturnType<typeof createVoxelCrewVisual>>;

/**
 * Hold an item in the right hand at once (prop.R) and switch the crew to that class's armed clips.
 * Previews use this; the game draws and holsters through createVoxelHeldItem.
 */
export async function equipVoxelCrewItem(
  scene: Scene,
  crew: VoxelCrew,
  itemId: string,
  current: () => boolean = () => true,
) {
  const item = crewItem(itemId);
  const cls = crewArmedClass(item);
  const visual = await createVoxelItemVisual(
    scene,
    crew.joints.get("prop.R")!,
    itemId,
    { localRotation: Quaternion.Identity() },
  );
  // A later preview can already own the rig. Let the caller dispose this
  // stale mesh without installing a contact observer or clearing the new pose.
  if (!current()) return visual;
  const stock = fitStudyHeldProp(visual.root, cls, studyHandScale(item));
  if (item.id === "data-pad") {
    fitStudyDataPad(visual.root);
    visual.setPalette(studyItemPalette(crew.appearance, item));
  }
  crew.setArmedClass(cls, stock);
  const updateSupport = () => {
    visual.setSightDeployed(crew.raisedSight);
    crew.setSupportTarget(visual.supportTarget);
  };
  updateSupport();
  const observer = scene.onBeforeAnimationsObservable.add(updateSupport);
  const dispose = visual.dispose;
  return {
    ...visual,
    dispose() {
      scene.onBeforeAnimationsObservable.remove(observer);
      crew.setSupportTarget(null);
      crew.setArmedClass(null);
      dispose();
    },
  };
}
