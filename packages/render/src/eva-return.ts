import type { ConstructionRenderInput } from "./construction-instance";

/** One hidden, owner-only render assembly. Never retain a visitor's deck,
 * cargo, crew, selection, input handlers or collision state in this slot. */
export function createEvaReturn<T extends { dispose(): void }>() {
  let parked:
    | {
        source: ConstructionRenderInput;
        value: T;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  function clear() {
    if (!parked) return;
    clearTimeout(parked.timer);
    const { value } = parked;
    parked = undefined;
    value.dispose();
  }
  const matches = (
    next: ConstructionRenderInput | undefined,
    ownerShipId: string | undefined,
  ) =>
    !!parked &&
    !!next &&
    ownerShipId === parked.source.instanceId &&
    parked.source.instanceId === next.instanceId &&
    parked.source.deckId === next.deckId &&
    parked.source.documentJson === next.documentJson &&
    parked.source.furnishingsJson === next.furnishingsJson &&
    parked.source.furnishingRevision === next.furnishingRevision;
  return {
    clear,
    has: matches,
    retainOnly(ownerShipId: string | undefined) {
      if (parked && parked.source.instanceId !== ownerShipId) clear();
    },
    park(source: ConstructionRenderInput, value: T) {
      clear();
      parked = { source, value, timer: setTimeout(clear, 120_000) };
    },
    take(
      next: ConstructionRenderInput | undefined,
      ownerShipId: string | undefined,
    ) {
      if (!parked) return;
      const { value, timer } = parked;
      if (!matches(next, ownerShipId)) {
        clear();
        return;
      }
      clearTimeout(timer);
      parked = undefined;
      return value;
    },
  };
}
