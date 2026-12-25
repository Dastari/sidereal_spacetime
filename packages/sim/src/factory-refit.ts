/** Whether a production line can stay where it stands while the ship around it is
 * changed (#1486): its room has to be as it was. */
import type {
  PrefabComponentCatalog,
  ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { canOccupyDeck } from "./construction-collision";
import { buildRooms, inBox, type BuildRoom } from "./factory-build";
import { prefabWalkFrame } from "./prefab-construction";

type Design = {
  doc: ShipPrefabDocumentV1;
  catalog: PrefabComponentCatalog;
};
/** How finely the floor is looked at, with a small foot. */
const STEP_M = 0.25;
const FOOT_M = 0.1;

const round = (n: number) => Math.round(n * 1000) + 0;
/** Where one can stand in a room, and its doors, measured from its corner. */
function looks({ doc, catalog }: Design, room: BuildRoom) {
  const frame = prefabWalkFrame(doc, catalog);
  const { shipId, deckId } = frame;
  let floor = "";
  for (let x = room.x0 + STEP_M / 2; x < room.x1; x += STEP_M)
    for (let y = room.y0 + STEP_M / 2; y < room.y1; y += STEP_M)
      floor += canOccupyDeck(
        frame,
        { shipId, deckId, position: [x, y] },
        FOOT_M,
      )
        ? "."
        : "#";
  const doors = room.doors
    .map(({ x0, y0, x1, y1 }) =>
      [x0 - room.x0, y0 - room.y0, x1 - room.x0, y1 - room.y0].map(round),
    )
    .sort();
  return JSON.stringify([floor, doors]);
}

/**
 * The rooms of lines in the changed ship. `shift` is how far a line moves in metres
 * of the ship, whose middle can be elsewhere afterwards. `changed` names a room that
 * would not be as it was, or is empty when the line stands in no room at all.
 */
export function linesAfter<T extends { x: number; y: number }>(
  before: Design,
  after: Design,
  /** With the middle of each. */
  lines: readonly T[],
):
  | { changed: string }
  | { kept: { line: T; shift: readonly [number, number] }[] } {
  const rooms = buildRooms(before.doc, before.catalog),
    next = buildRooms(after.doc, after.catalog);
  const rectOf = (doc: ShipPrefabDocumentV1, id: string) =>
    doc.rooms.find((room) => room.id === id)?.rect.join();
  const known = new Map<BuildRoom, readonly [number, number] | undefined>();
  const kept = [];
  for (const line of lines) {
    const room = rooms.find((r) => inBox(r, line.x, line.y));
    if (!room) return { changed: "" };
    if (!known.has(room)) {
      const same = next.find(({ id }) => id === room.id);
      known.set(
        room,
        same &&
          rectOf(before.doc, room.id) === rectOf(after.doc, room.id) &&
          looks(before, room) === looks(after, same)
          ? [same.x0 - room.x0, same.y0 - room.y0]
          : undefined,
      );
    }
    const shift = known.get(room);
    if (!shift) return { changed: room.name };
    kept.push({ line, shift });
  }
  return { kept };
}
