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
  return {
    clear,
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
      const { source, value, timer } = parked;
      if (
        !next ||
        ownerShipId !== source.instanceId ||
        source.instanceId !== next.instanceId ||
        source.deckId !== next.deckId ||
        source.documentJson !== next.documentJson ||
        source.furnishingsJson !== next.furnishingsJson ||
        source.furnishingRevision !== next.furnishingRevision
      ) {
        clear();
        return;
      }
      clearTimeout(timer);
      parked = undefined;
      return value;
    },
  };
}
