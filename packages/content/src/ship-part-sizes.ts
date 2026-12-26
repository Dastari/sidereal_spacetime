import sizes from "./ship-part-sizes.json";
import { plainPartId } from "./technology";

/**
 * How large a ship part is drawn, in metres (#917): along its longest side, up,
 * and across. Guns are longer than the space they take in a ship, because the
 * barrel stands over the hull. Written from the models; the test beside the
 * shop goods of the renderer compares the two.
 */
export type DrawnSize = readonly [along: number, up: number, across: number];
export const drawnSizeM = (componentId: string) =>
  (sizes as unknown as Record<string, DrawnSize | undefined>)[
    plainPartId(componentId)
  ];

/** The largest part a small shop has room for: floor in square metres, and
 * height in metres. */
const SMALL_SHOP = { floorM2: 4.1, upM: 2 } as const;
/** Such a part is sold only in a showroom, where one can walk round it. */
export function needsShowroom(componentId: string) {
  const size = drawnSizeM(componentId);
  if (!size) return false;
  const [along, up, across] = size;
  return along * across > SMALL_SHOP.floorM2 || up > SMALL_SHOP.upM;
}
