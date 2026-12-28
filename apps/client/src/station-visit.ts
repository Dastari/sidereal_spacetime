/** Ashore, the character's shipId identifies the floor they walk on. Only
 * a matching visit ties that floor to a return ship, never to its controls. */
export type StationVisit = {
  characterId: string;
  stationId: string;
  returnShipId: string;
};
export function stationVisitFor(
  actor: { id: string; shipId: string; connected: boolean } | undefined,
  visits: Iterable<StationVisit>,
) {
  if (!actor?.connected) return;
  for (const visit of visits)
    if (visit.characterId === actor.id && visit.stationId === actor.shipId)
      return visit;
}
