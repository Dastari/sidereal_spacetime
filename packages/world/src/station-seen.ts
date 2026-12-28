/** The remembered answer to "from which rooms is this person seen", and when it still counts. */
import type { StationPlace, StationReadContext } from "./station-visit";

export type Whereabouts = Pick<
  StationPlace,
  "station" | "stationId" | "deck"
> & {
  visit: { characterId: string; linkId: string };
};
/** Doors and lifts are not in it: who changes one renews the rows (`station-sight-changes.ts`), and
 * a view that asked for them would run for every door of the station. */
export const sightStamp = ({
  station: { plan },
  visit: { linkId },
}: Omit<Whereabouts, "deck">) => {
  // Each view asks this twice for everybody in the room.
  let stamps = sightStamps.get(plan);
  if (!stamps) sightStamps.set(plan, (stamps = new Map()));
  let stamp = stamps.get(linkId);
  if (!stamp)
    stamps.set(
      linkId,
      (stamp = JSON.stringify([plan.id, plan.revision, linkId])),
    );
  return stamp;
};
export const sightStamps = new WeakMap<object, Map<string, string>>();

/** Only for the plan, deck and link that it was made for. */
export function stationSeenAt(ctx: StationReadContext, at: Whereabouts) {
  return matchingSight(
    ctx.db.stationSeen?.characterId.find(at.visit.characterId),
    at,
  );
}

export function matchingSight<
  T extends { stationId: string; deck: number; seenStamp: string },
>(row: T | null | undefined, at: Whereabouts) {
  return row?.stationId === at.stationId &&
    row.deck === at.deck &&
    row.seenStamp === sightStamp(at)
    ? row
    : undefined;
}
