import { readShipWounds } from "@sidereal/sim/ship-wounds";

/** A version of the ship that is drawn while it is small in the picture. */
interface Merged {
  update(pixelsPerMetre: number): boolean;
}

/**
 * Which version of the own ship is drawn at which size. A lost ship is always drawn from its single parts:
 * the torn hull (`wreck-hull.ts`) hides them by the same mask as the merged versions do. With both at work a
 * wreck was drawn twice after flying out.
 */
export function createFlightScale(
  far: Merged | undefined,
  detail: Merged | undefined,
) {
  let heard: string | undefined,
    lost = false,
    torn = false,
    scale = Infinity;
  function draw() {
    const now = lost || torn ? Infinity : scale,
      changed = far?.update(now) ?? false;
    if (!detail?.update(now)) return changed;
    far?.update(now);
    return true;
  }
  return {
    /** True when the ship is drawn in another way from now on. */
    update(pixelsPerMetre: number): boolean {
      scale = pixelsPerMetre;
      return draw();
    },
    /** Before the picture shows these wounds: the parts are back before the first of them is torn. */
    before(wounds: string | undefined): boolean {
      if (wounds === heard) return false;
      heard = wounds;
      const was = lost;
      lost = !!readShipWounds(wounds ?? "").ended;
      return lost && !was && draw();
    },
    /** What the picture shows now. A ship that is saved is whole a moment after the word of it. */
    after(ended: boolean) {
      torn = ended;
    },
  };
}
