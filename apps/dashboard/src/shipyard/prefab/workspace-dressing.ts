import type { ShipDraftExtensions } from "@sidereal/sim/ship-draft-ops";
import { canonicalShipPrefabJson } from "@sidereal/content/ship-prefab";
import { isPrefabConstruction } from "@sidereal/sim/prefab-construction";
import type { SetRoomDressingOperation } from "@sidereal/sim/ship-draft-ops";
import { setRoomDressing } from "./room-dressing";

/** The grammar editor owns the prefab. A cosmetic change must not discard an
 * existing workspace's separately installed furnishings or utility routes. */
export function workspaceDraft(
  localJson: string,
  remoteJson?: string,
  edited?: ShipDraftExtensions,
): {
  documentJson: string;
  operation?: SetRoomDressingOperation;
  replacing?: string[];
  retained?: { furnishings: number; routes: number };
} {
  if (!remoteJson) return { documentJson: localJson };
  const target: unknown = JSON.parse(localJson),
    source: unknown = JSON.parse(remoteJson);
  if (!isPrefabConstruction(target) || !isPrefabConstruction(source))
    return { documentJson: localJson };
  const before = source.prefab.document,
    after = target.prefab.document;
  if (before.id !== after.id) return { documentJson: localJson };
  const replacing: string[] = [];
  const keepProps = !target.prefab.furnishings && !edited?.furnishings;
  const keepRoutes = !target.prefab.servicePipes && !edited?.servicePipes;
  const furnishings = keepProps ? source.prefab.furnishings : undefined;
  const servicePipes = keepRoutes ? source.prefab.servicePipes : undefined;
  if (furnishings) target.prefab.furnishings = furnishings;
  if (servicePipes) target.prefab.servicePipes = servicePipes;
  for (const key of ["furnishings", "servicePipes"] as const) {
    const prior = source.prefab[key] ?? [],
      next = target.prefab[key] ?? [];
    if (prior.length && JSON.stringify(prior) !== JSON.stringify(next))
      replacing.push(
        `${key === "furnishings" ? "Furniture" : "Pipes"} · ${prior.length} → ${next.length}`,
      );
  }
  const retained =
    furnishings?.length || servicePipes?.length
      ? {
          furnishings: furnishings?.length ?? 0,
          routes: servicePipes?.length ?? 0,
        }
      : undefined;
  const documentJson = retained ? JSON.stringify(target) : localJson;
  if (replacing.length) return { documentJson, retained, replacing };
  if (!keepProps || !keepRoutes) return { documentJson, retained };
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
  const changedRoom = setRoomDressing(before, roomId, seed);
  if (canonicalShipPrefabJson(changedRoom) !== canonicalShipPrefabJson(after))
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
