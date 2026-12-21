import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { drawListRow, drawRowContent } from "./list-row";
import { pickSelection, selectionState, type Selection } from "./selection";
import {
  createVirtualGrid,
  createVirtualList,
  gridLayout,
  listLayout,
  masonryLayout,
} from "./virtual-list";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("layouts return only the rows that touch the visible span", () => {
  const fixed = listLayout(10_000, 300, 40, 4);
  expect(fixed.range(4400, 4600)).toEqual([100, 105]);
  const varied = listLayout(100, 300, (i) => 20 + (i % 3) * 10);
  for (const at of [0, 333, 1500, 2900]) {
    const [first, last] = varied.range(at, at + 100);
    for (let i = 0; i < 100; i++) {
      const r = varied.rect(i);
      if (r.y < at + 100 && r.y + r.h > at)
        expect(i >= first && i < last).toBe(true);
    }
    expect(last - first).toBeLessThan(8);
  }
  const cells = gridLayout(23, 320, 100, 50, 10);
  expect(cells.rect(4)).toMatchObject({ x: 110, y: 60, w: 100 });
  expect(cells.step(19, 0, 1)).toBe(22);
  expect(cells.step(22, 0, 1)).toBe(22);
  expect(cells.step(1, 0, -1)).toBe(1);
});

test("masonry fills the shortest column and keeps earlier items in place", () => {
  const heightOf = (i: number) => 40 + ((i * 53) % 90);
  const few = masonryLayout(20, 640, 200, heightOf, 10),
    more = masonryLayout(400, 640, 200, heightOf, 10);
  for (let i = 0; i < 20; i++) expect(more.rect(i)).toEqual(few.rect(i));
  const [first, last] = more.range(5000, 5300);
  for (let i = 0; i < 400; i++) {
    const r = more.rect(i);
    if (r.y < 5300 && r.y + r.h > 5000)
      expect(i >= first && i < last).toBe(true);
  }
  expect(last - first).toBeLessThan(30);
  const right = more.step(0, 1, 0);
  expect(more.rect(right).x).toBeGreaterThan(0);
  expect(more.rect(more.step(0, 0, 1)).x).toBe(0);
});

test("selection modes", () => {
  const keyAt = (i: number) => "abcdef"[i];
  const pick = (
    mode: "single" | "multi" | "range",
    selected: string,
    index: number,
    extra = {},
  ) =>
    [
      ...pickSelection({
        mode,
        selected: new Set(selected),
        index,
        anchor: -1,
        keyAt,
        ...extra,
      }),
    ].join("");
  expect(pick("single", "a", 2)).toBe("c");
  expect(pick("multi", "ab", 1)).toBe("a");
  expect(pick("range", "ab", 2)).toBe("c");
  expect(pick("range", "ab", 2, { toggle: true })).toBe("abc");
  expect(pick("range", "b", 4, { shift: true, anchor: 1 })).toBe("bcde");
  expect(
    pick("range", "b", 4, {
      shift: true,
      anchor: 1,
      skip: (i: number) => i === 2,
    }),
  ).toBe("bde");
  expect(selectionState(new Set("ab"), "abc")).toBe("mixed");
  expect(selectionState(new Set("abc"), "abc")).toBe(true);
  expect(selectionState(new Set(), "abc")).toBe(false);
});

type Row = { id: string; name: string; off?: boolean; heading?: boolean };
function listFixture(count = 10_000) {
  const f = kitFixture(600, 400);
  const items: Row[] = Array.from({ length: count }, (_, i) => ({
    id: `r${i}`,
    name: `${"Alpha Bravo Cargo Delta".split(" ")[i % 4]} ${i}`,
    off: i === 3,
    heading: i === 5,
  }));
  const state = {
    selected: new Set<string>() as Selection,
    opened: [] as string[],
    removed: [] as string[],
    painted: 0,
    ended: 0,
  };
  const list = createVirtualList<Row>(f.ui, "rows", {
    label: "Rows",
    reducedMotion: () => true,
  });
  f.ui.modal = true;
  f.ui.draw = () => {
    f.ui.button("before", "Before", { x: 400, y: 10, w: 90, h: 30 }, () => {});
    list.draw(
      { x: 10, y: 10, w: 320, h: 300 },
      {
        items,
        rowHeight: 40,
        keyOf: (r) => r.id,
        labelOf: (r) => r.name,
        mode: "range",
        selected: state.selected,
        onSelect: (next) => (state.selected = next),
        onActivate: (r) => state.opened.push(r.id),
        isDisabled: (r) => !!r.off,
        isHeading: (r) => !!r.heading,
        onEndReached: () => state.ended++,
        render: (r, box, s) => {
          state.painted++;
          drawRowContent(
            f.ui,
            `rows:${r.id}`,
            box,
            {
              title: r.name,
              actions: r.heading
                ? []
                : [
                    {
                      id: "remove",
                      glyph: "close",
                      label: "Remove",
                      run: () => state.removed.push(r.id),
                    },
                  ],
            },
            s,
          );
        },
      },
    );
  };
  f.paint();
  return { ...f, list, state };
}

test("ten thousand rows paint only what is visible", () => {
  const f = listFixture();
  f.state.painted = 0;
  f.paint();
  expect(f.state.painted / 3).toBeLessThanOrEqual(9);
  f.list.reveal("r9999");
  f.paint();
  expect(f.has("rows:r9999")).toBe(true);
  expect(f.state.ended).toBe(1);
});

test("clicks select, Shift extends and a double click opens", () => {
  const f = listFixture();
  f.click("rows:r0");
  expect([...f.state.selected]).toEqual(["r0"]);
  const { x, y } = f.find("rows:r6").rect;
  f.pointer("pointerdown", x + 40, y + 9, { shiftKey: true });
  f.pointer("pointerup", x + 40, y + 9, { shiftKey: true });
  f.paint();
  // The disabled row and the heading are left out.
  expect([...f.state.selected]).toEqual(["r0", "r1", "r2", "r4", "r6"]);
  f.click("rows:r3");
  expect(f.state.selected.size).toBe(5);
  f.advance(1000);
  f.clickAt(60, 100);
  f.clickAt(60, 100);
  expect(f.state.opened).toEqual(["r2"]);
});

test("the list is one Tab stop with arrows, paging and typing", () => {
  const f = listFixture();
  f.key("F6");
  f.key("Tab");
  expect(f.ui.focus).toBe("rows-focus");
  f.key("ArrowDown");
  f.key("ArrowDown");
  expect(f.list.cursor).toBe("r2");
  f.key("ArrowDown");
  f.key("ArrowDown");
  f.key("ArrowDown");
  // r5 is a heading.
  expect(f.list.cursor).toBe("r6");
  f.key("Enter");
  expect(f.state.opened).toEqual(["r6"]);
  f.key(" ");
  expect([...f.state.selected]).toEqual(["r6"]);
  f.key("ArrowDown", { shiftKey: true });
  expect([...f.state.selected]).toEqual(["r6", "r7"]);
  f.key("d");
  expect(f.list.cursor).toBe("r11");
  f.key("End");
  expect(f.list.cursor).toBe("r9999");
  expect(f.list.area.y).toBe(f.list.area.limit.y);
  f.key("PageUp");
  expect(f.list.cursorIndex).toBeLessThan(9994);
  f.key("Home");
  // Tab reaches the current row's own button, then leaves the list.
  f.key("Tab");
  expect(f.ui.focus).toBe("rows:r0/remove");
  f.key("Enter");
  expect(f.state.removed).toEqual(["r0"]);
  f.key("ArrowDown");
  expect([f.ui.focus, f.list.cursor]).toEqual(["rows-focus", "r1"]);
  f.key("Tab");
  f.key("Tab");
  expect(f.ui.focus).toBe("before");
});

test("the keyboard keeps working when the cursor is scrolled out of sight", () => {
  const f = listFixture();
  f.key("F6");
  f.key("Tab");
  f.wheel(100, 100, 5000);
  expect(f.has("rows:r0")).toBe(false);
  f.key("ArrowDown");
  expect(f.list.cursor).toBe("r1");
  expect(f.has("rows:r1")).toBe(true);
});

test("the grid moves by columns", () => {
  const f = kitFixture(600, 400);
  const grid = createVirtualGrid<number>(f.ui, "cells", { label: "Cells" });
  const items = Array.from({ length: 500 }, (_, i) => i);
  f.ui.modal = true;
  f.ui.draw = () =>
    grid.draw(
      { x: 0, y: 0, w: 430, h: 300 },
      {
        items,
        minColumn: 100,
        cellHeight: 60,
        keyOf: String,
        labelOf: (n) => `Cell ${n}`,
        render: () => {},
      },
    );
  f.paint();
  f.key("Tab");
  f.key("ArrowDown");
  f.key("ArrowRight");
  expect(grid.cursor).toBe("4");
});

test("a list shows loading, empty and error states in its own box", () => {
  const f = kitFixture(600, 400);
  const retry = vi.fn();
  const list = createVirtualList<Row>(f.ui, "rows", { label: "Rows" });
  let status: Parameters<typeof list.draw>[1]["status"] = { kind: "loading" };
  f.ui.modal = true;
  f.ui.draw = () =>
    list.draw(
      { x: 0, y: 0, w: 300, h: 200 },
      {
        items: [],
        rowHeight: 40,
        keyOf: (r) => r.id,
        labelOf: (r) => r.name,
        render: () => {},
        status,
      },
    );
  f.paint();
  status = {
    kind: "error",
    title: "Cargo list unavailable",
    action: { label: "Retry", run: retry },
  };
  f.paint();
  f.click("Retry");
  expect(retry).toHaveBeenCalledOnce();
});

test("a single row reports its state and ignores a press while pending", () => {
  const f = kitFixture(600, 400);
  const press = vi.fn();
  let pending = false;
  f.ui.modal = true;
  f.ui.draw = () =>
    drawListRow(
      f.ui,
      "row",
      { x: 0, y: 0, w: 300, h: 48 },
      { title: "Nova", detail: "Engineer", pending, onPress: press },
    );
  f.paint();
  f.click("row");
  f.key("Enter");
  pending = true;
  f.paint();
  f.click("row");
  expect(press).toHaveBeenCalledTimes(2);
  expect(f.find("row").a11y?.pending).toBe(true);
});
