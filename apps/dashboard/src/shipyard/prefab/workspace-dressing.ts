import { canonicalShipPrefabJson } from "@sidereal/content/ship-prefab";
import { isPrefabConstruction } from "@sidereal/sim/prefab-construction";
import type { SetRoomDressingOperation } from "@sidereal/sim/ship-draft-ops";
import { setRoomDressing } from "./room-dressing";

/** The grammar editor owns the prefab. A cosmetic change must not discard an
 * existing workspace's separately installed furnishings or utility routes. */
export function workspaceDraft(
  localJson: string,
  remoteJson?: string,
): {
  documentJson: string;
  operation?: SetRoomDressingOperation;
  retained?: { furnishings: number; routes: number };
} {
  if (!remoteJson) return { documentJson: localJson };
  const target: unknown = JSON.parse(localJson),
    source: unknown = JSON.parse(remoteJson);
  if (!isPrefabConstruction(target) || !isPrefabConstruction(source))
    return { documentJson: localJson };
  const before = source.prefab.document,
    after = target.prefab.document;
  const keep =
    before.id === after.id &&
    !target.prefab.servicePipes &&
    !target.prefab.furnishings;
  if (!keep) return { documentJson: localJson };
  const { furnishings, servicePipes } = source.prefab;
  const retained =
    furnishings?.length || servicePipes?.length
      ? {
          furnishings: furnishings?.length ?? 0,
          routes: servicePipes?.length ?? 0,
        }
      : undefined;
  if (retained) {
    target.prefab.furnishings = furnishings;
    target.prefab.servicePipes = servicePipes;
  }
  const documentJson = retained ? JSON.stringify(target) : localJson;
  if (
    source.prefab.catalog !== target.prefab.catalog ||
    before.authoredGameplay ||
    before.rooms.length !== after.rooms.length
  )
    return { documentJson, retained };
  // Use the smaller revision-checked operation only when it exactly reproduces
  // the requested prefab. Multiple edits stay one atomic document save.
  const changed = after.rooms.filter(
    (room, i) => room.dressingSeed !== before.rooms[i].dressingSeed,
  );
  if (changed.length !== 1) return { documentJson, retained };
  const { id: roomId, dressingSeed: seed } = changed[0];
  const edited = setRoomDressing(before, roomId, seed);
  if (canonicalShipPrefabJson(edited) !== canonicalShipPrefabJson(after))
    return { documentJson, retained };
  const operation: SetRoomDressingOperation = {
    kind: "set_room_dressing",
    roomId,
    ...(seed === undefined
      ? { mode: "default" }
      : seed === null
        ? { mode: "disabled" }
        : { mode: "seed", seed }),
  };
  return { documentJson, operation, retained };
}
