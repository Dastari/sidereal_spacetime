/**
 * Clear things are drawn from far to near by their middle, and from low down a gate can be farther than the
 * middle of a sheet of light or fog. So while there is one: the clear parts of all bodies below the ships
 * first, then the sheet, then the rest.
 */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Node } from "@babylonjs/core/node";

/** Height below which everything is a body of the system and nothing belongs to the ships. */
export const BODIES_BELOW_Y = -120;

export function createBodiesFirst(parent: () => Node | null | undefined) {
  const first = new Set<AbstractMesh>();
  return (on: boolean) => {
    if (!on) {
      for (const mesh of first) mesh.alphaIndex = Number.MAX_VALUE;
      first.clear();
      return;
    }
    for (const mesh of parent()?.getChildMeshes() ?? [])
      if (
        mesh.alphaIndex === Number.MAX_VALUE &&
        mesh.getBoundingInfo().boundingBox.maximumWorld.y < BODIES_BELOW_Y
      ) {
        mesh.alphaIndex = 0;
        first.add(mesh);
      }
  };
}
