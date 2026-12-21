import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { createAccordion } from "./accordion";
import { drawDetailTile, drawFactList } from "./facts";
import { createSortableList, moveItem } from "./sortable-list";
import type { Selection } from "./selection";
import {
  createTree,
  moveTreeNodes,
  treeRows,
  type TreeMove,
  type TreeItem,
} from "./tree";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ship: readonly TreeItem[] = [
  {
    id: "power",
    label: "Power",
    children: [
      { id: "reactor", label: "Reactor" },
      { id: "battery", label: "Battery" },
    ],
  },
  { id: "sensors", label: "Sensors", hasChildren: true },
  { id: "hold", label: "Hold", disabled: true },
];

test("moving nodes keeps every node", () => {
  const ids = (nodes: readonly TreeItem[]) =>
    treeRows(nodes, new Set(["power", "sensors"])).map(
      (r) => `${r.depth}${r.node.id}`,
    );
  expect(ids(ship)).toEqual([
    "0power",
    "1reactor",
    "1battery",
    "0sensors",
    "0hold",
  ]);
  expect(
    ids(
      moveTreeNodes(ship, {
        ids: ["battery"],
        target: "reactor",
        place: "before",
      }),
    ),
  ).toEqual(["0power", "1battery", "1reactor", "0sensors", "0hold"]);
  expect(
    ids(
      moveTreeNodes(ship, { ids: ["hold"], target: "power", place: "inside" }),
    ),
  ).toEqual(["0power", "1reactor", "1battery", "1hold", "0sensors"]);
  expect(
    moveTreeNodes(ship, { ids: ["power"], target: "battery", place: "after" }),
  ).toBe(ship);
});

function treeFixture() {
  const f = kitFixture(600, 400);
  let nodes = ship,
    expanded: ReadonlySet<string> = new Set(["power"]),
    selected: Selection = new Set();
  const moves: TreeMove[] = [],
    names: string[] = [];
  let settle = { done: () => {}, fail: () => {} };
  const load = vi.fn(
    (node: TreeItem) =>
      new Promise<void>((done, fail) => {
        settle = {
          fail,
          done: () => {
            nodes = nodes.map((n) =>
              n.id === node.id
                ? { ...n, children: [{ id: "radar", label: "Radar" }] }
                : n,
            );
            done();
          },
        };
      }),
  );
  const tree = createTree(f.ui, "tree", {
    label: "Ship",
    reducedMotion: () => true,
  });
  f.ui.modal = true;
  f.ui.draw = () =>
    tree.draw(
      { x: 0, y: 0, w: 320, h: 300 },
      {
        nodes,
        expanded,
        onExpanded: (next) => (expanded = next),
        mode: "range",
        selected,
        onSelect: (next) => (selected = next),
        onLoad: load,
        onRename: (_, label) => names.push(label),
        onMove: (move) => {
          moves.push(move);
          nodes = moveTreeNodes(nodes, move);
        },
        canMove: (move) => move.target !== "hold" || "The hold is sealed",
      },
    );
  f.paint();
  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
    f.paint();
  };
  return {
    ...f,
    tree,
    moves,
    names,
    load,
    flush,
    settle: () => settle,
    open: () => [...expanded],
    selected: () => [...selected],
  };
}

test("branches load when they open, and offer a retry when that fails", async () => {
  const f = treeFixture();
  f.click("tree:sensors/toggle");
  expect(f.load).toHaveBeenCalledOnce();
  expect(f.has("tree:radar")).toBe(false);
  f.settle().fail();
  await f.flush();
  f.click("Retry Sensors");
  expect(f.load).toHaveBeenCalledTimes(2);
  f.settle().done();
  await f.flush();
  expect(f.has("tree:radar")).toBe(true);
});

test("arrows open, enter, close and return to the parent", () => {
  const f = treeFixture();
  f.key("Tab");
  expect(f.tree.cursor).toBe("power");
  f.key("ArrowLeft");
  expect(f.open()).toEqual([]);
  f.key("ArrowRight");
  expect(f.open()).toEqual(["power"]);
  f.key("ArrowDown");
  f.key("ArrowLeft");
  expect(f.tree.cursor).toBe("power");
  f.key("b");
  expect(f.tree.cursor).toBe("battery");
  // Straight after a letter, Space still belongs to the search.
  const now = performance.now();
  vi.spyOn(performance, "now").mockReturnValue(now + 1000);
  f.key(" ");
  expect(f.selected()).toEqual(["battery"]);
});

test("rows rename in place", () => {
  const f = treeFixture();
  f.click("tree:reactor");
  f.key("F2");
  for (let i = 0; i < 7; i++) f.key("Backspace");
  f.key("Enter");
  // An empty name is refused and the field stays open.
  expect(f.names).toEqual([]);
  f.type("Core");
  f.key("Enter");
  expect(f.names).toEqual(["Core"]);
  expect(f.ui.focus).toBe("tree-focus");
  f.key("F2");
  f.key("x");
  f.key("Escape");
  expect(f.names).toEqual(["Core"]);
});

test("rows move by dragging and from the keyboard, except into themselves", () => {
  const f = treeFixture();
  const drag = (from: string, to: string, part: number) => {
    const a = f.find(from).rect,
      b = f.find(to).rect;
    f.pointer("pointerdown", a.x + 90, a.y + 10);
    f.pointer("pointermove", a.x + 95, a.y + 18);
    f.pointer("pointermove", b.x + 90, b.y + b.h * part);
    f.paint();
    f.pointer("pointerup", b.x + 90, b.y + b.h * part);
    f.paint();
  };
  drag("tree:battery", "tree:reactor", 0.1);
  expect(f.moves).toEqual([
    { ids: ["battery"], target: "reactor", place: "before" },
  ]);
  drag("tree:power", "tree:reactor", 0.1);
  drag("tree:reactor", "tree:hold", 0.5);
  expect(f.moves).toHaveLength(1);
  f.click("tree:battery");
  f.key("ArrowDown", { altKey: true });
  expect(f.moves.at(-1)).toEqual({
    ids: ["battery"],
    target: "reactor",
    place: "after",
  });
  f.key("ArrowLeft", { altKey: true });
  expect(f.moves.at(-1)).toMatchObject({ target: "power", place: "after" });
});

test("accordion opens one section at a time and skips locked ones", () => {
  const f = kitFixture(600, 600);
  const accordion = createAccordion(f.ui, "acc", {
    open: ["a"],
    reducedMotion: () => false,
  });
  let height = 0;
  const drawn = new Set<string>();
  const section = (id: string, h: number, disabled = false) => ({
    id,
    title: id,
    disabled,
    draw: () => {
      drawn.add(id);
      return h;
    },
  });
  f.ui.modal = true;
  f.ui.draw = () => {
    drawn.clear();
    height = accordion.draw({ x: 0, y: 0, w: 300 }, [
      section("a", 100),
      section("b", 60),
      section("c", 60, true),
      section("d", 60),
    ]);
  };
  f.paint();
  const first = height;
  f.click("acc-b");
  for (let i = 0; i < 4; i++) f.paint();
  expect([...drawn]).toEqual(["b"]);
  expect(height).toBe(first - 40);
  f.key("ArrowDown");
  expect(f.ui.focus).toBe("acc-d");
  f.key("Enter");
  expect(accordion.isOpen("d")).toBe(true);
  f.click("acc-c");
  expect(accordion.isOpen("c")).toBe(false);
});

test("a sortable list moves rows by dragging and with Space", () => {
  expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
  const f = kitFixture(600, 400);
  let items = ["a", "b", "c", "d"];
  const list = createSortableList<string>(f.ui, "order", {
    label: "Orders",
    reducedMotion: () => true,
  });
  f.ui.modal = true;
  f.ui.draw = () =>
    list.draw(
      { x: 0, y: 0, w: 300, h: 300 },
      {
        items,
        keyOf: (i) => i,
        row: (i) => ({ title: i }),
        onMove: (from, to) => (items = moveItem(items, from, to)),
        isLocked: (i) => i === "d",
      },
    );
  f.paint();
  const { x, y } = f.find("order:a").rect;
  f.pointer("pointerdown", x + 60, y + 20);
  f.pointer("pointermove", x + 60, y + 40);
  f.pointer("pointermove", x + 60, y + 95);
  f.paint();
  f.pointer("pointerup", x + 60, y + 95);
  f.paint();
  expect(items.join("")).toBe("bacd");
  f.click("order:a");
  f.key(" ");
  f.key("ArrowDown");
  expect(items.join("")).toBe("bcad");
  f.key("Escape");
  expect(items.join("")).toBe("bacd");
  f.click("order:d");
  f.key(" ");
  expect(list.lifted).toBeUndefined();
});

test("facts wrap long values and tiles report their reading", () => {
  const f = kitFixture(600, 400);
  const press = vi.fn();
  let short = 0,
    long = 0;
  f.ui.modal = true;
  f.ui.draw = () => {
    short = drawFactList(f.ui, { x: 0, y: 0, w: 200, h: 0 }, [
      { label: "Class", value: "Wren" },
    ]);
    long = drawFactList(f.ui, { x: 0, y: 50, w: 200, h: 0 }, [
      { label: "Cargo", value: "Coolant pumps and armour plate for the yard" },
    ]);
    drawDetailTile(
      f.ui,
      "tile",
      { x: 0, y: 200, w: 160, h: 80 },
      { label: "Shield", value: "256", unit: "MJ", onPress: press },
    );
  };
  f.paint();
  expect(long).toBeGreaterThan(short * 1.5);
  expect(f.find("tile").a11y?.valueText).toBe("256 MJ");
  f.click("tile");
  f.key("Enter");
  expect(press).toHaveBeenCalledTimes(2);
});
