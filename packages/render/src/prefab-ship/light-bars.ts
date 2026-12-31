/** The light bars of the Common Watch's ships near the player: one draw call for
 * all of them, moved with their ships every frame. */
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { SHIP_LIGHT_BARS } from "@sidereal/content/prefabs";
import {
  prefabOrigin,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { canAppear } from "../appear-fade";
import { buildWhenQuiet } from "../shader-keeping";
import {
  createSignalBars,
  WATCH_LAMPS,
  type SignalBar,
  type SignalState,
} from "../signal-lights";
import { prefabFrameMatrix } from "./frames";

export interface LitShip {
  doc: ShipPrefabDocumentV1;
  /** The ship's own node; its plan lies round it as in every ship view. */
  root: TransformNode;
  state?: SignalState;
}

/** From the bar's model to the ship's node, once for each design. */
const places = new WeakMap<ShipPrefabDocumentV1, Matrix>();
function placeOf(doc: ShipPrefabDocumentV1) {
  const at = Object.hasOwn(SHIP_LIGHT_BARS, doc.id)
    ? SHIP_LIGHT_BARS[doc.id]
    : undefined;
  if (!at) return undefined;
  let place = places.get(doc);
  if (!place) {
    // The model looks along -y with its left lamp at +x; a plan has fore at +x.
    place = Matrix.RotationZ(Math.PI / 2)
      .multiply(Matrix.Translation(...(at as [number, number, number])))
      .multiply(Matrix.FromArray(prefabFrameMatrix(prefabOrigin(doc))));
    places.set(doc, place);
  }
  return place;
}

export function createShipLightBars(
  scene: Scene,
  onMesh?: (mesh: AbstractMesh) => void,
) {
  let lamps: ReturnType<typeof createSignalBars> | undefined,
    shown = 0;
  const made = () => {
    if (!lamps) {
      lamps = createSignalBars(scene, WATCH_LAMPS);
      canAppear(lamps.mesh).alwaysSelectAsActiveMesh = true;
      onMesh?.(lamps.mesh);
    }
    return lamps;
  };
  // Before the first ship that has some comes by.
  const forget = buildWhenQuiet(scene, () => [made().mesh]);
  return {
    /** Once a frame. Says if more or fewer bars are drawn than before. */
    update(ships: Iterable<LitShip>, serverMs: number, reducedFlash: boolean) {
      const bars: SignalBar[] = [];
      for (const { doc, root, state = "patrol" } of ships) {
        const place = placeOf(doc);
        if (place)
          bars.push({
            matrix: place.multiply(root.computeWorldMatrix(true)),
            state,
          });
      }
      if (bars.length || shown) made().set(bars);
      if (bars.length) made().update(serverMs, reducedFlash);
      const changed = bars.length !== shown;
      shown = bars.length;
      return changed;
    },
    dispose() {
      forget();
      lamps?.dispose();
      lamps = undefined;
      shown = 0;
    },
  };
}
