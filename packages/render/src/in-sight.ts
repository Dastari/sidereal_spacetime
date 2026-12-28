/**
 * What the picture shows at one point (#916): the first solid surface on a ray of
 * the camera, over the meshes that were drawn in the last frame. So a cut wall
 * hides only up to its cut, a room out of view hides nothing and shows nothing,
 * and one sees through glass and through what is open around the player (#754)
 * or, at a berth, in front of their ship.
 * Only what lies in front of it may be hovered, selected or outlined.
 */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { createDistanceTest } from "./combat-pick";
import {
  hidesShip,
  openedForPlayer,
  openedForShip,
  opensForPlayer,
} from "./see-player";

/** People are met by their shape, and light hides nothing. */
const AIRY = new Set(["crew", "effect", "proxy"]);
const hides = (mesh: AbstractMesh) =>
  // A hanging sign is an opaque board, also where its letters are blended.
  mesh.metadata?.seePlayer === true ||
  (!AIRY.has(mesh.metadata?.role) &&
    mesh.visibility > 0.5 &&
    // The sky is a ball around the camera, but everything is drawn over it.
    !mesh.material?.disableDepthWrite &&
    !mesh.material?.needAlphaBlendingForMesh(mesh));

const DRAWN = { copies: true, drawn: true };

// Disposing even an unrelated mesh clears Babylon's whole active list.
// Pointer events and before-render observers still refer to the last picture
// until the next evaluation, including when that next picture is empty.
const pictures = new WeakMap<Scene, AbstractMesh[]>();
function lastPicture(scene: Scene) {
  const existing = pictures.get(scene);
  if (existing) return existing;
  const meshes: AbstractMesh[] = [];
  pictures.set(scene, meshes);
  scene.onAfterActiveMeshesEvaluationObservable.add(() => {
    const active = scene.getActiveMeshes();
    meshes.length = active.length;
    for (let i = 0; i < active.length; i++) meshes[i] = active.data[i];
  });
  return meshes;
}

export interface Surface {
  /** Way along the ray in metres; Infinity where nothing solid is drawn. */
  at: number;
  mesh?: AbstractMesh;
}
export function createSight(scene: Scene) {
  const distance = createDistanceTest();
  const picture = lastPicture(scene);
  /** `direction` of length one; nothing farther than `maxM` is looked at. */
  return (origin: Vector3, direction: Vector3, maxM = Infinity): Surface => {
    const drawn = scene.getActiveMeshes(),
      data = drawn.length ? drawn.data : picture,
      count = drawn.length || picture.length,
      opened = openedForPlayer(scene, origin, direction),
      forShip = openedForShip(scene, origin, direction),
      start = new Vector3(),
      seen: Surface = { at: Infinity };
    let best = Math.min(maxM, 1e7);
    for (let i = 0; i < count; i++) {
      const mesh = data[i]!;
      if (
        !drawn.length &&
        (mesh.isDisposed() || !mesh.isVisible || !mesh.isEnabled())
      )
        continue;
      if (!hides(mesh)) continue;
      const skipped = Math.max(
          opened && opensForPlayer(mesh) ? opened : 0,
          forShip && hidesShip(mesh) ? forShip : 0,
        ),
        at = distance(
          mesh,
          origin.addToRef(direction.scaleToRef(skipped, start), start),
          direction,
          best - skipped,
          DRAWN,
        );
      if (at === undefined) continue;
      best = seen.at = at + skipped;
      seen.mesh = mesh;
    }
    return seen;
  };
}
export type Sight = ReturnType<typeof createSight>;
