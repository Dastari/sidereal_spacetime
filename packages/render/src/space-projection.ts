import type { Matrix } from "@babylonjs/core/Maths/math.vector";

/** Centre and diameter on screen. x and y are fractions of the viewport;
 * size is a fraction of its height. */
export type ScreenFrame = { x: number; y: number; size: number };
export type SpaceTrack = {
  /** `space:<kind>:<id>` for an entity, `asteroid:<id>` or `salvage:<id>`; absent for a plain
   * point. */
  key?: string;
  /** Accepted world position, used when nothing is drawn for the key yet. */
  x?: number;
  y?: number;
};
export type Sphere = { x: number; y: number; z: number; radius: number };

/** Project a drawn sphere with the displayed camera. `focal` is the vertical
 * scale of its projection matrix. Undefined when the centre is off screen. */
export function projectSphere(
  transform: Matrix,
  focal: number,
  { x, y, z, radius }: Sphere,
): ScreenFrame | undefined {
  const a = transform.m;
  const w = a[3] * x + a[7] * y + a[11] * z + a[15];
  // Also rejects a camera inside the sphere, which has no outline.
  if (!(w > Math.max(0.001, radius))) return;
  const px = (a[0] * x + a[4] * y + a[8] * z + a[12]) / w,
    py = (a[1] * x + a[5] * y + a[9] * z + a[13]) / w;
  if (!(Math.abs(px) <= 1 && Math.abs(py) <= 1)) return;
  return {
    x: 0.5 + px / 2,
    y: 0.5 - py / 2,
    size: (focal * radius) / Math.sqrt(w * w - radius * radius),
  };
}

/** One result per track: a frame, undefined when it is off screen, or "gone"
 * when the world no longer holds that contact. */
export function projectTracks(
  tracks: readonly SpaceTrack[],
  origin: { x: number; y: number },
  transform: Matrix,
  focal: number,
  resolve: (kind: string, id: string) => Sphere | "gone" | "hidden" | undefined,
): (ScreenFrame | "gone" | undefined)[] {
  return tracks.map(({ key, x, y }) => {
    const [, kind, id] = key?.match(/^(?:space:)?([^:]+):(.+)$/) ?? [];
    const drawn = kind ? resolve(kind, id) : undefined;
    if (drawn === "gone") return "gone";
    if (drawn === "hidden") return;
    if (drawn) return projectSphere(transform, focal, drawn);
    if (x === undefined || y === undefined) return;
    return projectSphere(transform, focal, {
      x: x - origin.x,
      y: 0,
      z: origin.y - y,
      radius: 0,
    });
  });
}
