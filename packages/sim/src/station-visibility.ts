/**
 * Which rooms a person on a station can see: the ship rule for visitors
 * (`interior-visibility`), plus what shows through a hole in the floor. The
 * server uses it to decide what to send and the client what to draw, so both
 * must call it with the same open doors.
 */
import {
  computeInteriorVisibility,
  type DeckVisibilityGraph,
  type VisibilityPortalKind,
} from "./interior-visibility";
import {
  stationOpeningAlwaysOpen,
  stationToWing,
  wingToStation,
  type CompiledStation,
  type CompiledStationDeck,
} from "./station-structure";

const graphs = new WeakMap<CompiledStationDeck, DeckVisibilityGraph>();
const answers = new WeakMap<
  CompiledStation,
  Map<string, ReadonlySet<string>>
>();
const ANSWERS_KEPT = 4096;

export function stationVisibilityGraph(
  deck: CompiledStationDeck,
): DeckVisibilityGraph {
  let graph = graphs.get(deck);
  if (graph) return graph;
  graph = {
    deckId: String(deck.deck),
    rooms: deck.rooms.map((room) => {
      const xs = room.polygon.map((p) => p[0]),
        ys = room.polygon.map((p) => p[1]);
      return {
        roomId: room.id,
        polygons: room.floors.length ? room.floors : [room.polygon],
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minY: Math.min(...ys),
        maxY: Math.max(...ys),
      };
    }),
    solidWalls: deck.walls
      .filter(({ kind }) => kind === "wall" || kind === "hull")
      .map(({ id, a, b }) => ({ id, a, b })),
    portals: [
      ...deck.openings
        .filter(({ kind }) => kind !== "berth")
        .map(({ id, kind, a, b, rooms }) => {
          const portal: VisibilityPortalKind = stationOpeningAlwaysOpen(kind)
            ? "open_passage"
            : kind === "window" || kind === "glass"
              ? "glazed"
              : "door";
          return {
            id,
            kind: portal,
            a,
            b,
            opaqueWhenClosed: portal === "door",
            roomIds: rooms,
          };
        }),
      ...deck.walls
        .filter(({ kind, rooms }) => kind === "rail" && rooms[0] && rooms[1])
        .map(({ id, a, b, rooms }) => ({
          id,
          kind: "open_passage" as const,
          a,
          b,
          opaqueWhenClosed: false,
          roomIds: rooms as [string, string],
        })),
    ],
  };
  graphs.set(deck, graph);
  return graph;
}

/** Ids of every room in view from a point, on this deck and through voids on
 * the deck below. Answers are kept per 1 m cell, so a step rarely computes. */
export function visibleStationRooms(
  station: CompiledStation,
  deckNumber: number,
  x: number,
  y: number,
  /** Doors open far enough to see through. */
  openDoors: ReadonlySet<string>,
): ReadonlySet<string> {
  const deck = station.decks.get(deckNumber),
    room = station.roomAt(deckNumber, x, y);
  if (!deck || !room) return new Set();
  // Everyone in one cell sees the same: ask from its middle, which is never
  // inside a wall. A joint piece has no cells.
  let from: [number, number] = [x, y];
  const joint = room.id.startsWith("joint:");
  if (!joint) {
    const wing = station.plan.wings.find(({ id }) => id === room.wing)!,
      local = stationToWing(wing, from);
    from = wingToStation(wing, [
      Math.floor(local[0]) + 0.5,
      Math.floor(local[1]) + 0.5,
    ]);
  }
  const open = deck.openings.filter(({ id }) => openDoors.has(id));
  const key = `${deckNumber}:${from[0].toFixed(2)},${from[1].toFixed(2)}:${open.map(({ id }) => id).join()}`;
  let kept = answers.get(station);
  if (!kept) answers.set(station, (kept = new Map()));
  const known = joint ? undefined : kept.get(key);
  if (known) return known;
  const { visibleRoomIds } = computeInteriorVisibility(
    stationVisibilityGraph(deck),
    {
      observerX: from[0],
      observerY: from[1],
      openDoorIds: openDoors,
      mode: "visitor_scoped",
    },
  );
  const seen = new Set(visibleRoomIds);
  for (const id of visibleRoomIds)
    for (const under of station.rooms.get(id)?.below ?? []) seen.add(under);
  if (!joint) {
    if (kept.size >= ANSWERS_KEPT) kept.clear();
    kept.set(key, seen);
  }
  return seen;
}
