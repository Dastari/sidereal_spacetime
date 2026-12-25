import { expect, test } from "vitest";
import { WREN_PLAN } from "@sidereal/content/prefabs";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { sameRooms, orderCommands, shipOrder } from "./ship-order";
import {
  editVessel,
  PLAYER_PROFILE,
  wallAt,
  type VesselCommand,
} from "./vessel-edit";

const catalog = defaultPrefabComponentCatalog(),
  rules = { catalog, profile: PLAYER_PROFILE };
const edit = (doc: ShipPrefabDocumentV1, ...commands: VesselCommand[]) => {
  const done = editVessel(doc, commands, rules);
  if (!done.ok) throw Error(done.problems[0]!.text);
  return done;
};
const why = (...commands: VesselCommand[]) => {
  const done = editVessel(WREN_PLAN, commands, rules);
  return done.ok ? undefined : done.problems[0]!.text;
};
type P = [number, number];
const wall = (a: P, b: P, to: "wall" | "door" | "open") =>
  ({ do: "wall", a, b, to }) as const;
const spans = (doc: ShipPrefabDocumentV1) =>
  doc.edges.map((e) => `${e.type} ${e.a} ${e.b}`).sort();

test("a second door, a wall taken out and a door moved, and all of it back", () => {
  // Cabin and hold, cabin and washroom, and the door of the machine room one metre on.
  const steps = [
    wall([4, -1], [5, -1], "door"),
    wall([8, 2], [8, 4], "open"),
    wall([4, 1], [4, 2], "door"),
    wall([4, -1], [4, 1], "wall"),
  ];
  const { document: after, undo } = edit(WREN_PLAN, ...steps);
  expect(wallAt(after, catalog, [4, -1], [5, -1])?.kind).toBe("door");
  expect(wallAt(after, catalog, [8, 3], [8, 4])).toEqual({
    ...{ kind: "open", a: [8, 2], b: [8, 4] },
  });
  expect(wallAt(after, catalog, [4, 0], [4, 1])?.kind).toBe("wall");
  // What is left of the window beside the new door stays a window.
  expect(spans(after)).toContain("window 4,2 4,3");
  // Two metres of wall less, one door more; the drones bring and take just that.
  const order = shipOrder(WREN_PLAN, after, catalog);
  expect(order.left["alloy-sheet"]).toBeGreaterThan(0);
  expect(order.goesIn).toEqual([]);
  // The server gets the difference and comes to the same ship.
  const told = orderCommands(WREN_PLAN, after, catalog);
  expect(told.length).toBeLessThanOrEqual(steps.length);
  expect(spans(edit(WREN_PLAN, ...told).document)).toEqual(spans(after));
  expect(spans(edit(after, ...undo).document)).toEqual(spans(WREN_PLAN));
});

test("nobody is shut in, airlocks stay shut, and doors need free floor", () => {
  expect(why(wall([8, 2], [9, 2], "wall"))).toBe(
    "Nobody could get from BRIDGE to WASHROOM any more",
  );
  for (const to of ["door", "open", "wall"] as const)
    expect(why(wall([7, -2], [7, -1], to))).toBe(
      "The walls and doors of an airlock stay",
    );
  expect(why(wall([4, 3], [4, 4], "door"))).toMatch(
    /^(?!Something).* stands before the door$/,
  );
  // The outside of the ship, and the middle of a room.
  expect(why(wall([4, 4], [5, 4], "open"))).toMatch(/where two rooms meet/);
  expect(why(wall([5, 0], [5, 1], "door"))).toMatch(/where two rooms meet/);
});

test("a wall with a door parts a room, and the walls around stay as they were", () => {
  const free = edit(
    WREN_PLAN,
    { do: "remove", id: "table" },
    { do: "remove", id: "chair-a" },
    { do: "remove", id: "chair-b" },
  ).document;
  const part: VesselCommand = {
    ...{ do: "room-part", id: "cabin", newId: "part" },
    ...{ a: [4, 1], b: [8, 1], door: [5.5, 1] },
  };
  const { document: after, undo } = edit(free, part);
  const rooms = after.rooms.filter((r) => ["cabin", "part"].includes(r.id));
  expect(rooms.map((r) => [r.label, r.rect])).toEqual([
    ["CABIN", [4, 1, 8, 4]],
    ["CABIN 2", [4, -1, 8, 1]],
  ]);
  expect(wallAt(after, catalog, [5, 1], [6, 1])?.kind).toBe("door");
  expect(wallAt(after, catalog, [7, 1], [8, 1])?.kind).toBe("wall");
  expect(sameRooms(edit(after, ...undo).document, free)).toBe(true);
  // Not through furniture, not half a metre wide, and never the bridge.
  expect(why(part)).toMatch(/stands (before the door|where the wall)/);
  expect(why({ ...part, a: [4, 3], b: [8, 3], door: [7.5, 3] })).toMatch(
    /2 m or longer/,
  );
  expect(
    why({ ...part, id: "bridge", a: [10, 1], b: [14, 1], door: [11.5, 1] }),
  ).toBe("BRIDGE stays one room");
});
