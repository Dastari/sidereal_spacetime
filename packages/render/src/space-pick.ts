import { isMassive } from "@sidereal/sim/rock-carving";

type Point = { x: number; y: number; z: number };

/** Test only presented tracks on a click. Small contacts keep a minimum
 * angular hit area even when the flight camera zooms out. */
export function spacePick(
  origin: Point,
  direction: Point,
  pixelSlope: number,
  /** Way to the first solid surface that is drawn: what lies behind is hidden. */
  seenM = Infinity,
) {
  let best = Infinity,
    id: string | undefined;
  return {
    offer(key: string, x: number, y: number, z: number, radius: number) {
      const dx = x - origin.x,
        dy = y - origin.y,
        dz = z - origin.z;
      const t = dx * direction.x + dy * direction.y + dz * direction.z;
      if (!(t > 0)) return;
      const miss = Math.hypot(
        dx - t * direction.x,
        dy - t * direction.y,
        dz - t * direction.z,
      );
      if (miss > Math.max(radius, t * pixelSlope * 12)) return;
      const near = t - Math.sqrt(Math.max(0, radius * radius - miss * miss));
      if (near < best && near < seenM) {
        best = near;
        id = key;
      }
    },
    get id() {
      return id;
    },
  };
}

interface Body {
  id: string;
  kind: string;
  x: number;
  y: number;
  radius: number;
}
export const isMassiveRock = ({
  kind,
  radius,
}: Pick<Body, "kind" | "radius">) => kind === "asteroid" && isMassive(radius);
/** The massive rock over this place of the flight plane. It is wide and flat, ships fly in its cuts,
 * and its sphere would reach in front of all of them, so it counts after everything else. */
export function massiveRockAt<T extends Body>(
  bodies: readonly T[],
  x: number,
  y: number,
): T | undefined {
  let best: T | undefined,
    nearest = 1;
  for (const body of bodies) {
    if (!isMassiveRock(body)) continue;
    const away = Math.hypot(x - body.x, y - body.y) / body.radius;
    if (away > nearest) continue;
    nearest = away;
    best = body;
  }
  return best;
}
