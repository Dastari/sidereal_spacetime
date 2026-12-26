interface Visit {
  characterId: string;
  visitId: string;
  instanceId: string;
  deckId: string;
  standingElevationM?: number;
  revision?: bigint;
}
interface Instance {
  id: string;
  revision?: bigint;
  name: string;
  documentJson: string;
  blueprintSha256?: string;
  furnishingsJson?: string;
  furnishingRevision?: bigint;
}
/** Read only the current actor's accepted visit. */
export function constructionPresentation(
  actorId: string | undefined,
  visits: readonly Visit[],
  instances: readonly Instance[],
) {
  const visit = actorId
    ? visits.find((v) => v.characterId === actorId)
    : undefined;
  const instance = visit
    ? instances.find((i) => i.id === visit.instanceId)
    : undefined;
  return {
    visit,
    instance,
    active: !!visit,
    construction:
      instance && visit
        ? {
            instanceId: instance.id,
            documentJson: instance.documentJson,
            furnishingsJson: instance.furnishingsJson,
            furnishingRevision: instance.furnishingRevision,
            deckId: visit.deckId,
            visitId: visit.visitId,
          }
        : undefined,
  };
}
