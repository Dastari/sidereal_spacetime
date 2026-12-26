import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { STAR_HEARD_M, starKind, type StarSort } from "@sidereal/content/stars";
import type { SpaceBodyState } from "./index";
import { magnetTurn } from "./stellar-neutron";

/** What the ear needs of the star, in every frame. */
export interface StarHeard {
  id: string;
  sort: StarSort;
  /** 0 where nothing is heard yet, 1 right over it. */
  near: number;
  /** Of a pulsar: how much one of its beams points here, 0 to 1. It never jumps. */
  sweep: number;
}
const turn = new Quaternion(),
  beam = new Vector3();
/** `age`: the clock of its picture, so that eye and ear agree. */
export function starHeard(
  star: Pick<SpaceBodyState, "id" | "appearance" | "x" | "y" | "height">,
  ship: { x: number; y: number },
  age: number,
): StarHeard | undefined {
  const sort = starKind(star.appearance)?.sort,
    x = ship.x - star.x,
    y = ship.y - star.y,
    near = 1 - Math.hypot(x, y) / STAR_HEARD_M;
  if (!sort || near <= 0) return;
  let sweep = 0;
  if (sort === "pulsar") {
    Vector3.Up().rotateByQuaternionToRef(magnetTurn(age, true, turn), beam);
    const towards =
      Math.abs(beam.x * x - beam.y * star.height - beam.z * y) /
      Math.hypot(x, y, star.height);
    sweep = Math.max(0, (towards - 0.3) / 0.7) ** 2;
  }
  return { id: star.id, sort, near, sweep };
}
