/**
 * Walking through a design that nobody has built yet (#876): one body, the walls, doors, stairs and
 * lifts of the draft, and the walking step of the server. All of it stays in memory; nothing here
 * knows of a character, a table or a connection.
 */
import {
  prefabWakePoint,
  type PrefabComponentCatalog,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { canOccupyDeck, walkDeckCircle } from "./construction-collision";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "./index";
import { prefabToShipMetres, prefabWalkFrame } from "./prefab-construction";
import {
  STATION_BODY_RADIUS_M,
  stationDockDeck,
  type CompiledStation,
} from "./station-structure";
import { freeStationSpot, stationDeckFrame } from "./station-walk";
import { StationWaysAlone } from "./station-ways-alone";
import {
  settleStationWalk,
  stationWaysPassages,
  wingPlace,
} from "./station-ways-passages";

/** The step of the server, seconds. */
export const DRAFT_WALK_STEP_S = 0.05;
const STEP_MICROS = 50_000n;

export interface DraftWalkSpot {
  readonly deck: number;
  /** Metres on the vessel, and the height of the floor under the feet. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
}
export interface DraftWalk {
  readonly at: DraftWalkSpot;
  /** The name of the room under the feet. */
  readonly room: string;
  /** One step of `DRAFT_WALK_STEP_S`. The way is a direction of length 0 to 1. */
  step(way: readonly [number, number], sprint?: boolean): void;
  /** Doors, lifts and gates that are not at rest. Only stations have them. */
  readonly ways?: StationWaysAlone;
}
const metres = (
  [x, y]: readonly [number, number],
  sprint: boolean,
): [number, number] => {
  const speed =
    ((sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS) * DRAFT_WALK_STEP_S) /
    Math.max(1, Math.hypot(x, y));
  return [x * speed, y * speed];
};

/** Undefined when there is nowhere to stand: nobody can walk through that. */
export function walkShipDraft(
  ship: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
): DraftWalk | undefined {
  const frame = prefabWalkFrame(ship, catalog),
    { shipId, deckId } = frame,
    stands = ([x, y]: readonly [number, number]) =>
      canOccupyDeck(
        frame,
        { shipId, deckId, position: [x, y] },
        STATION_BODY_RADIUS_M,
      ),
    toShip = prefabToShipMetres(ship),
    bed = prefabWakePoint(ship, catalog);
  let spot = bed && toShip([bed[0], bed[1]]);
  if (!spot || !stands(spot)) {
    // No bed yet: the free place that is nearest to the middle of the floor.
    const all = frame.floors.flat(),
      xs = all.map((p) => p[0]),
      ys = all.map((p) => p[1]),
      low = [Math.min(...xs), Math.min(...ys)] as const,
      high = [Math.max(...xs), Math.max(...ys)] as const;
    let best = Infinity;
    spot = null;
    for (let x = low[0]; x <= high[0]; x += 0.5)
      for (let y = low[1]; y <= high[1]; y += 0.5) {
        const far = Math.hypot(
          x - (low[0] + high[0]) / 2,
          y - (low[1] + high[1]) / 2,
        );
        if (far < best && stands([x, y])) {
          best = far;
          spot = [x, y];
        }
      }
  }
  if (!spot) return undefined;
  let position: [number, number] = [spot[0], spot[1]];
  return {
    get at() {
      return { deck: 0, x: position[0], y: position[1], z: frame.elevationM };
    },
    room: "",
    step(way, sprint = false) {
      if (!way[0] && !way[1]) return;
      const next = walkDeckCircle(
        frame,
        { shipId, deckId, position },
        metres(way, sprint),
        STATION_BODY_RADIUS_M,
      );
      position = [next.position[0], next.position[1]];
    },
  };
}

/** `from`: the room to begin in. Without it, or when it is full, a room at the docks. */
export function walkStationDraft(
  station: CompiledStation,
  from?: string,
): DraftWalk | undefined {
  const ways = new StationWaysAlone(station),
    { live } = ways,
    dock = stationDockDeck(station.plan),
    passages = () =>
      stationWaysPassages(station, live, ways.doors.keys(), ways.now);
  const inRooms = [...station.rooms.values()].filter(
    ({ polygon }) => polygon.length > 2,
  );
  const rank = (r: (typeof inRooms)[number]) =>
    (r.id === from ? 0 : 4) +
    (r.deck === dock ? 0 : 2) +
    (r.access === "public" ? 0 : 1);
  let at: DraftWalkSpot | undefined;
  for (const room of inRooms.sort((a, b) => rank(a) - rank(b))) {
    const middle = [0, 1].map(
      (axis) =>
        (Math.min(...room.polygon.map((p) => p[axis]!)) +
          Math.max(...room.polygon.map((p) => p[axis]!))) /
        2,
    ) as [number, number];
    const free = freeStationSpot(station, "draft", room.deck, passages(), {
      x: middle[0],
      y: middle[1],
    });
    if (!free || station.roomAt(room.deck, free.x, free.y)?.id !== room.id)
      continue;
    const settled = settleStationWalk(
      station,
      live,
      { deck: room.deck, ...free },
      ways.now,
    );
    at = { deck: settled.deck, z: settled.z, ...free };
    break;
  }
  if (!at) return undefined;
  let spot = at,
    link = "";
  return {
    get at() {
      return spot;
    },
    get room() {
      return station.roomAt(spot.deck, spot.x, spot.y)?.name ?? "";
    },
    ways,
    step(way, sprint = false) {
      const place = wingPlace(station, spot, link),
        // Whoever draws a station may open every door of it.
        changes = ways.stepWays(
          place ? [{ ...place, id: "walker", staff: true }] : [],
          STEP_MICROS,
        );
      for (const { lift, deck } of changes.arrivals)
        if (lift === link) spot = { ...spot, deck };
      if (way[0] || way[1]) {
        const frame = stationDeckFrame(
          station,
          "draft",
          spot.deck,
          passages(),
          spot,
          link,
        );
        if (frame) {
          const next = walkDeckCircle(
            frame,
            {
              ...{ shipId: "draft", deckId: frame.deckId },
              position: [spot.x, spot.y],
            },
            metres(way, sprint),
            STATION_BODY_RADIUS_M,
          );
          spot = { ...spot, x: next.position[0], y: next.position[1] };
        }
      }
      // Also without a step: a lift moves whoever stands in it.
      const settled = settleStationWalk(station, live, spot, ways.now, link);
      link = settled.linkId;
      spot = { ...spot, deck: settled.deck, z: settled.z };
    },
  };
}
