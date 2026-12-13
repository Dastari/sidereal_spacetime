import { expect, it } from "vitest";
import { extendRoute, routeHistory } from "./orbital-service-edit";

const grid = {
  slots: new Set(["0,0", "1,0", "1,1", "2,1", "2,2", "4,2"]),
  automatic: new Set(["1,0", "1,1"]),
};
const id = "crest:0";
it("fills fast pointer samples with cardinal links and stops at unsupported cells", () => {
  const line = new Set<string>();
  expect(extendRoute(line, grid.slots, [0, 0], [4, 2])).toEqual([2, 2]);
  expect([...line]).toEqual(["0,0", "1,0", "1,1", "2,1", "2,2"]);
  expect(extendRoute(line, grid.slots, [2, 2], [0, 0])).toEqual([0, 0]);
  expect(line.size).toBe(5);
});

it("keeps strokes atomic and deck-local and treats clearing and automatic reset as reversible edits", () => {
  const stroke = new Set(["0,0", "1,0", "2,2", "4,1"]);
  const drawn = routeHistory(new Map(), {
    id,
    action: { type: "draw", stroke, grid },
  });
  expect([...drawn.get(id)!.present]).toEqual([
    ["0,0", true],
    ["2,2", true],
  ]);
  expect(
    routeHistory(drawn, { id, action: { type: "draw", stroke, grid } }),
  ).toBe(drawn);
  const upper = routeHistory(drawn, {
    id: "crest:1",
    action: { type: "clear", grid },
  });
  const erased = routeHistory(upper, {
    id,
    action: { type: "erase", stroke, grid },
  });
  expect([...erased.get(id)!.present]).toEqual([["1,0", false]]);
  const back = routeHistory(erased, { id, action: { type: "undo" } });
  expect(back.get(id)!.present).toBe(drawn.get(id)!.present);
  expect(routeHistory(back, { id, action: { type: "redo" } })).toEqual(erased);
  const reset = routeHistory(back, { id, action: { type: "automatic" } });
  expect(reset.get(id)!.present.size).toBe(0);
  expect(reset.get(id)!.future).toHaveLength(0);
  expect([...reset.get("crest:1")!.present]).toEqual([
    ["1,0", false],
    ["1,1", false],
  ]);
  expect(
    routeHistory(reset, { id, action: { type: "undo" } }).get(id)!.present,
  ).toBe(drawn.get(id)!.present);
});
