import { expect, test } from "vitest";
import { ROOM_TYPE_IDS } from "./construction-grammar";
import {
  parseShipPrefabJson,
  roomFinish,
  type PrefabRoom,
} from "./ship-prefab";
import { ALBATROSS_PLAN } from "./prefabs/albatross-plan";
import { furnished } from "./prefabs/builders";
import { HERON_PLAN } from "./prefabs/heron-plan";
import { JACKAL_PLAN } from "./prefabs/jackal-plan";
import { LUMEN_PLAN } from "./prefabs/lumen-plan";
import { MARAUDER_PLAN } from "./prefabs/marauder-plan";
import { MAW_PLAN } from "./prefabs/maw-plan";
import { WAYFARER_PLAN } from "./prefabs/wayfarer-plan";
import { WREN_PLAN } from "./prefabs/wren-plan";

const PLANS = [
  WREN_PLAN,
  WAYFARER_PLAN,
  LUMEN_PLAN,
  MARAUDER_PLAN,
  HERON_PLAN,
  ALBATROSS_PLAN,
  MAW_PLAN,
  JACKAL_PLAN,
];
const withFinish = (finish: unknown) =>
  JSON.stringify({
    ...WREN_PLAN,
    rooms: WREN_PLAN.rooms.map((r) =>
      r.id === "cabin" ? { ...r, finish } : r,
    ),
  });

test("every type of room has a finish, and a room may change parts of it", () => {
  for (const type of ROOM_TYPE_IDS) {
    const { floor, tone, lamp, use } = roomFinish({ type });
    expect([floor, tone, lamp].every(Boolean)).toBe(true);
    expect(use).toBeUndefined();
  }
  const own = roomFinish({ type: "quarters", finish: { tone: "secondary" } });
  expect(own).toEqual({
    ...roomFinish({ type: "quarters" }),
    tone: "secondary",
  });
  // A washroom is a corridor by type and must not look like one.
  expect(roomFinish({ type: "corridor", finish: { use: "washroom" } })).toEqual(
    {
      floor: "tile",
      tone: "primary",
      lamp: "cool",
      use: "washroom",
    },
  );
});

test("the finish is read from a document, and nonsense is refused", () => {
  const cabin = parseShipPrefabJson(
    withFinish({ floor: "tile", lamp: "cool" }),
  ).rooms.find((r) => r.id === "cabin")!;
  expect(cabin.finish).toEqual({ floor: "tile", lamp: "cool" });
  for (const bad of [{ floor: "lava" }, { lamp: 1 }, { colour: "red" }, "warm"])
    expect(() => parseShipPrefabJson(withFinish(bad))).toThrow();
});

test("a finish for a room that is not there is a mistake in the plan", () => {
  expect(() => furnished([], { wash: { use: "washroom" } })).toThrow("wash");
});

test.each(PLANS.map((p) => [p.id, p] as const))(
  "%s: washrooms are washrooms, and living rooms side by side differ",
  (_, plan) => {
    for (const r of plan.rooms)
      expect(roomFinish(r).use === "washroom").toBe(r.label === "WASHROOM");
    // Two rooms of one type that lie side by side are told apart by their finish.
    const touch = (a: PrefabRoom, b: PrefabRoom) =>
      a.rect[0] <= b.rect[2] &&
      b.rect[0] <= a.rect[2] &&
      a.rect[1] <= b.rect[3] &&
      b.rect[1] <= a.rect[3];
    const living = plan.rooms.filter((r) =>
      ["quarters", "lounge"].includes(r.type),
    );
    const same = living.flatMap((a, i) =>
      living
        .slice(i + 1)
        .filter(
          (b) =>
            touch(a, b) &&
            JSON.stringify(roomFinish(a)) === JSON.stringify(roomFinish(b)),
        )
        .map((b) => `${a.id}+${b.id}`),
    );
    expect(same).toEqual([]);
  },
);
