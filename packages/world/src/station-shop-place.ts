/** Where a customer is, for the shops. */
import type { StationFurnish } from "@sidereal/content/station-furnish";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { ShopVisitor } from "@sidereal/sim/station-shops";
import { stationToWing } from "@sidereal/sim/station-structure";
import { knowsStation } from "./rules/work-visibility";
import { stationPlace, type StationReadContext } from "./station-visit";

/** Set only on a private test database: whoever is not on a station then has
 * every shop of this plan in reach. Unset on every other database. */
export const SHOP_TEST_PLAN_ENV_KEY = "SIDEREAL_SHOP_TEST_PLAN" as const;
export interface ShopPlace {
  stationId: string;
  plan: StationPlan;
  furnish?: StationFurnish;
  /** Undefined on the test place, which has no floor to stand on. */
  visitor?: ShopVisitor;
  /** The same place, metres of the station. */
  spot?: StationPoint;
}
export function shopPlace(
  ctx: Parameters<typeof knowsStation>[0] & {
    env?: { readonly [SHOP_TEST_PLAN_ENV_KEY]?: string | null };
  },
  actor: Parameters<typeof stationPlace>[1],
  roomOf = (
    _ctx: StationReadContext,
    place: NonNullable<ReturnType<typeof stationPlace>>,
  ) => place.room,
): ShopPlace | undefined {
  const here = stationPlace(ctx, actor);
  if (here) {
    const owner = ctx.db.character.id.find(actor.id)?.owner;
    if (!owner || !knowsStation(ctx, owner, here.stationId)) return undefined;
    const { plan } = here.station;
    const room = here.station.rooms.get(roomOf(ctx, here) ?? "");
    const wing = plan.wings.find((w) => w.id === room?.wing);
    // In a doorway or a joint: on the station, but in no shop's room.
    return room && wing
      ? {
          stationId: here.stationId,
          plan,
          furnish: here.station.furnish,
          visitor: {
            room: room.id,
            get at() {
              return stationToWing(wing, [here.x, here.y]);
            },
          },
          // Read only when asked: a view that knows the room must not follow every step.
          get spot(): StationPoint {
            return [here.x, here.y];
          },
        }
      : undefined;
  }
  return ctx.env?.[SHOP_TEST_PLAN_ENV_KEY] === KEYSTONE_PLAN.id
    ? { stationId: `test:${KEYSTONE_PLAN.id}`, plan: KEYSTONE_PLAN }
    : undefined;
}
