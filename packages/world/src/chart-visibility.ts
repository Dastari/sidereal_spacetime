import { STATION_PLANS } from "@sidereal/content/station-plan";
import { constructionHash } from "@sidereal/sim/construction-transactions";
import type { SpaceRegion } from "@sidereal/sim/space-background";
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { workVisibility } from "./rules/work-visibility";

type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** Plans whose names actually appear in `json`. Computed once per system-map revision. */
export function mentionedStationPlans(
  json: string,
): readonly (typeof STATION_PLANS)[number][] {
  const lower = json.toLowerCase();
  return STATION_PLANS.filter((p) => lower.includes(p.name.toLowerCase()));
}

/** A field is public. Its chart label, zone id and membership history can
 * also name a station the pilot does not know. Only alias presentation ids.
 * The simulation, saved memberships and rock generation use the originals. */
export function chartLabels(
  ctx: Read,
  json: string,
  mentioned?: readonly (typeof STATION_PLANS)[number][],
) {
  const candidates = mentioned ?? mentionedStationPlans(json);
  if (!candidates.length) return;
  const access = workVisibility(ctx, ctx.sender);
  const hidden = candidates.filter((p) => !access.text(p.name));
  if (!hidden.length) return;
  const id = (value: string) =>
    hidden.some((p) => value.toLowerCase().includes(p.name.toLowerCase()))
      ? "chart-" + constructionHash(value).slice(0, 24)
      : value;
  function name(value: string) {
    for (const plan of hidden) {
      const at = value.toLowerCase().indexOf(plan.name.toLowerCase());
      if (at < 0) continue;
      const rest = value.slice(at + plan.name.length).trim();
      if (at || !rest || !access.text(rest)) return "Asteroid field";
      return rest[0]!.toUpperCase() + rest.slice(1);
    }
    return value;
  }
  return { key: hidden.map((p) => p.id).join("|"), id, name };
}

/** Called only on a cache miss. Never change the common region in place. */
export function chartFor(
  region: SpaceRegion,
  labels: NonNullable<ReturnType<typeof chartLabels>>,
) {
  const { id, name } = labels;
  return {
    ...region,
    charted: region.charted?.map((f) => ({
      ...f,
      id: id(f.id),
      name: name(f.name),
    })),
    fields: region.fields.map((f) => ({ ...f, id: id(f.id) })),
    zones: region.zones?.map((z) => ({
      ...z,
      id: id(z.id),
      name: name(z.name),
      parentId: z.parentId && id(z.parentId),
    })),
  };
}
