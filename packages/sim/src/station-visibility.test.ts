import { describe, expect, it } from "vitest";
import {
  stationOpeningAlwaysOpen,
  stationStructure,
  type CompiledStationRoom,
} from "./station-structure";
import {
  shownStationRooms,
  STATION_KEEP_SIGHT_M,
  STATION_SEND_SIGHT_M,
  visibleStationRooms,
} from "./station-visibility";

const station = stationStructure("keystone", 1)!,
  NONE: ReadonlySet<string> = new Set();
const seen = (deck: number, x: number, y: number, doors = NONE, steps = 0) =>
  visibleStationRooms(station, deck, x, y, doors, steps);

/** Rooms that have to show everywhere in a room while every door is shut. */
function always(room: CompiledStationRoom) {
  const { walls, openings } = station.decks.get(room.deck)!,
    space = new Set([room.id]);
  for (const id of space)
    for (const { kind, rooms } of walls)
      if (kind === "rail" && rooms.includes(id))
        for (const other of rooms) if (other) space.add(other);
  const all = new Set(space);
  for (const { kind, glazed, rooms } of openings)
    if (stationOpeningAlwaysOpen(kind) || glazed)
      if (rooms.some((id) => space.has(id)))
        for (const id of rooms) if (id) all.add(id);
  for (const id of all)
    for (const { kind, rooms } of walls)
      if (kind === "rail" && rooms.includes(id))
        for (const other of rooms) if (other) all.add(other);
  for (const id of all)
    for (const under of station.rooms.get(id)!.below) all.add(under);
  return all;
}

describe("which rooms of a station show (#771)", () => {
  it("keeps the hall below and every space next door on, in every cell of every public room", () => {
    let cells = 0;
    const off: string[] = [];
    for (const room of station.rooms.values()) {
      if (room.kind === "void" || room.access !== "public") continue;
      const [x0, y0, x1, y1] = room.rect,
        needed = [...always(room)],
        shown = new Map<string, ReadonlySet<string>>();
      for (let x = x0 + 0.5; x < x1; x++)
        for (let y = y0 + 0.5; y < y1; y++) {
          if (station.roomAt(room.deck, x, y)?.id !== room.id) continue;
          const now = seen(room.deck, x, y);
          cells++;
          shown.set(`${x},${y}`, now);
          for (const id of needed)
            if (!now.has(id)) off.push(`${room.id} ${x},${y}: ${id}`);
          // And one step switches nothing off that was in view, far rooms too.
          for (const [bx, by] of [
            [x - 1, y],
            [x, y - 1],
          ] as const) {
            const before = shown.get(`${bx},${by}`);
            if (!before) continue;
            for (const [from, to, at] of [
              [before, now, [x, y]],
              [now, before, [bx, by]],
            ] as const) {
              if ([...from].every((id) => to.has(id))) continue;
              const kept = shownStationRooms(
                station,
                room.deck,
                ...at,
                NONE,
                from,
              );
              for (const id of from)
                if (!kept.has(id)) off.push(`${room.id} to ${at}: ${id}`);
            }
          }
        }
    }
    expect(cells).toBeGreaterThan(30_000);
    expect(off).toEqual([]);
  }, 60_000);

  it("shows the whole Atrium from the gallery beside it, and nothing above the player", () => {
    for (const x of [117, 128, 140, 157])
      expect([...seen(3, x, 50)]).toEqual(
        expect.arrayContaining(["view", "ring", "v-atrium", "atrium"]),
      );
    const below = seen(2, 134, 70);
    expect(below.has("atrium")).toBe(true);
    for (const id of below) expect(station.rooms.get(id)!.deck).toBe(2);
  });

  it("hides what is behind a door from the moment it is shut", () => {
    const door = "atrium--lobby",
      open = seen(2, 134, 62, new Set([door]));
    expect(open.has("lobby")).toBe(true);
    for (const steps of [0, STATION_KEEP_SIGHT_M, STATION_SEND_SIGHT_M])
      expect(seen(2, 134, 62, NONE, steps).has("lobby")).toBe(false);
    expect(
      shownStationRooms(station, 2, 134, 62, NONE, open).has("lobby"),
    ).toBe(false);
  });

  it("lets a far room go a few steps after the line of sight is gone", () => {
    // Along the Atrium, past the line through the arch to the Security gate.
    const at = (x: number) => [2, x, 78] as const;
    let x = 120.5;
    while (!seen(...at(x)).has("arrivals") && x < 150) x++;
    while (seen(...at(x)).has("arrivals")) x++;
    const before = new Set([...seen(...at(x)), "arrivals"]);
    expect(
      shownStationRooms(station, ...at(x), NONE, before).has("arrivals"),
    ).toBe(true);
    expect(
      shownStationRooms(station, ...at(x + 4), NONE, before).has("arrivals"),
    ).toBe(false);
  });

  it("sends at least what is drawn, but never through a wall", () => {
    for (let x = 117.5; x < 152; x += 5)
      for (let y = 61.5; y < 100; y += 5) {
        const near = seen(2, x, y, NONE, STATION_KEEP_SIGHT_M),
          sent = seen(2, x, y, NONE, STATION_SEND_SIGHT_M);
        for (const id of seen(2, x, y)) expect(near.has(id)).toBe(true);
        for (const id of near) expect(sent.has(id)).toBe(true);
      }
    // The Lobby is one metre away, behind a shut door.
    expect([...seen(2, 110.5, 59.5, NONE, 3)]).toEqual(["lobby"]);
  });
});
