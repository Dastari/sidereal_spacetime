import type { Identity } from "spacetimedb";
import { SenderError, type ReducerCtx } from "spacetimedb/server";
import {
  cratesInWorld,
  cratesOfOne,
  passesInWorld,
  passesOfOne,
  visitorsInWorld,
  visitorsOfOne,
} from "@sidereal/content/economy-private";
import { economyFactors } from "@sidereal/content/economy-factors";
import type world from "./index";

type Db = ReducerCtx<typeof world.schemaType>["db"];
type Setting = { read(factors: ReturnType<typeof economyFactors>): number };

/** What the whole world shares is divided: nobody fills it for everybody else. What stands already
 * stays, also above a share that became smaller. */
const LIMITS = {
  crates: [cratesInWorld, cratesOfOne, "crates"],
  passes: [passesInWorld, passesOfOne, "passes"],
  access: [passesInWorld, passesOfOne, "people with access to your cargo"],
  visitors: [visitorsInWorld, visitorsOfOne, "visitors"],
} as const satisfies Record<string, readonly [Setting, Setting, string]>;

/** Why there is no room for one more of a player, if so. */
export function noRoomFor(
  what: keyof typeof LIMITS,
  inWorld: number | bigint,
  /** What the player has of it; read only while the world has room. */
  ofOne: () => number,
) {
  const [most, share, name] = LIMITS[what],
    factors = economyFactors();
  if (inWorld >= most.read(factors))
    return "The world has no room for more at the moment. Try again later";
  const own = share.read(factors);
  if (ofOne() >= own)
    return `You have reached the most ${name} for one player: ${own}`;
}
export function needRoomFor(...args: Parameters<typeof noRoomFor>) {
  const refusal = noRoomFor(...args);
  if (refusal) throw new SenderError(refusal);
}
export const mostCrates = () => BigInt(cratesInWorld.read(economyFactors()));

/** Rows on all ships and stations of an owner. */
export function onShipsOf(
  db: Pick<Db, "ship">,
  owner: Identity,
  rowsOf: (shipId: string) => Iterable<unknown>,
) {
  let sum = 0;
  for (const { id } of db.ship.by_owner.filter(owner))
    for (const _ of rowsOf(id)) sum++;
  return sum;
}
