import { formSeed } from "@sidereal/sim/rock-form";
import { rockGrid, rockResolution } from "@sidereal/sim/rock-pieces";
import {
  ASTEROID_MINERALS,
  orePattern,
  type AsteroidMineral,
} from "@sidereal/sim/rock-shape";
import { oreOnSkin, unpackSkin } from "@sidereal/sim/rock-sight";
import type { RockModel } from "./job";
import { LARGE_M } from "./large";

export const mineralOf = (appearance?: string): AsteroidMineral =>
  ASTEROID_MINERALS.find((id) => id === appearance) ?? "none";

/** Rocks of about one size share their pictures. The step between two sizes, and a size at which their
 * cells change (`rockResolution`). */
const SIZE_STEP = 1.25,
  SIZE_AT = 8;
/** The radius for which the picture of a rock is made; it is drawn a little larger or smaller. A large rock
 * has one of its own, for its cells are as wide as a laser cuts. */
export const madeFor = (radius: number) =>
  radius >= LARGE_M
    ? radius
    : SIZE_AT *
      SIZE_STEP **
        (radius < SIZE_AT
          ? Math.min(-1, sizeOf(radius))
          : Math.min(5, sizeOf(radius)));
const sizeOf = (radius: number) =>
  Math.round(Math.log(radius / SIZE_AT) / Math.log(SIZE_STEP));

/** Where the ore lies in the cells of a rock that breaks, by the number of its vein; -1 is bare rock. They
 * share their pictures, so their ore follows their form. Of a large one only the server knows it. */
export function veinOf(seed: number, radius: number, ore: AsteroidMineral) {
  const { n, solid } = rockGrid(seed, radius),
    at = orePattern(formSeed(seed), n, ore);
  return Int8Array.from(solid, (rock, k) =>
    rock && ore !== "none" && at(k % n, Math.floor(k / n)) ? 0 : -1,
  );
}

const skins = new Map<string, Uint8Array>();
export interface SeenRock {
  seed: number;
  /** Of the whole rock, also for a piece of it. */
  radius: number;
  /** What it looks like from afar: its first ore. */
  appearance?: string;
  /** Of a large one its ores in their order, "" for those that nobody has seen, and where the first
   * comes up to its skin (`packSkin`), as the server tells them. */
  minerals?: string;
  skin?: string;
}
/** A small rock's skin follows only its form, grid size and first ore.
 * A large one also needs the exact skin supplied by the server. Keep that
 * encoded so grouping the field does not have to generate or unpack cells. */
export function fieldRockKey(rock: SeenRock, step: number) {
  const { seed, radius, minerals, appearance } = rock;
  return [
    formSeed(seed),
    rockResolution(radius),
    madeFor(radius),
    mineralOf(minerals?.split(",", 1)[0] ?? appearance),
    radius < LARGE_M ? "" : rock.skin,
    step.toFixed(3),
  ].join();
}

/** What the picture of a rock is made from, with triangles of about `step` metres. */
export function rockModel(rock: SeenRock, step: number): RockModel {
  const { seed, radius, minerals, appearance } = rock,
    ores = (minerals?.split(",") ?? [appearance]).map(mineralOf),
    form = formSeed(seed),
    n = rockResolution(radius),
    key = [form, n, ores[0]].join();
  let skin = radius < LARGE_M ? skins.get(key) : unpackSkin(rock.skin);
  if (!skin)
    skins.set(key, (skin = oreOnSkin(veinOf(seed, radius, ores[0]!), n)));
  return { ...{ form, n, radius: madeFor(radius), ores, skin }, step };
}

/** Width of its triangles in the picture, about, and by how much it may be off before it is made anew. */
const TRIANGLE_PX = 5.5,
  FINER_AT = 1.2,
  COARSER_AT = 0.75;
/** Metres: the finest triangles of a rock when it is near. */
export const finestStep = (radius: number) =>
  radius >= LARGE_M
    ? 1.4 * Math.max(1, Math.sqrt(radius / 60))
    : Math.max(0.3, Math.min(1, 0.055 * radius));
/** How fine a rock is made whose radius is `px` in the picture. `now`: as it is, which stays if it is good
 * enough. */
export function stepFor(radius: number, px: number, now?: number): number {
  const finest = finestStep(radius),
    steps = [0.2, 0.14, 0.085, 0.06, 0.045]
      .map((share) => share * radius)
      .filter((step) => step > 1.2 * finest),
    /** The coarsest whose triangles are not wider than that. */
    within = (wide: number) =>
      steps.find((step) => (step * px) / radius <= wide * TRIANGLE_PX) ??
      finest;
  if (now === undefined) return within(1);
  const [finer, coarser] = [within(FINER_AT), within(COARSER_AT)];
  return finer < now ? finer : coarser > now ? coarser : now;
}
