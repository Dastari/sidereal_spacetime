/**
 * Where a customer is, for the shops. One function, so the station location of
 * the core lane (#490) replaces the test place without touching the shop rules.
 */
import type { StationPlan } from "@sidereal/content/station-plan";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import type { ShopVisitor } from "@sidereal/sim/station-shops";

/** Set only on a private test database: every shop of this plan is in reach. On
 * any other database it is unset, no shop can be reached and nothing is sent. */
export const SHOP_TEST_PLAN_ENV_KEY = "SIDEREAL_SHOP_TEST_PLAN" as const;
export interface ShopPlace {
  stationId: string;
  plan: StationPlan;
  /** Undefined on the test place, which has no floor to stand on. */
  visitor?: ShopVisitor;
}
export function shopPlace(ctx: {
  env?: { readonly [SHOP_TEST_PLAN_ENV_KEY]?: string | null };
}): ShopPlace | undefined {
  return ctx.env?.[SHOP_TEST_PLAN_ENV_KEY] === KEYSTONE_PLAN.id
    ? { stationId: `test:${KEYSTONE_PLAN.id}`, plan: KEYSTONE_PLAN }
    : undefined;
}
