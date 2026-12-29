/**
 * What one person can carry in the arms: a small crate, a missile, a part of a ship. The weight
 * decides. The server asks this, and the screen shows the same answer before anybody lifts.
 */
import { tunedRow } from "@sidereal/content/economy-factors";
import { cargoContainerSpec, isPlayerCargoSizeClass } from "./cargo-containers";

export const CARRY = tunedRow(
  "carry-load",
  "Carrying",
  {
    /** Up to here one arm is enough, and the other keeps a small gun. */
    oneArmKg: 15,
    /** Up to here two arms are enough. */
    twoArmsKg: 120,
    /** Part of the walking pace that is left under the heaviest load. */
    slowest: 0.5,
    /** A hit of this size makes it fall. */
    hitDamage: 4,
    /** Check for people moving out of the way after a failed forced drop. */
    retrySeconds: 10,
  },
  {
    oneArmKg: ["Load for one arm", "kg", 1, 60, 1],
    twoArmsKg: ["Load for two arms", "kg", 5, 1000],
    slowest: ["Pace under the heaviest load", "share", 0.1, 1, 2],
    hitDamage: ["Damage that makes a load fall", "points", 0, 100, 1],
    retrySeconds: ["Check for a clear drop spot", "s", 1, 60],
  },
  true,
);

/** How far from the body a load can be taken up and put down, metres. */
export const CARRY_REACH_M = 1.8;

export type Load = { arms: 1 | 2; pace: number };
const kg = (n: number) =>
  `${n < 10 ? Math.round(n * 10) / 10 : Math.round(n)} kg`;

export function loadOf(massKg: number, bulky = false): Load | string {
  const { oneArmKg, twoArmsKg, slowest } = CARRY;
  if (!(massKg <= twoArmsKg))
    return `Too heavy to carry: ${kg(massKg)}, and one person manages ${kg(twoArmsKg)}. Use a tractor beam, a drone or a crane`;
  const arms = bulky || massKg > oneArmKg ? 2 : 1;
  if (arms === 1) return { arms, pace: 1 };
  const share =
    Math.max(0, massKg - oneArmKg) / Math.max(1, twoArmsKg - oneArmKg);
  return { arms, pace: 1 - (1 - slowest) * Math.min(1, share) };
}

/** A crate that fits between two arms: a player's crate, at most one metre each way. */
export function crateFitsArms(sizeClass: string): boolean {
  const spec = cargoContainerSpec(sizeClass);
  return (
    !!spec &&
    isPlayerCargoSizeClass(sizeClass) &&
    spec.mountKind === "floor" &&
    Math.max(spec.footprintCellsX, spec.footprintCellsY, spec.heightM) <= 1
  );
}

/** Goods that people carry in the arms rather than in the bag. */
export const isBulky = (d: {
  readonly width: number;
  readonly height: number;
  readonly massKg: number;
  readonly equipSlot?: string;
}) =>
  !d.equipSlot &&
  (d.massKg > 10 || Math.max(d.width, d.height) > 3 || d.width * d.height >= 8);

/** The walk of a loaded body. The server and the prediction both slow it down with this. */
export function loadedWalk<
  T extends { dx: number; dy: number; sprint: boolean },
>(command: T, pace: number): T {
  if (pace >= 1) return command;
  const k = pace / Math.max(1, Math.hypot(command.dx, command.dy));
  return { ...command, dx: command.dx * k, dy: command.dy * k };
}
