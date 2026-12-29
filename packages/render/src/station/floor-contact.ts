import type { SurfaceMaterialId } from "@sidereal/content/surface-materials";
import type { CompiledStation } from "@sidereal/sim/station-structure";

type Floor = readonly (readonly [number, number])[];
type Patch = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  surface: SurfaceMaterialId;
};
const patches = new WeakMap<Floor, Patch[]>();
export type MarkFloor = (
  surface: SurfaceMaterialId,
  x: number,
  y: number,
  turn: number,
  length: number,
  width?: number,
) => void;

/** Keep just the exceptional strips stamped by the kit. The floor polygon belongs
 * to the compiled plan, so the cache neither owns a mesh nor outlives the plan. */
export function markFloor(floor: Floor): MarkFloor {
  const parts: Patch[] = [];
  patches.set(floor, parts);
  return (surface, x, y, turn, length, width = 1) => {
    const c = Math.round(Math.cos(turn)),
      s = Math.round(Math.sin(turn));
    const u = x + c * length - s * width,
      v = y + s * length + c * width;
    parts.push({
      surface,
      x0: Math.min(x, u),
      y0: Math.min(y, v),
      x1: Math.max(x, u),
      y1: Math.max(y, v),
    });
  };
}

export function stationSurface(
  station: CompiledStation,
  deck: number,
  x: number,
  y: number,
  wall = false,
): SurfaceMaterialId {
  const room = station.roomAt(deck, x, y);
  if (wall)
    return room?.mood?.wall === "rock"
      ? "stone"
      : room?.mood
        ? "steel"
        : "enamel";
  for (const floor of room?.drawnFloors ?? []) {
    const parts = patches.get(floor);
    if (!parts?.length) continue;
    const [a, b] = floor,
      dx = b![0] - a![0],
      dy = b![1] - a![1],
      w = Math.hypot(dx, dy);
    const u = ((x - a![0]) * dx + (y - a![1]) * dy) / w,
      v = ((y - a![1]) * dx - (x - a![0]) * dy) / w;
    const at = parts.find(
      (p) => u >= p.x0 && u < p.x1 && v >= p.y0 && v < p.y1,
    );
    if (at) return at.surface;
  }
  return room?.mood?.floor === "grate"
    ? "grating"
    : room?.kind === "bay"
      ? "casting"
      : "deckplate";
}
