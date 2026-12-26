import { STAR_HEARD_M, starKind, type StarSort } from "@sidereal/content/stars";
import type { SpaceBodyState } from "./index";

/** What the ear needs of the star, in every frame. */
export interface StarHeard {
  id: string;
  sort: StarSort;
  /** 0 where nothing is heard yet, 1 right over it. */
  near: number;
}
export function starHeard(
  star: Pick<SpaceBodyState, "id" | "appearance" | "x" | "y">,
  ship: { x: number; y: number },
): StarHeard | undefined {
  const sort = starKind(star.appearance)?.sort,
    x = ship.x - star.x,
    y = ship.y - star.y,
    near = 1 - Math.hypot(x, y) / STAR_HEARD_M;
  if (!sort || near <= 0) return;
  return { id: star.id, sort, near };
}
