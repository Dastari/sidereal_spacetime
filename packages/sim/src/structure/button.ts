/** The button on the outside of a hull lies on the plates that stand over its wall. Where those are,
 * the layers say that the hull is drawn from. */
import {
  prefabOrigin,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { shipWearsStructure } from "@sidereal/content/ship-structure-paint";
import { LOGIC_PANEL_HEIGHT_M, type LogicPanel } from "../ship-logic-model";
import { buildHullSides, outsideOfStructure } from "./build";
import {
  hasHood,
  plainHullButton,
  structureOfShip,
  type HullButton,
} from "./from-ship";
import {
  layerBounds,
  layerHolds,
  TEXELS,
  type Pt2,
  type StructureLayer,
} from "./layers";

/** Half its plate and a hand's breadth, texels. */
const HALF_WIDE = 2.5,
  HALF_HIGH = 3,
  FURTHEST = 32,
  /** Room enough for a body: what stands beyond is another part of the ship. */
  OPEN = 9,
  FINE = 0.125,
  /** The deck over the plan, texels. */
  FLOOR = 3;
/** Heights to try, the usual one first: it should not lie across an edge. */
const HEIGHTS = [0, 1, -1, 2, -2, 3, -3, 4, 5].map(
  (n) => LOGIC_PANEL_HEIGHT_M + n / TEXELS,
);

const outsides = new WeakMap<ShipPrefabDocumentV1, StructureLayer[]>();
export function outsideLayers(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
) {
  let layers = outsides.get(doc);
  if (!layers) {
    layers = buildHullSides(
      outsideOfStructure(structureOfShip(doc, catalog)),
    ).filter(({ role }) => role !== "paint" && role !== "leaf");
    outsides.set(doc, layers);
  }
  return layers;
}
const known = new WeakMap<ShipPrefabDocumentV1, Map<string, HullButton>>();

/** Where the button of this panel lies. */
export function hullButton(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  { deviceId, surface, normal }: LogicPanel,
): HullButton {
  if (hasHood(doc) || !shipWearsStructure(doc.id)) return plainHullButton(doc);
  const all = known.get(doc) ?? new Map<string, HullButton>(),
    hit = all.get(deviceId);
  if (hit) return hit;
  known.set(doc, all);
  const [ox, oy] = prefabOrigin(doc),
    // Plan texels: a ship looks along +X in its plan and along +Y in its own frame.
    [x, y] = [(ox + surface[1]) * TEXELS, (oy - surface[0]) * TEXELS],
    out: Pt2 = [normal[1], -normal[0]],
    along: Pt2 = [-out[1], out[0]],
    at = (u: number, d: number): Pt2 => [
      x + along[0] * u + out[0] * d,
      y + along[1] * u + out[1] * d,
    ],
    ends = [at(-HALF_WIDE, 0), at(HALF_WIDE, FURTHEST)],
    // The last layer wins.
    near = outsideLayers(doc, catalog).filter((layer) => {
      const { low, high } = layerBounds(layer);
      return [0, 1].every(
        (k) =>
          low[k]! <= Math.max(ends[0]![k]!, ends[1]![k]!) &&
          high[k]! >= Math.min(ends[0]![k]!, ends[1]![k]!),
      );
    }),
    /** The last wall before the open, where somebody can float. */
    face = (u: number, z: number) => {
      let last = 0;
      for (let d = FINE; d < FURTHEST && d - last < OPEN; d += FINE) {
        const [px, py] = at(u, d),
          top = near.find((layer) => layerHolds(layer, px, py, z));
        if (top && top.role !== "void") last = d;
      }
      return last;
    };
  let best = plainHullButton(doc),
    step = Infinity;
  for (const height of HEIGHTS) {
    const faces = [-1, 0, 1].flatMap((u) =>
        [-1, 0, 1].map((v) =>
          face(u * HALF_WIDE, FLOOR + height * TEXELS + v * HALF_HIGH),
        ),
      ),
      most = Math.max(...faces),
      uneven = most - Math.min(...faces);
    if (uneven < step - 0.5)
      [best, step] = [
        {
          height,
          out: most / TEXELS,
          ...(uneven > 1.5 && { gap: uneven / TEXELS }),
        },
        uneven,
      ];
    if (uneven < 1) break;
  }
  all.set(deviceId, best);
  return best;
}
