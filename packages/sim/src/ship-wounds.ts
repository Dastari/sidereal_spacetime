/**
 * What everybody who sees a ship can see of its damage (#422): where the hull is open and which
 * outside parts are gone or damaged. No information about the inside.
 *
 * One line of text for each ship: `16,-40 16,-32|turret,dish`. The holes are places on the 1/16 m
 * lattice of the ship. The optional third field holds letters: `x` for final loss, `o` for a ship without
 * any power, whose lamps are out. The fourth holds sorted exterior health bands, e.g. `|turret||{"dish":65}`.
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
  /** No reactor runs and its batteries are empty: lamps and windows are out. */
  readonly dark?: boolean;
  readonly health?: Readonly<Record<string, number>>;
}

const ENDED = "x",
  DARK = "o";

/** Empty when nothing shows. The order does not depend on the order of the rows. */
export function writeShipWounds(
  holes: Iterable<Pick<VoxelCoord, "vx" | "vy">>,
  lost: Iterable<string>,
  ended = false,
  health: Record<string, number> = {},
  dark = false,
) {
  const places = Array.from(holes, ({ vx, vy }) => `${vx},${vy}`)
      .sort()
      .slice(0, MAX_SHOWN_HOLES)
      .join(" "),
    parts = [...lost].sort().join(",");
  const state = (ended ? ENDED : "") + (dark ? DARK : ""),
    keys = Object.keys(health).sort();
  if (keys.length)
    return [places, parts, state, JSON.stringify(health, keys)].join("|");
  if (state) return `${places}|${parts}|${state}`;
  return places || parts ? `${places}|${parts}` : "";
}

export function readShipWounds(text: string): ShipWounds {
  const [places = "", parts = "", state = "", json] = text.split("|");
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
    ...(state.includes(ENDED) && { ended: true }),
    ...(state.includes(DARK) && { dark: true }),
    ...(json ? { health: JSON.parse(json) as Record<string, number> } : {}),
  };
}
