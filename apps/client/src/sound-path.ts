/** Which way a sound comes to the player (#494): through open doors, or dull
 * through shut ones and walls. Rooms and doorways form a small net. It is worked
 * out from the player's own place, once after a step or a door that moves, and
 * only when something can be heard from another room. A sound then looks at the
 * doorways of its own room. No rays, and nothing the client was not sent. */
import type { PrefabComponentCatalog } from "@sidereal/content/ship-prefab";
import {
  deriveInterior,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { createRoomMap, deckRooms } from "@sidereal/render/deck-rooms";
import { AUTO_DOOR_APPROACH_M } from "@sidereal/sim/interior-visibility";
import { prefabToShipMetres } from "@sidereal/sim/prefab-construction";
import {
  stationOpeningAlwaysOpen,
  type CompiledStation,
} from "@sidereal/sim/station-structure";

type Point = readonly [number, number];
/** Where sound gets from one room into another. */
export interface SoundGap {
  id: string;
  rooms: readonly [string, string];
  /** Its box on the floor. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** It has leaves. Everything else is always open. */
  door: boolean;
  /** Metres of height between its two rooms. */
  climb?: number;
}
export interface SoundPlan {
  gaps: readonly SoundGap[];
  roomAt(deck: number, x: number, y: number): string | undefined;
}
/** How a sound arrives. */
export interface SoundWay {
  /** Along the way it takes. */
  metres: number;
  /** Shut doors and walls on that way, see `muffled` in the renderer. */
  shut: number;
  /** Where it seems to come from: its own place, or the nearest doorway. */
  x: number;
  y: number;
}

/** Through a wall or the floor. */
const WALL = 1.6;
/** Loudness decides between two ways: a shut door is worth this many metres. */
const SHUT_M = 16;
/** Longer ways are not followed. */
const FAR_M = 90;
const STEP_M = 0.25;

const clamp = (v: number, low: number, high: number) =>
  Math.max(low, Math.min(high, v));
const boxOf = (a: Point, b: Point) => ({
  x0: Math.min(a[0], b[0]),
  y0: Math.min(a[1], b[1]),
  x1: Math.max(a[0], b[0]),
  y1: Math.max(a[1], b[1]),
});

export function createSoundPaths({ gaps, roomAt }: SoundPlan) {
  const byRoom = new Map<string, number[]>();
  const index = new Map(gaps.map(({ id }, i) => [id, i]));
  for (const [i, { rooms }] of gaps.entries())
    for (const room of rooms)
      byRoom.set(room, [...(byRoom.get(room) ?? []), i]);
  /** The best way to each gap, up to its near side. */
  const ways: (SoundWay & { cost: number; atX: number; atY: number })[] = [];
  const shut = new Float32Array(gaps.length);
  let me = { deck: 0, x: NaN, y: NaN },
    room: string | undefined,
    shutOf: (gap: SoundGap) => number = () => 1,
    asked = false,
    solved = { deck: NaN, x: NaN, y: NaN, room: "" as string | undefined },
    solves = 0;

  /** From a point on the way into every gap of a room. */
  function enter(
    into: string,
    from: { x: number; y: number; metres: number; shut: number; first?: Point },
    climb = 0,
  ) {
    for (const i of byRoom.get(into) ?? []) {
      const gap = gaps[i],
        atX = clamp(from.x, gap.x0, gap.x1),
        atY = clamp(from.y, gap.y0, gap.y1),
        metres = from.metres + climb + Math.hypot(atX - from.x, atY - from.y),
        cost = metres + from.shut * SHUT_M;
      if (metres > FAR_M || cost >= (ways[i]?.cost ?? Infinity)) continue;
      const [x, y] = from.first ?? [atX, atY];
      ways[i] = { cost, metres, shut: from.shut, x, y, atX, atY };
    }
  }
  function solve() {
    if (asked) return;
    asked = true;
    let same =
      solved.room === room &&
      solved.deck === me.deck &&
      Math.hypot(solved.x - me.x, solved.y - me.y) < STEP_M;
    for (const [i, gap] of gaps.entries()) {
      const now = gap.door ? Math.round(shutOf(gap) * 8) / 8 : 0;
      if (now !== shut[i]) same = false;
      shut[i] = now;
    }
    if (same) return;
    solves++;
    solved = { ...me, room };
    ways.length = 0;
    if (room === undefined) return;
    enter(room, { ...me, metres: 0, shut: 0 });
    const done = new Set<number>();
    for (;;) {
      let next = -1;
      for (const i of ways.keys())
        if (ways[i] && !done.has(i) && !(ways[i].cost >= ways[next]?.cost))
          next = i;
      if (next < 0) return;
      done.add(next);
      const way = ways[next],
        gap = gaps[next];
      for (const into of gap.rooms)
        enter(
          into,
          {
            x: way.atX,
            y: way.atY,
            metres: way.metres,
            shut: way.shut + shut[next],
            first: [way.x, way.y],
          },
          gap.climb,
        );
    }
  }

  return {
    /** The player's place now, and how shut a door is: 0 open, 1 shut, 2 both
     * doors of an airlock. Costs nothing until something is heard. */
    listen(at: typeof me, doors: (gap: SoundGap) => number) {
      me = { deck: at.deck, x: at.x, y: at.y };
      shutOf = doors;
      room = roomAt(at.deck, at.x, at.y);
      asked = false;
    },
    /** A place inside, or undefined when no room is there. `reach` is for marks
     * on a wall: the side nearer to the player counts. */
    from(
      x: number,
      y: number,
      deck = me.deck,
      { reach = 0, room: named }: { reach?: number; room?: string } = {},
    ): SoundWay | undefined {
      const rooms = new Set<string | undefined>([named ?? roomAt(deck, x, y)]);
      if (reach)
        for (const [dx, dy] of [
          [reach, 0],
          [-reach, 0],
          [0, reach],
          [0, -reach],
        ])
          rooms.add(roomAt(deck, x + dx, y + dy));
      rooms.delete(undefined);
      if (!rooms.size) return undefined;
      const metres = Math.hypot(x - me.x, y - me.y);
      // On a sill or in a shaft: nothing is known to be in the way.
      if (room === undefined || rooms.has(room))
        return { metres, shut: 0, x, y };
      solve();
      const walls = WALL * Math.max(1, Math.abs(deck - me.deck));
      let best: SoundWay = { metres, shut: walls, x, y },
        least = metres + walls * SHUT_M;
      for (const into of rooms)
        for (const i of byRoom.get(into!) ?? []) {
          const way = ways[i];
          if (!way) continue;
          const all =
              way.metres +
              (gaps[i].climb ?? 0) +
              Math.hypot(x - way.atX, y - way.atY),
            closed = way.shut + shut[i],
            cost = all + closed * SHUT_M;
          if (cost >= least) continue;
          least = cost;
          best = { metres: all, shut: closed, x: way.x, y: way.y };
        }
      return best;
    },
    /** A door itself: its leaves are heard on both sides. */
    door(id: string): SoundWay | undefined {
      const i = index.get(id);
      if (i === undefined || room === undefined) return undefined;
      solve();
      return ways[i];
    },
    /** For the test of the cost. */
    solves: () => solves,
  };
}
export type SoundPaths = ReturnType<typeof createSoundPaths>;

/** All decks of a station. Glass is a wall; stairs and holes in the floor are
 * open ways between decks. */
export function stationSoundPlan(station: CompiledStation): SoundPlan {
  const { plan } = station;
  const gaps: SoundGap[] = [];
  for (const deck of station.decks.values()) {
    for (const { id, kind, a, b, rooms } of deck.openings) {
      const open = stationOpeningAlwaysOpen(kind);
      if (kind === "berth" || kind === "window") continue;
      gaps.push({ id, rooms, ...boxOf(a, b), door: !open });
    }
    for (const { id, kind, a, b, rooms } of deck.walls)
      if (kind === "rail" && rooms[0] && rooms[1])
        gaps.push({
          id,
          rooms: rooms as [string, string],
          ...boxOf(a, b),
          door: false,
        });
    for (const room of deck.rooms) {
      const xs = room.polygon.map((p) => p[0]),
        ys = room.polygon.map((p) => p[1]);
      for (const below of room.below)
        gaps.push({
          id: `${room.id}>${below}`,
          rooms: [room.id, below],
          ...{ x0: Math.min(...xs), y0: Math.min(...ys) },
          ...{ x1: Math.max(...xs), y1: Math.max(...ys) },
          door: false,
          climb: plan.deckPitchM,
        });
    }
    for (const { id, kind, deck: number, room, polygon } of deck.links) {
      if (kind !== "stair") continue;
      const over = plan.links
        .find((link) => link.id === id)
        ?.stops.find((stop) => stop.deck === number + 1);
      if (!over) continue;
      const xs = polygon.map((p) => p[0]),
        ys = polygon.map((p) => p[1]);
      gaps.push({
        id: `${id}@${number}`,
        rooms: [room, over.room],
        ...{ x0: Math.min(...xs), y0: Math.min(...ys) },
        ...{ x1: Math.max(...xs), y1: Math.max(...ys) },
        door: false,
        climb: plan.deckPitchM,
      });
    }
  }
  return { gaps, roomAt: (deck, x, y) => station.roomAt(deck, x, y)?.id };
}

/** The deck of a ship as the client was sent it. */
export interface ShipCabin {
  documentJson: string;
  deckId: string;
  prefab?: { doc: ShipPrefabDocumentV1; catalog: PrefabComponentCatalog };
}
/** Live doors of a ship, as they are drawn. */
export interface ShipDoors {
  constructionDoors?: readonly { openingId: string; fraction: number }[];
  logic?: ReadonlyMap<string, boolean>;
  fields?: ReadonlySet<string>;
  /** Everybody the client sees there: automatic doors open for them. */
  bodies: readonly { x: number; y: number }[];
}
/** A muzzle or a wall panel is at most this far outside the floor of its room. */
const SILL_M = 0.5;

export function shipSoundPlan({ documentJson, deckId, prefab }: ShipCabin) {
  const deck = deckRooms(documentJson, deckId);
  if (!deck) return undefined;
  const map = createRoomMap(deck.rooms);
  const gaps: SoundGap[] = deck.portals
    .filter(({ kind, roomIds }) => kind !== "glazed" && roomIds.length > 1)
    .map(({ id, kind, a, b, roomIds }) => ({
      id,
      rooms: [roomIds[0], roomIds[1]],
      ...boxOf(a, b),
      door: kind === "door",
    }));
  /** Doors by the id ship logic uses, and which doorway of the live ship each is. */
  const spots = new Map<string, { x: number; y: number; gap?: string }>();
  const named = new Map<string, { id: string; field: boolean }>();
  if (prefab) {
    const toShip = prefabToShipMetres(prefab.doc);
    for (const door of deriveInterior(prefab.doc, deck.order, prefab.catalog)
      .doors) {
      const [ax, ay] = toShip(door.a),
        [bx, by] = toShip(door.b),
        x = (ax + bx) / 2,
        y = (ay + by) / 2;
      const gap = gaps.find(
        (g) =>
          g.door &&
          Math.hypot((g.x0 + g.x1) / 2 - x, (g.y0 + g.y1) / 2 - y) < 0.3,
      );
      spots.set(door.id, { x, y, gap: gap?.id });
      if (gap)
        named.set(gap.id, {
          id: door.id,
          field: door.type === "door.forcefield",
        });
    }
  }
  for (const g of gaps)
    if (g.door)
      spots.set(g.id, {
        x: (g.x0 + g.x1) / 2,
        y: (g.y0 + g.y1) / 2,
        gap: g.id,
      });
  return {
    gaps,
    roomAt: (_deck: number, x: number, y: number) => map.roomAt(x, y),
    /** Close to a room, or outside the hull. */
    inside: (x: number, y: number) => map.nearest(x, y, SILL_M),
    spots,
    /** How shut a doorway is, by the rules the leaves are drawn with. */
    shut(gap: SoundGap, now: ShipDoors): number {
      const row = now.constructionDoors?.find((d) => d.openingId === gap.id);
      if (row) return 1 - clamp(row.fraction, 0, 1);
      const door = named.get(gap.id);
      if (!door) return 1;
      const open = now.logic?.get(door.id);
      if (open !== undefined) return open && !now.fields?.has(door.id) ? 0 : 1;
      if (door.field) return 0;
      const x = (gap.x0 + gap.x1) / 2,
        y = (gap.y0 + gap.y1) / 2;
      return now.bodies.some(
        (b) => Math.hypot(b.x - x, b.y - y) < AUTO_DOOR_APPROACH_M,
      )
        ? 0
        : 1;
    },
  };
}
