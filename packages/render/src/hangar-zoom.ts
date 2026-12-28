/** How far the view from above goes out while a hatch is shut over the own ship. */
import type { StationPlan } from "@sidereal/content/station-plan";
import { wingToStation } from "@sidereal/sim/station-structure";

/** The walls stand out over the floor toward the camera, and a line of black goes round them. */
const ROUND = 1.05,
  /** The hatch takes three seconds; the picture is there before it. */
  EASE_S = 1.5;

/** Half the height of a picture with north up that a whole room just fills (m). */
export function roomFillsView(
  plan: StationPlan,
  roomId: string,
  station: { x: number; y: number; heading: number },
  /** What the camera looks at. */
  centre: { x: number; y: number },
  /** Width over height of the picture. */
  aspect: number,
): number | undefined {
  const room = plan.rooms.find(({ id }) => id === roomId),
    wing = room && plan.wings.find(({ id }) => id === room.wing);
  if (!wing) return undefined;
  const [x0, y0, x1, y1] = room.rect,
    c = Math.cos(station.heading),
    s = Math.sin(station.heading);
  let half = 0;
  for (const corner of [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ] as [number, number][]) {
    const [u, v] = wingToStation(wing, corner);
    half = Math.max(
      half,
      Math.abs(station.x + u * c - v * s - centre.x) / Math.max(0.1, aspect),
      Math.abs(station.y + u * s + v * c - centre.y),
    );
  }
  return half * ROUND;
}

/** The own zoom of the player stays as it was and comes back when the hatch opens. */
export function createHangarZoom() {
  /** What the wheel chose below. */
  let below: number | undefined,
    limit = Infinity,
    down = false,
    shut = 0;
  const inside = (zoom: number) => Math.min(below ?? zoom, limit);
  return {
    /** The zoom to draw. `most` is how far it goes under a shut hatch, else undefined. */
    frame(zoom: number, most: number | undefined, dt: number, cut = false) {
      down = most !== undefined;
      if (down) limit = most!;
      const step = cut ? 1 : Math.max(0, dt) / EASE_S;
      shut = Math.max(0, Math.min(1, shut + (down ? step : -step)));
      if (!shut) {
        below = undefined;
        return zoom;
      }
      const part = shut * shut * (3 - 2 * shut);
      return zoom * (inside(zoom) / zoom) ** part;
    },
    /** One turn of the wheel: gives the own zoom after it. */
    wheel(zoom: number, turn: (from: number) => number) {
      if (!down) return turn(zoom);
      below = Math.min(limit, turn(inside(zoom)));
      return zoom;
    },
  };
}
