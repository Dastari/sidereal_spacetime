/**
 * What everybody who sees a ship can see of its damage (#422): where the hull is open and which
 * outside parts are gone. No numbers, and nothing of what is broken inside.
 *
 * One line of text for each ship: `16,-40 16,-32|turret,dish`. The holes are places on the 1/16 m
 * lattice of the ship. A ship that nobody can save any more ends with `|x`.
 */
import { voxelToMetresCenter, type VoxelCoord } from "./ship-voxel-damage";

/** More than this no longer reads as single holes. */
export const MAX_SHOWN_HOLES = 96;

export interface ShipWounds {
  /** In the frame of the ship, metres. */
  readonly holes: readonly [number, number][];
  /** Mount ids. */
  readonly lost: readonly string[];
  /** Beaten for good. */
  readonly ended?: boolean;
}
const ENDED = "x";

/** Empty when nothing shows. The order does not depend on the order of the rows. */
export function writeShipWounds(
  holes: Iterable<Pick<VoxelCoord, "vx" | "vy">>,
  lost: Iterable<string>,
  ended = false,
) {
  const places = Array.from(holes, ({ vx, vy }) => `${vx},${vy}`)
      .sort()
      .slice(0, MAX_SHOWN_HOLES)
      .join(" "),
    parts = [...lost].sort().join(",");
  if (ended) return `${places}|${parts}|${ENDED}`;
  return places || parts ? `${places}|${parts}` : "";
}

export function readShipWounds(text: string): ShipWounds {
  const [places = "", parts = "", end] = text.split("|");
  return {
    holes: places
      .split(" ")
      .filter(Boolean)
      .flatMap((place) => {
        const [vx, vy] = place.split(",").map(Number);
        if (!Number.isInteger(vx) || !Number.isInteger(vy)) return [];
        const [x, y] = voxelToMetresCenter({ vx: vx!, vy: vy!, vz: 0 });
        return [[x, y] as [number, number]];
      }),
    lost: parts.split(",").filter(Boolean),
    ...(end === ENDED && { ended: true }),
  };
}
