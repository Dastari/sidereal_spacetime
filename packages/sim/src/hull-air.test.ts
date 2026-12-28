import { expect, test } from "vitest";
import { roomsAtHole, roomsOpenToSpace, type AirRoom } from "./hull-air";

const rooms: AirRoom[] = [
  { id: "bridge", bounds: [-2, 0, 2, 4] },
  { id: "hold", bounds: [-2, -6, 2, 0] },
];

test("a hole in the outer hull opens the room beside it, one between two rooms does not", () => {
  expect(roomsAtHole(rooms, 2.3, 2)).toEqual({
    rooms: [rooms[0]],
    toSpace: true,
  });
  expect(roomsAtHole(rooms, 0, 0).toSpace).toBe(false);
  expect(roomsAtHole(rooms, 0, 0).rooms).toHaveLength(2);
  // The same place in the roof.
  expect(roomsAtHole(rooms, 0, 0, 2.4).toSpace).toBe(true);
  expect(roomsAtHole(rooms, 4, 2).rooms).toEqual([]);
});

test("a room stands open to space from as many holes on as empty it like a hatch", () => {
  const holes = [1, 1.25, 1.5, 1.75].map((y) => [2.3, y] as const);
  expect(roomsOpenToSpace(rooms, holes.slice(1))).toEqual([]);
  expect(roomsOpenToSpace(rooms, holes)).toEqual([{ room: rooms[0], holes }]);
  // Holes in the wall between two rooms never count.
  const inner = [-1, -0.5, 0, 0.5].map((x) => [x, 0] as const);
  expect(roomsOpenToSpace(rooms, [...holes.slice(1), ...inner])).toEqual([]);
  // At the wall between two open rooms each hole shows the nearer one.
  const corner = [-0.45, -0.2, 0.2, 0.45].map((y) => [2.3, y] as const);
  expect(roomsOpenToSpace(rooms, corner)).toEqual([
    { room: rooms[1], holes: corner.slice(0, 2) },
    { room: rooms[0], holes: corner.slice(2) },
  ]);
});
