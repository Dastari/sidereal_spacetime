import { describe, expect, test } from "vitest";
import { every } from "@sidereal/content/test-every";
import {
  readDeveloperChange,
  turnOf,
  undoAndRedo,
  type DeveloperDone,
} from "./developer-change";

const read = (change: unknown) => readDeveloperChange(JSON.stringify(change));
const at = { systemId: "s", x: 1, y: 2, heading: 0 };

describe("reading a change", () => {
  test("keeps what is known and drops the rest", () => {
    expect(
      read({
        ...{ do: "move", kind: "ship", id: "a", owner: "me" },
        to: { ...at, vx: 9 },
      }),
    ).toEqual({ do: "move", kind: "ship", id: "a", to: at });
    expect(
      read({ do: "name", kind: "station", id: "a", name: "  New   name " }),
    ).toEqual({ do: "name", kind: "station", id: "a", name: "New name" });
    expect(
      read({
        do: "design",
        kind: "ship",
        id: "s1",
        design: "bp:rev-1",
        expectedRevision: 3,
        placements: {
          "crew:c1": "move-to-spawn",
          "item:i1": "move-to-storage",
          "fitting:f1": "remove",
        },
        extra: "dropped",
      }),
    ).toEqual({
      do: "design",
      kind: "ship",
      id: "s1",
      design: "bp:rev-1",
      expectedRevision: 3,
      placements: {
        "crew:c1": "move-to-spawn",
        "item:i1": "move-to-storage",
        "fitting:f1": "remove",
      },
    });
    expect(
      read({
        do: "design",
        kind: "ship",
        id: "s1",
        design: "bp:rev-1",
        placements: { "item:i1": "yeet" },
      }),
    ).toHaveProperty("wrong");
    expect(
      read({
        do: "design",
        kind: "ship",
        id: "s1",
        design: "bp:rev-1",
        expectedRevision: 0,
      }),
    ).toHaveProperty("wrong");
  });
  test("refuses what is not a change", () =>
    every(
      [
        ["no change", null],
        ["unknown", { do: "explode", id: "a" }],
        ["inherited name", { do: "constructor", id: "a" }],
        [
          "far away",
          { do: "move", kind: "ship", id: "a", to: { ...at, x: 1e300 } },
        ],
        [
          "no number",
          { do: "move", kind: "ship", id: "a", to: { ...at, x: "1" } },
        ],
        ["no kind", { do: "remove", kind: "planet", id: "a" }],
        [
          "half a deck",
          {
            ...{ do: "stand", id: "a" },
            to: { vesselId: "b", deck: 0.5, x: 0, y: 0 },
          },
        ],
        ["short name", { do: "name", kind: "ship", id: "a", name: " x " }],
        ["markup", { do: "name", kind: "ship", id: "a", name: "<b>bold" }],
        ["stage", { do: "stage", id: "a", stage: "toString" }],
        ["long ID", { do: "undo", operationId: "a".repeat(200) }],
      ],
      (_what, change) => expect(read(change)).toHaveProperty("wrong"),
    ));
  test("refuses what is no JSON, or far too long", () => {
    expect(readDeveloperChange("{")).toHaveProperty("wrong");
    expect(
      readDeveloperChange(JSON.stringify({ x: "a".repeat(5000) })),
    ).toHaveProperty("wrong");
  });
  test("a turn stays within half a turn either way", () => {
    expect(turnOf(Math.PI * 3)).toBeCloseTo(Math.PI);
    expect(turnOf(-0.5)).toBe(-0.5);
    expect(turnOf(7)).toBeCloseTo(7 - Math.PI * 2);
  });
});

describe("undo and redo", () => {
  // The list as the server keeps it, newest first.
  let list: DeveloperDone[];
  const add = (operationId: string, undoes?: string, mine = true) => {
    list = [
      {
        ...{ operationId, undoes, mine, undone: false },
        ...{ micros: "0", by: "", lines: [] },
      },
      ...list.map((h) =>
        h.operationId === undoes ? { ...h, undone: true } : h,
      ),
    ];
  };
  const next = () => {
    const { undo, redo } = undoAndRedo(list);
    return [undo?.operationId, redo?.operationId];
  };
  test("go back and forth through several changes", () => {
    list = [];
    expect(next()).toEqual([undefined, undefined]);
    add("A");
    add("B");
    expect(next()).toEqual(["B", undefined]);
    add("u1", "B");
    expect(next()).toEqual(["A", "u1"]);
    add("u2", "A");
    expect(next()).toEqual([undefined, "u2"]);
    add("r1", "u2");
    expect(next()).toEqual(["r1", "u1"]);
    add("r2", "u1");
    expect(next()).toEqual(["r2", undefined]);
    add("u3", "r2");
    expect(next()).toEqual(["r1", "u3"]);
  });
  test("a new change ends the way forward, somebody else's does not", () => {
    list = [];
    add("A");
    add("u1", "A");
    add("theirs", undefined, false);
    expect(next()).toEqual([undefined, "u1"]);
    add("C");
    expect(next()).toEqual(["C", undefined]);
  });
});
