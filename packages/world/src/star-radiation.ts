/** The stars that radiate, as places that harm ships (#1716). What happens there is in `ship-hazards.ts`. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { scenicBody } from "@sidereal/content/shared-system";
import { starRadiation, type StarTraits } from "@sidereal/content/stars";
import {
  starHazard,
  type RadiatingStar,
} from "@sidereal/sim/stellar-radiation";
import type world from "./index";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** What a star is changes only when its map is published, and ships in supercruise ask in every step. */
const known = new Map<string, ReturnType<typeof starRadiation>>();
function radiationOf(body: Parameters<typeof scenicBody>[0], starJson: string) {
  const key = `${body.id}|${body.appearance}|${starJson}`;
  if (!known.has(key)) {
    if (known.size >= 64) known.clear();
    known.set(
      key,
      starRadiation(
        scenicBody(body).appearance,
        starJson ? (JSON.parse(starJson) as StarTraits) : undefined,
      ),
    );
  }
  return known.get(key);
}

/** The stars of a system that radiate, with the kind that players see. */
export function radiatingStars(
  db: Pick<Context["db"], "systemBody" | "bodyWorldMotion">,
  systemId: string,
): RadiatingStar[] {
  const found: RadiatingStar[] = [];
  for (const body of db.systemBody.by_system.filter(systemId)) {
    if (body.kind !== "star") continue;
    const at = db.bodyWorldMotion.bodyId.find(body.id),
      own = radiationOf(body, body.starJson);
    if (at && own) found.push({ id: body.id, x: at.x, y: at.y, ...own });
  }
  return found;
}

/** What the stars of a system do to ships. */
export const starHazards = (
  db: Parameters<typeof radiatingStars>[0],
  systemId: string,
) => radiatingStars(db, systemId).map(starHazard);
