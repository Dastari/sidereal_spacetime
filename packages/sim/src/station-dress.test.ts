import { expect, test } from "vitest";
import { every } from "@sidereal/content/test-every";
import facts from "../../../scripts/art_library/station_furnish/pieces.json";
import { STATION_PIECES } from "@sidereal/content/station-furnish-pieces";
import {
  KEYSTONE_FURNISH,
  type StationFurnishRow,
} from "@sidereal/content/station-furnish";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import {
  dressRoom,
  furnitureFaults,
  movePiece,
  moveWithWalls,
  snapPiece,
  stationPieceFootprint,
  WALL_FACE_M,
} from "./station-dress";

const rooms = KEYSTONE_PLAN.rooms.filter((r) => KEYSTONE_FURNISH.rooms[r.id]);

test("the pieces are as big as their models", () => {
  for (const [id, { bounds, boxes }] of STATION_PIECES) {
    const made = facts.pieces.find((p) => p.id === id)!;
    expect(bounds, id).toEqual(made.bounds.flat());
    expect(boxes, id).toEqual(made.collision);
  }
});

test("a room of Keystone comes out as it ships", () =>
  every(rooms, (room) => {
    const made = dressRoom(room, KEYSTONE_FURNISH.rooms[room.id]!),
      round = (v: unknown) =>
        JSON.parse(JSON.stringify(v ?? {}), (_, n) =>
          typeof n === "number" ? Math.round(n * 50) / 50 : n,
        );
    expect(round(made.blockers)).toEqual(
      round(KEYSTONE_FURNISH.blockers[room.id]),
    );
    expect(made.hung).toEqual(KEYSTONE_FURNISH.hung[room.id] ?? {});
  }));

test("people can use every room that ships", () => {
  expect(rooms.flatMap((r) => furnitureFaults(KEYSTONE_PLAN, r))).toEqual([]);
});

test("what stands in the way is named, and a room without it is free", () => {
  const guns = rooms.find((r) => r.id === "guns")!,
    rows = KEYSTONE_FURNISH.rooms.guns!,
    door = KEYSTONE_PLAN.doors.find((d) => d.b === "guns" || d.a === "guns")!,
    said = (row: StationFurnishRow) =>
      furnitureFaults(KEYSTONE_PLAN, guns, [...rows, row]).map((f) => f.text);
  expect(
    said([
      "shelf",
      door.at[0],
      door.at[1] + (door.at[1] < 90 ? 1 : -1),
      0,
      0,
    ]).join(),
  ).toMatch(/door to .* is blocked/);
  expect(said(["crate.m", guns.rect[0], 95, 0, 0]).join()).toMatch(
    /stands in a wall/,
  );
  expect(said(["crate.m", 92, 95, 0, 0])).toEqual([]);
});

test("a counter takes along what stands on it, and snaps to the wall behind it", () => {
  const rows = KEYSTONE_FURNISH.rooms.guns!,
    shelf = rows.findIndex(([p]) => p === "shelf"),
    moved = movePiece(rows, shelf, [90, 95], 0),
    changed = moved.flatMap((row, i) => (row === rows[i] ? [] : [row[0]]));
  expect(changed).toEqual(["shelf", "fill.boxes"]);
  expect(moved[shelf + 1]!.slice(1, 5)).toEqual([90, 94.98, 0.35, 0]);
  const guns = rooms.find((r) => r.id === "guns")!,
    [x, y] = snapPiece(guns, moved[shelf]!, [90.3, guns.rect[3] - 0.8]);
  expect([
    x % 0.5,
    stationPieceFootprint(["shelf", x, y, 0, 0]).rect[3],
  ]).toEqual([0, expect.closeTo(guns.rect[3] - WALL_FACE_M, 3)]);
});

test("furniture at a wall goes with the wall, the rest stays", () => {
  const rows: StationFurnishRow[] = [
    ["shelf", 5, 9.6, 0, 0],
    ["table.low", 5, 5, 0, 0],
  ];
  expect(moveWithWalls(rows, [0, 0, 10, 10], [0, 0, 10, 12])).toEqual([
    ["shelf", 5, 11.6, 0, 0],
    rows[1],
  ]);
});
