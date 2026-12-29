import { actionText } from "@sidereal/canvas-ui/kit";
import { LAB_STORAGE_FIXTURES } from "@sidereal/content/storage-fixtures";
import { storageName } from "@sidereal/content/furniture-names";
import {
  canisterPlaceOf,
  prefabCargoSockets,
  storagePlaceDesign,
} from "@sidereal/sim/prefab-cargo-sockets";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { prefabShipOf, PREFAB_OBJECT_PREFIX } from "./prefab-objects";
import type { ObjectDetailsState } from "@sidereal/canvas-ui";

/** What a container is called, wherever it is shown: like the piece of furniture that holds it. */
export const placedName = (row: { name: string; placedObjectId?: string }) =>
  storageName(storagePlaceDesign(row.placedObjectId ?? ""), row.name);

/** Visible storage stays inspectable/editable even when inventory access is not disclosed. */
export function storageObjectDetails(
  details: ObjectDetailsState | undefined,
  selection: { storage: boolean; containerId?: string; name?: string },
  provision = false,
): ObjectDetailsState | undefined {
  if (!details || !selection.storage) return details;
  const available =
    !!selection.containerId ||
    (provision &&
      details.placementId.startsWith("prefab:socket:") &&
      (details.distance ?? Infinity) <= 1.8);
  const name = selection.name ?? details.name;
  return {
    ...details,
    name,
    actions: [
      {
        id: "open-storage",
        label: actionText("Open", name),
        enabled: available,
      },
      ...details.actions.filter((action) => action.id !== "open-storage"),
    ],
  };
}

export type PrefabShipBinding = NonNullable<ReturnType<typeof prefabShipOf>>;

const socketKeyCache = new WeakMap<
  PrefabShipBinding,
  Map<string, string | undefined>
>();

/** Pure geometry-derived socket lookup for a parsed prefab ship binding. */
export function prefabStorageSocketKey(
  selectedId: string | undefined,
  ship: PrefabShipBinding | undefined,
): string | undefined {
  if (!selectedId?.startsWith(PREFAB_OBJECT_PREFIX) || !ship) return undefined;
  let bySelected = socketKeyCache.get(ship);
  if (!bySelected) {
    bySelected = new Map();
    socketKeyCache.set(ship, bySelected);
  }
  if (bySelected.has(selectedId)) return bySelected.get(selectedId);
  const object = prefabShipObjects(
    ship.doc,
    ship.catalog,
    ship.furnishings,
  ).find((o) => PREFAB_OBJECT_PREFIX + o.id === selectedId);
  let key: string | undefined;
  // Only tanks have a storage mount. Planning an entire deck (including
  // every wall holder) is particularly expensive on the first inspection.
  if (object?.kind === "component" && canisterPlaceOf(object.componentId))
    key = prefabCargoSockets(ship.doc, 0, ship.catalog).find(
      (s) => s.mountId === object.sourceId,
    )?.key;
  if (object?.kind === "furniture") {
    const [ox, oy] = prefabOrigin(ship.doc);
    const x = -((object.min[1] + object.max[1]) / 2 - oy);
    const y = (object.min[0] + object.max[0]) / 2 - ox;
    const socket = prefabCargoSockets(
      ship.doc,
      0,
      ship.catalog,
      ship.furnishings,
    ).find(
      (s) =>
        (s.sourceId ?? s.key) === object.sourceId &&
        s.designId === object.designId &&
        s.room === object.room &&
        Math.hypot(s.centreM[0] - x, s.centreM[1] - y) < 1e-6,
    );
    key = socket?.key;
  }
  bySelected.set(selectedId, key);
  return key;
}

/** Resolve selected geometry against an already-parsed prefab binding and live disclosed containers. */
export function containerSelectionForShip(
  selectedId: string | undefined,
  containers: readonly {
    id: string;
    placementId?: string;
    kind: string;
    name?: string;
  }[],
  visit?: {
    instanceId: string;
    deckId: string;
    ship?: PrefabShipBinding;
  },
): { storage: boolean; containerId?: string; name?: string } {
  if (!selectedId) return { storage: false };
  const direct = containers.find(
    (c) => c.kind === "grid" && c.placementId === selectedId,
  );
  if (direct)
    return { storage: true, containerId: direct.id, name: direct.name };
  if (LAB_STORAGE_FIXTURES.some((f) => f.placementId === selectedId))
    return { storage: true };
  if (!selectedId.startsWith(PREFAB_OBJECT_PREFIX) || !visit?.ship)
    return { storage: false };
  const socketKey = prefabStorageSocketKey(selectedId, visit.ship);
  if (!socketKey) return { storage: false };
  const placementId = `${visit.instanceId}:${visit.deckId}:${socketKey}`;
  const bound = containers.find(
    (c) => c.kind === "grid" && c.placementId === placementId,
  );
  return { storage: true, containerId: bound?.id, name: bound?.name };
}

/** Picking names geometry; cargo roots name authoritative placements. Resolve only against
 * the current admitted document and containers already disclosed by server-filtered views. */
export function containerSelection(
  selectedId: string | undefined,
  containers: readonly {
    id: string;
    placementId?: string;
    kind: string;
    name?: string;
  }[],
  visit?: {
    instanceId: string;
    deckId: string;
    documentJson: string;
    furnishingsJson?: string;
  },
): { storage: boolean; containerId?: string; name?: string } {
  return containerSelectionForShip(
    selectedId,
    containers,
    visit
      ? {
          instanceId: visit.instanceId,
          deckId: visit.deckId,
          ship: selectedId?.startsWith(PREFAB_OBJECT_PREFIX)
            ? prefabShipOf(visit.documentJson, visit.furnishingsJson)
            : undefined,
        }
      : undefined,
  );
}
