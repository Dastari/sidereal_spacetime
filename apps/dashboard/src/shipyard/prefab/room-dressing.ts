import {
  ROOM_DRESSING_SEED_MAX,
  type PrefabRoomDressingChoice,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";

/** Draft edits can temporarily precede valid hull geometry. Keep this independent of compilation. */
export function setRoomDressing(
  doc: ShipPrefabDocumentV1,
  roomId: string,
  choice: PrefabRoomDressingChoice,
): ShipPrefabDocumentV1 {
  const room = doc.rooms.find((r) => r.id === roomId);
  if (doc.authoredGameplay || !room || room.dressingSeed === choice) return doc;
  if (
    choice != null &&
    (!Number.isSafeInteger(choice) ||
      choice < 0 ||
      choice > ROOM_DRESSING_SEED_MAX)
  )
    throw Error("Invalid room décor seed");
  const updated = { ...room };
  if (choice === undefined) delete updated.dressingSeed;
  else updated.dressingSeed = choice;
  return { ...doc, rooms: doc.rooms.map((r) => (r === room ? updated : r)) };
}

export function nextVariation(seed: number) {
  return seed === ROOM_DRESSING_SEED_MAX ? 0 : seed + 1;
}
