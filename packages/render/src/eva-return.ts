import type { ConstructionRenderInput } from "./construction-instance";

export interface EvaReturnTarget {
  source: ConstructionRenderInput;
  ownerShipId: string;
  begin: boolean;
}

export interface EvaReturnClaim<T> {
  ready: Promise<T>;
  loaded: boolean;
  cancel(): void;
}

export interface EvaReturnOptions<T extends { dispose(): void }> {
  /** Builds the owner's ship in quiet slices out of view when it is not parked yet. */
  load?: (source: ConstructionRenderInput, urgent: () => boolean) => Promise<T>;
}

const sourceKey = (source: ConstructionRenderInput) =>
  JSON.stringify([
    source.instanceId,
    source.deckId,
    source.documentJson,
    source.furnishingsJson ?? "",
    String(source.furnishingRevision ?? ""),
  ]);

/** One hidden, owner-only render assembly for the player's own ship. Stays kept
 * while the ship is near, docked at the same station or the return ship, and is
 * released only when really far away, ownership ends or the ship changes. Never
 * retains a visitor's deck, cargo, crew, selection, input handlers or collision. */
export function createEvaReturn<T extends { dispose(): void }>(
  options?: EvaReturnOptions<T>,
) {
  interface Slot {
    source: ConstructionRenderInput;
    ownerShipId: string;
    key: string;
    ready: Promise<T>;
    value?: T;
    urgent: boolean;
    cancelled: boolean;
  }
  let slot: Slot | undefined;
  let failedKey: string | undefined;

  function disposeSlot(target: Slot) {
    target.cancelled = true;
    const value = target.value;
    target.value = undefined;
    if (value) value.dispose();
  }

  function clear() {
    if (!slot) return;
    const old = slot;
    slot = undefined;
    disposeSlot(old);
  }

  const matchesSource = (
    current: Slot | undefined,
    next: ConstructionRenderInput | undefined,
    ownerShipId: string | undefined,
  ) =>
    !!current &&
    !!next &&
    ownerShipId === current.ownerShipId &&
    ownerShipId === current.source.instanceId &&
    current.source.instanceId === next.instanceId &&
    current.source.deckId === next.deckId &&
    current.source.documentJson === next.documentJson &&
    current.source.furnishingsJson === next.furnishingsJson &&
    current.source.furnishingRevision === next.furnishingRevision;

  function start(source: ConstructionRenderInput, ownerShipId: string) {
    if (!options?.load) return;
    const key = sourceKey(source);
    let urgent = false;
    const ready = options.load(source, () => urgent);
    const own: Slot = {
      source,
      ownerShipId,
      key,
      ready,
      get urgent() {
        return urgent;
      },
      set urgent(value: boolean) {
        urgent = value;
      },
      cancelled: false,
    };
    slot = own;
    ready.then(
      (value) => {
        if (own.cancelled) {
          value.dispose();
          return;
        }
        own.value = value;
      },
      (error: unknown) => {
        if (slot !== own) return;
        slot = undefined;
        if (!own.cancelled) {
          failedKey = key;
          console.warn("Own ship could not be prepared ahead", error);
        }
      },
    );
  }

  return {
    clear,
    /** Ready (already built) assembly matching this owned ship. */
    has(
      next: ConstructionRenderInput | undefined,
      ownerShipId: string | undefined,
    ) {
      return !!slot?.value && matchesSource(slot, next, ownerShipId);
    },
    /** True when the ready own-ship deck for `shipId` is already built and parked. */
    readyFor(shipId: string) {
      return !!slot?.value && slot.source.instanceId === shipId;
    },
    /** The ready parked assembly, or undefined while empty or still preparing. */
    get value() {
      return slot?.value;
    },
    /** Keep only an assembly owned by `ownerShipId`; drop immediately otherwise. */
    retainOnly(ownerShipId: string | undefined) {
      if (slot && (!ownerShipId || slot.ownerShipId !== ownerShipId)) clear();
    },
    /** Park the player's already-built own ship when stepping off it. */
    park(
      source: ConstructionRenderInput,
      value: T,
      ownerShipId: string = source.instanceId,
    ) {
      if (ownerShipId !== source.instanceId) {
        value.dispose();
        return;
      }
      clear();
      failedKey = undefined;
      slot = {
        source,
        ownerShipId,
        key: sourceKey(source),
        ready: Promise.resolve(value),
        value,
        urgent: false,
        cancelled: false,
      };
    },
    /** Keep a parked/loading own ship while `target` stays valid; start preparing
     * in quiet slices when `begin` is true; release when `target` is undefined. */
    want(target?: EvaReturnTarget) {
      const valid =
        target && target.ownerShipId === target.source.instanceId
          ? target
          : undefined;
      if (!valid) {
        clear();
        failedKey = undefined;
        return;
      }
      const key = sourceKey(valid.source);
      if (key !== failedKey) failedKey = undefined;
      if (matchesSource(slot, valid.source, valid.ownerShipId)) return;
      clear();
      if (valid.begin && failedKey === undefined)
        start(valid.source, valid.ownerShipId);
    },
    /** Take an already-built own ship (sync hit). Clears mismatches. */
    take(
      next: ConstructionRenderInput | undefined,
      ownerShipId: string | undefined,
    ) {
      if (!slot) return;
      if (!matchesSource(slot, next, ownerShipId)) {
        clear();
        return;
      }
      if (!slot.value) return;
      const { value } = slot;
      slot = undefined;
      return value;
    },
    /** Claim either a ready parked own ship or an in-flight sliced preparation
     * (marking it urgent so remaining slices finish at once). Clears mismatches. */
    claim(
      next: ConstructionRenderInput | undefined,
      ownerShipId: string | undefined,
    ): EvaReturnClaim<T> | undefined {
      if (!slot) return;
      if (!matchesSource(slot, next, ownerShipId)) {
        clear();
        return;
      }
      const own = slot;
      slot = undefined;
      if (own.value) {
        const value = own.value;
        own.value = undefined;
        return {
          ready: Promise.resolve(value),
          loaded: true,
          cancel() {
            own.cancelled = true;
          },
        };
      }
      own.urgent = true;
      return {
        ready: own.ready,
        loaded: false,
        cancel() {
          disposeSlot(own);
        },
      };
    },
  };
}
