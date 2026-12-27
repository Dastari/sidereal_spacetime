import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { WorldScreen } from "@sidereal/content/world-screens";

/** Reject distant glass before allocating a mesh, shader, light, canvas or
 * camera target. Keep the last few pixels of an existing screen to avoid
 * creating and tearing it down repeatedly at the edge of the range. */
export function readingDistance(
  parent: TransformNode,
  floor: (deck: number) => number,
) {
  const centre = new Vector3();
  return (camera: Camera, leastPx: number) => {
    const matrix = parent.computeWorldMatrix(),
      scale =
        camera.getEngine().getRenderHeight() /
        (2 * Math.tan(camera.fov / 2) * leastPx);
    return (
      screen: Pick<WorldScreen, "at" | "deck" | "heightM" | "widthM">,
      active: boolean,
    ) => {
      const [x, y, z] = screen.at;
      Vector3.TransformCoordinatesFromFloatsToRef(
        x,
        floor(screen.deck) + z,
        -y,
        matrix,
        centre,
      );
      const reach =
        Math.min(screen.heightM, screen.widthM) * scale * (active ? 1.2 : 1);
      return (
        Vector3.DistanceSquared(camera.globalPosition, centre) <= reach * reach
      );
    };
  };
}
