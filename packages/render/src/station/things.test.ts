import { describe, expect, it } from "vitest";
import { stationFurnishWalls } from "@sidereal/content/station-furnish";
import {
  stationPieceRows,
  stationThingId,
} from "@sidereal/content/station-things";
import {
  hostedStation,
  stationFixtureSize,
  wingToStation,
} from "@sidereal/sim/station-structure";
import {
  stationFurnishDress,
  stationFurnishFixtures,
} from "../station-furnish/furnish";
import { stationFurnishTestKit } from "../station-furnish/furnish-test-kit";
import { castStationCursor, stationCursorBodies } from "./cursor";
import { createStationGeometry } from "./geometry";
import { stationRoomLayout } from "./layout";
import { createStationPieces } from "./pieces";
import {
  createStationThings,
  outlinedIndices,
  type StationThingLook,
} from "./things";

const kit = stationFurnishTestKit();
const pieces = createStationPieces({
  dress: stationFurnishDress(kit),
  fixture: stationFurnishFixtures(kit),
});
const station = hostedStation({
  stationId: "k",
  planId: "keystone",
  planRevision: 1,
})!;
const things = createStationThings(station, pieces);
const look = (
  room: string,
  more: Partial<StationThingLook> = {},
): StationThingLook => ({
  rooms: new Set([room]),
  player: [0, 0],
  toCamera: [0, -1],
  open: new Set(),
  floorM: station.decks.get(station.rooms.get(room)!.deck)!.elevationM,
  ...more,
});
const allIn = (room: string) => stationPieceRows(station.furnish, room);
/** The middle of a thing in the station frame. */
function middle(id: string) {
  const thing = things.find(id)!,
    { min, max } = thing.shape(false),
    [x, up, back] = min.map((v, k) => (v + max[k]!) / 2) as [
      number,
      number,
      number,
    ],
    c = Math.cos(thing.turn),
    s = Math.sin(thing.turn);
  return [
    thing.at[0] + x * c + back * s,
    thing.at[1] + x * s - back * c,
    thing.at[2] + up,
  ] as const;
}
/** Straight down on a point: what the camera would see of it from above. */
const above = (at: readonly number[], how: StationThingLook) =>
  things.pick([at[0]!, at[1]!, 6], [0, 0, -1], how)?.thing.id;

describe("things on a station under the cursor", () => {
  it("draws a thing alone where the room draws it", () => {
    for (const room of ["security", "refinery", "paint"]) {
      const wing = station.plan.wings.find(
        (w) => w.id === station.rooms.get(room)!.wing,
      )!;
      const turn = (wing.angleDeg * Math.PI) / 180,
        [ox, oy] = wingToStation(wing, [0, 0]);
      for (const { id, row } of allIn(room)) {
        if (row[0].startsWith("fill.")) continue;
        const whole = createStationGeometry(0),
          sink = whole.at(ox, oy, 0, turn);
        pieces.dress!(sink, sink, { row });
        const { positions } = whole.raw(),
          thing = things.find(stationThingId("piece", id))!,
          alone = thing.shape(false).positions,
          c = Math.cos(thing.turn),
          s = Math.sin(thing.turn);
        expect(alone.length, id).toBe(positions.length);
        for (let i = 0; i < alone.length; i += 3 * 37) {
          const [x, up, back] = [alone[i]!, alone[i + 1]!, alone[i + 2]!];
          expect(thing.at[0] + x * c + back * s).toBeCloseTo(positions[i]!, 3);
          expect(thing.at[2] + up).toBeCloseTo(positions[i + 1]!, 3);
          expect(thing.at[1] + x * s - back * c).toBeCloseTo(
            -positions[i + 2]!,
            3,
          );
        }
      }
    }
  });
  it("tells the pieces of one merged room mesh apart", () => {
    const lockers = allIn("arrivals")
      .filter(({ row }) => row[0] === "locker.row.2")
      .map(({ id }) => stationThingId("piece", id));
    expect(lockers).toHaveLength(6);
    for (const id of lockers)
      expect(above(middle(id), look("arrivals"))).toBe(id);
  });
  it("selects the shelf, not what fills it", () => {
    const fills = allIn("general").filter(({ row }) =>
      row[0].startsWith("fill."),
    );
    expect(fills.length).toBeGreaterThan(5);
    for (const { id } of fills)
      expect(things.find(stationThingId("piece", id))).toBeUndefined();
  });
  it("finds nothing in a room nobody sees", () => {
    const locker = stationThingId("piece", "security/locker.row.2-1"),
      at = middle(locker);
    expect(above(at, look("security"))).toBeDefined();
    expect(above(at, look("range"))).toBeUndefined();
  });
  it("lets no wall be looked through", () => {
    const locker = stationThingId("piece", "security/locker.row.2-1"),
      at = middle(locker),
      room = station.rooms.get("security")!,
      layout = stationRoomLayout(station, "security")!;
    // From outside the room, level, through one of its walls.
    const side = layout.sides.find(({ walls }) =>
      walls.some(({ wall }) => wall.kind === "wall" || wall.kind === "hull"),
    )!;
    const off =
        (at[0] - side.at[0]) * side.normal[0] +
        (at[1] - side.at[1]) * side.normal[1],
      from = [
        at[0] - side.normal[0] * (off + 2),
        at[1] - side.normal[1] * (off + 2),
        at[2],
      ] as const,
      along = [side.normal[0], side.normal[1], 0] as const;
    const how = look("security", { player: [at[0], at[1]] }),
      bodies = stationCursorBodies(
        station,
        room.deck,
        { doors: new Set() },
        how.rooms,
      ).filter(({ wall }) => wall),
      // The camera on the other side: this wall stands at its full height.
      limit = castStationCursor(bodies, from, along, how.player, [
        side.normal[0],
        side.normal[1],
      ]);
    expect(limit).toBeGreaterThan(1.5);
    expect(limit).toBeLessThan(2.5);
    const hit = things.pick(from, along, how, limit);
    expect(hit?.thing.door ?? hit).toBe(hit?.thing.door);
  });
  it("drops what hangs on a wall that is cut for the camera", () => {
    const [room, index] = Object.keys(station.furnish!.rooms).flatMap((id) => {
      const [first] = stationFurnishWalls(station.furnish, id).keys();
      return first === undefined ? [] : [[id, first] as const];
    })[0]!;
    const id = stationThingId("piece", allIn(room)[index]!.id),
      thing = things.find(id)!;
    expect(thing.hung).toBe(true);
    const { normal, at } = thing.wall!,
      player: [number, number] = [at[0] + normal[0] * 2, at[1] + normal[1] * 2];
    const seen = (toCamera: [number, number]) =>
      things.shown(thing, look(room, { player, toCamera }));
    expect(seen([normal[0], normal[1]])).toBeDefined();
    expect(seen([-normal[0], -normal[1]])).toBeUndefined();
  });
  it("cuts a door with its wall and still finds it while it is open", () => {
    const room = station.rooms.get("security")!,
      door = station.decks
        .get(room.deck)!
        .openings.find(
          (o) =>
            o.rooms.includes("security") &&
            o.kind !== "arch" &&
            o.kind !== "joint",
        )!,
      id = stationThingId("door", door.id),
      thing = things.find(id)!,
      at = middle(id);
    expect(thing.shape(true).max[1]).toBeLessThan(thing.shape(false).max[1]);
    const how = look("security", { player: [at[0], at[1]] });
    const from = [at[0], at[1], 6] as const;
    expect(things.pick(from, [0, 0, -1], how)?.thing.id).toBe(id);
    expect(
      things.pick(from, [0, 0, -1], { ...how, open: new Set([door.id]) })?.thing
        .id,
    ).toBe(id);
  });
  it("outlines the seats of a planter, not the soil with its leaves", () => {
    const round = allIn("atrium").find(
        ({ row }) => row[0] === "planter.round",
      )!,
      tree = station.plan.fixtures.find(
        ({ kind, room }) => kind === "tree" && room === "atrium",
      )!;
    for (const [id, wide] of [
      [stationThingId("piece", round.id), 3],
      [stationThingId("fixture", tree.id), stationFixtureSize(tree)![0]],
    ] as const) {
      const thing = things.find(id)!,
        shape = thing.shape(false),
        ring = outlinedIndices(thing, shape),
        far = [...ring].map((corner) =>
          Math.hypot(
            shape.positions[corner * 3]!,
            shape.positions[corner * 3 + 2]!,
          ),
        );
      expect(ring.length % 3).toBe(0);
      expect(ring.length).toBeLessThan(shape.indices.length);
      expect(Math.min(...far), id).toBeGreaterThan(wide * 0.28);
      expect(Math.max(...far), id).toBeGreaterThan(wide * 0.45);
    }
    const other = things.find(
      stationThingId("piece", allIn("security")[0]!.id),
    )!;
    expect(outlinedIndices(other, other.shape(false))).toBe(
      other.shape(false).indices,
    );
  });
});
