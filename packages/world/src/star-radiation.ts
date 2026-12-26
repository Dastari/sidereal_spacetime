/** The stars that radiate, as places that harm ships (#1716). What happens there is in `ship-hazards.ts`. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { scenicBody } from "@sidereal/content/shared-system";
import { starRadiation, type StarTraits } from "@sidereal/content/stars";
import type { Hazard } from "@sidereal/sim/area-hazards";
import {
  radiationShare,
  STAR_RADIATION,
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

/** `perS` was found for the whole field of a Wayfarer, which has so much hull, and at a time when radiation
 * kept shields from recharging. So the load has a floor as large as what its generators give back: it runs
 * empty in the same time as before, and better shields hold longer. */
const HULL_M2 = 942,
  FLOOR = 0.0625;
/** The floor comes in over this share of the way inwards. */
const RIM = 0.05;
/** What the stars of a system do to ships. */
export const starHazards = (
  db: Parameters<typeof radiatingStars>[0],
  systemId: string,
): Hazard[] =>
  radiatingStars(db, systemId).map(({ id, x, y, reachM, perS }) => {
    const own = perS / HULL_M2,
      most = own + FLOOR;
    return {
      id,
      depth: (at) => reachM - Math.hypot(at.x - x, at.y - y),
      share: (depthM) =>
        (own * radiationShare(reachM - depthM, reachM) +
          FLOOR * Math.min(1, Math.max(0, depthM / (reachM * RIM)))) /
        most,
      deep: (depthM) => depthM > reachM * STAR_RADIATION.deep,
      harm: { kind: "radiation", perM2S: most, edge: 0 },
    };
  });
