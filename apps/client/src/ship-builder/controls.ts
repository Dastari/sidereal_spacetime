import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";

export const SMALL_CORE = "computer-core.sm";
const cache = new WeakMap<
  ShipPrefabDocumentV1,
  { revision: string; used: number; capacity: number; perCore: number }
>();

/** Installed ratings for a finished plan, before damage or loss of power. */
export function plannedControls(
  doc: ShipPrefabDocumentV1,
  revision: string,
  extra: readonly string[] = [],
) {
  let base = cache.get(doc);
  if (!base || base.revision !== revision || extra.length) {
    const parts = new Map(
      shipComponentCatalogFor(revision).components.map((part) => [
        part.id,
        part.data,
      ]),
    );
    let used = 0,
      capacity = 0;
    for (const id of [...doc.mounts.map((m) => m.component), ...extra]) {
      const data = parts.get(id);
      used += data?.controlSlotsUsed ?? 0;
      capacity += data?.controlSlots ?? 0;
    }
    base = {
      revision,
      used,
      capacity,
      perCore: parts.get(SMALL_CORE)?.controlSlots ?? 0,
    };
    if (!extra.length) cache.set(doc, base);
  }
  const { used, capacity, perCore } = base;
  const add = perCore ? Math.max(0, Math.ceil((used - capacity) / perCore)) : 0;
  return {
    text: `${used} of ${capacity}`,
    add,
    advice:
      add === 1
        ? "Add a Computer core SM"
        : add
          ? `Add ${add} Computer core SM units`
          : undefined,
  };
}
