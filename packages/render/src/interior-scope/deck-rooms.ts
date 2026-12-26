import type { LayoutDocument } from "@sidereal/content/ship-layout";
import { compileDeckVisibilityGraph } from "@sidereal/sim/interior-visibility";
export { createRoomMap, type RoomMap } from "./room-map";

function read(documentJson: string, deckId: string) {
  try {
    const { layout } = JSON.parse(documentJson) as { layout?: LayoutDocument };
    if (!layout) return;
    // Every opening of a ship is a doorway. A live ship has new ids, so the ids cannot tell.
    const doorIdMap = Object.fromEntries(
      (layout.openings ?? []).map(({ id }) => [id, id]),
    );
    const graph = compileDeckVisibilityGraph(layout, deckId, { doorIdMap });
    if (!graph.rooms.length) return;
    const deck = layout.decks?.find((d) => d.id === deckId);
    return {
      ...graph,
      height: (deck?.ceiling || 96) / 32,
      order: deck?.order ?? 0,
    };
  } catch {
    // A deck without readable rooms has nothing to hide by; the server sends no list for it either.
    return;
  }
}
let last:
  | { documentJson: string; deckId: string; rooms: ReturnType<typeof read> }
  | undefined;
/** Rooms and doorways of one deck of a ship, for what is drawn and what is
 * heard there. The last answer is kept: both ask for the same deck. */
export function deckRooms(documentJson: string, deckId: string) {
  if (last?.documentJson !== documentJson || last.deckId !== deckId)
    last = { documentJson, deckId, rooms: read(documentJson, deckId) };
  return last.rooms;
}
