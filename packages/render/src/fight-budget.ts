import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Plane } from "@babylonjs/core/Maths/math.plane";
import type { TargetCamera } from "@babylonjs/core/Cameras/targetCamera";
import type { Scene } from "@babylonjs/core/scene";

/** What the picture of a fight may cost, by the graphics setting. */
export type FightDetail = {
  /** Share of the small pieces of a hit, 1 is all of them. */
  pieces: number;
  /** How often the effects may cover the whole picture before far ones get simpler. */
  layers: number;
};
/** The share of its pieces that an effect at a place of the scene may have now. */
export type Share = (x: number, z: number) => number;
/** What the own guns hit stays important for this long (ms). */
const HEED_MS = 2500,
  /** The budget comes and goes over this time, so that nothing changes at once (ms). */
  EASE_MS = 350,
  /** Metres beyond the edge: the camera of this picture may still move a little. */
  MARGIN_M = 2;

/**
 * The effects of a fight lie over each other, and each layer is painted in full. When they cover the
 * picture more often than the setting allows, those far from what the player looks at get fewer pieces:
 * never the middle of the picture, where the own ship is, and never what the own guns hit.
 */
export function createFightBudget(scene: Scene) {
  const planes = Array.from({ length: 6 }, () => new Plane(0, 0, 0, 0)),
    heeded: { x: number; z: number; until: number }[] = [];
  let detail: FightDetail = { pieces: 1, layers: Infinity },
    /** Square metres and half the height of the picture, at the height of the ships. */
    area = Infinity,
    half = Infinity,
    /** Where the camera looks: at the own ship, or at what the player follows. */
    middle = { x: 0, z: 0 },
    looking = false,
    covered = 0,
    load = 0,
    at = 0,
    frame = { x: 0, y: 0 };
  /** How far from everything the player looks at, 0 to 1, in scene places. */
  function aside(x: number, z: number) {
    let near =
      Math.min(Math.hypot(x, z), Math.hypot(x - middle.x, z - middle.z)) /
        half -
      0.3;
    for (const h of heeded)
      near = Math.min(
        near,
        Math.hypot(x - h.x + frame.x, z + h.z - frame.y) / half - 0.2,
      );
    return Math.min(1, Math.max(0, near / 0.4));
  }
  const share: Share = (x, z) =>
    detail.pieces * (load ? 1 - 0.6 * load * aside(x, z) : 1);
  return {
    get detail() {
      return detail;
    },
    /** How far beyond its budget the fight is, 0 to 1. */
    get load() {
      return load;
    },
    begin(
      now: number,
      view: { x: number; y: number; pixelsPerM?: number },
      wanted: FightDetail,
    ) {
      detail = wanted;
      frame = view;
      const engine = scene.getEngine(),
        px = view.pixelsPerM ?? 0,
        high = engine.getRenderHeight(),
        wide = engine.getRenderWidth();
      area = px > 0 ? (wide * high) / px ** 2 : Infinity;
      half = px > 0 ? high / px / 2 : Infinity;
      const over = covered / area / detail.layers - 1,
        want = Math.min(1, Math.max(0, over)),
        way = Math.min(1, Math.max(0, now - at) / EASE_MS);
      load += (want - load) * way;
      at = now;
      covered = 0;
      for (let i = heeded.length - 1; i >= 0; i--)
        if (heeded[i]!.until <= now) heeded.splice(i, 1);
      // As the last picture had it: the camera of this one is not set yet.
      const camera = scene.activeCamera as TargetCamera | null;
      looking = !!camera && px > 0;
      const to = camera?.getTarget?.();
      if (to) middle = { x: to.x, z: to.z };
      if (looking) Frustum.GetPlanesToRef(scene.getTransformMatrix(), planes);
    },
    /** World XY of something that the player is busy with. */
    heed(x: number, y: number) {
      const old = heeded.find((h) => Math.hypot(h.x - x, h.z - y) < 6);
      if (old) old.until = at + HEED_MS;
      else if (heeded.length < 8) heeded.push({ x, z: y, until: at + HEED_MS });
    },
    /** Whether any of it can be in the picture. */
    sees(x: number, y: number, z: number, radius: number) {
      if (looking)
        // Near and far come first and never leave anything out here.
        for (let i = 2; i < 6; i++)
          if (
            planes[i]!.normal.x * x +
              planes[i]!.normal.y * y +
              planes[i]!.normal.z * z +
              planes[i]!.d <
            -radius - MARGIN_M
          )
            return false;
      return true;
    },
    spend(metres2: number) {
      covered += metres2;
    },
    aside,
    share,
  };
}
export type FightBudget = ReturnType<typeof createFightBudget>;
