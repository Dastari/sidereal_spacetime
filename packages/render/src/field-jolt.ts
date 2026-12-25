import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createImpulse } from "./weapon-feel/impulse";

/** Share of the distance of the camera by which the view lurches. */
const LURCH = 0.035;

/** The lurch of the view when a supercruise field falls together: everything goes on forwards for a
 * moment. Drawn only, like the kick of a weapon. */
export function createFieldJolt() {
  const push = createImpulse(),
    offset = new Vector3();
  let fell = false;
  return {
    /** The shift of this frame. Undefined while the view is at rest. */
    step(
      dt: number,
      falls: boolean,
      { heading, zoomM }: { heading: number; zoomM: number },
    ) {
      if (falls && !fell) push.push(zoomM * LURCH, 0.05, 0.28);
      fell = falls;
      const metres = push.step(dt);
      if (Math.abs(metres) < 1e-4) return undefined;
      return offset.set(
        -Math.sin(heading) * metres,
        0,
        -Math.cos(heading) * metres,
      );
    },
  };
}
