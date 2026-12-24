import { afterEach, expect, test, vi } from "vitest";
import type { TreeItem } from "../kit/data/tree";
import { kitFixture } from "../kit/test-fixture";
import {
  createDeveloperScreen,
  developerLayout,
  drawDeveloperMarkers,
  filterTree,
  freeLabels,
  type DeveloperScreenProps,
} from ".";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const NODES: readonly TreeItem[] = [
  {
    id: "ships",
    label: "Ships",
    children: [
      { id: "a", label: "Wren 12" },
      { id: "b", label: "Heron 01" },
    ],
  },
];
const groups = [
  {
    id: "place",
    title: "Place",
    fields: [{ id: "x", label: "X", kind: "fact" as const, value: "12 m" }],
  },
];
function open(width = 1400, over: Partial<DeveloperScreenProps> = {}) {
  const f = kitFixture(width, 800),
    screen = createDeveloperScreen(f.ui, { expanded: ["ships"] });
  const calls = {
    select: vi.fn(),
    goTo: vi.fn(),
    search: vi.fn(),
    leave: vi.fn(),
    close: vi.fn(),
    undo: vi.fn(),
  };
  const props: DeveloperScreenProps = {
    bar: {
      workspaces: [{ id: "world", label: "World" }],
      workspace: "world",
      openWorkspace: () => {},
      world: { label: "LIVE WORLD", tone: "danger" },
      access: "You can look, not change",
      search: calls.search,
      history: { undo: { label: "Move Wren 12", run: calls.undo } },
      leave: calls.leave,
    },
    outliner: {
      nodes: NODES,
      total: 2,
      select: calls.select,
      goTo: calls.goTo,
    },
    inspector: {
      subject: { id: "a", name: "Wren 12", kind: "Ship", icon: "freighter" },
      tools: [],
      pages: [
        { id: "main", label: "Main", groups },
        { id: "log", label: "Records", groups: [] },
      ],
      close: calls.close,
    },
    status: { left: [], right: [] },
    ...over,
  };
  f.ui.draw = () => void screen.draw(props);
  f.paint();
  return { ...f, screen, calls };
}

test("the bar finds, takes back and goes back to the game", () => {
  const f = open(),
    { calls } = f;
  f.click("developer-search");
  f.click("developer-undo");
  f.click("developer-leave");
  expect(calls.search).toHaveBeenCalledOnce();
  expect(calls.undo).toHaveBeenCalledOnce();
  expect(calls.leave).toHaveBeenCalledOnce();
});
test("a small screen keeps the way back and the search", () => {
  const f = open(390),
    { calls } = f;
  f.click("developer-leave");
  f.click("developer-search");
  expect(calls.leave).toHaveBeenCalledOnce();
  expect(calls.search).toHaveBeenCalledOnce();
  expect(f.has("developer-world-filter")).toBe(false);
});
test("a press on a panel or the bar never reaches the world, one beside them does", () => {
  const { ui, pointer } = open();
  for (const [x, y, held] of [
    [100, 300, true],
    [1300, 300, true],
    [700, 20, true],
    [700, 795, true],
    [700, 400, false],
  ] as const) {
    pointer("pointermove", x, y);
    expect(ui.pointerBlocked(), `${x},${y}`).toBe(held);
  }
});
test("the inspector changes pages and closes", () => {
  const f = open(),
    { screen, calls } = f;
  screen.inspector.open("log");
  expect(screen.inspector.page).toBe("log");
  f.click("developer-inspector-close");
  expect(calls.close).toHaveBeenCalledOnce();
});
test("the filter keeps the branches that hold a match", () => {
  expect(filterTree(NODES, "heron")).toEqual([
    { ...NODES[0], children: [NODES[0].children![1]] },
  ]);
  expect(filterTree(NODES, " ")).toBe(NODES);
  expect(filterTree(NODES, "nothing")).toEqual([]);
});
test("panels leave the middle free at every width", () => {
  for (const width of [390, 768, 1150, 1920]) {
    const at = developerLayout(width, 800, true);
    expect(at.world.w, String(width)).toBeGreaterThan(300);
    expect(at.world.h, String(width)).toBeGreaterThan(200);
  }
});
test("names never cover each other, and the selected one wins", () => {
  const at = (x: number, y: number, w = 50) => ({ x, y, w });
  expect(freeLabels([at(0, 0), at(40, 5), at(60, 5), at(0, 40)], 20)).toEqual([
    at(0, 0),
    at(60, 5),
    at(0, 40),
  ]);
  const { ui } = kitFixture(),
    text = vi.fn();
  ui.ctx.fillText = text;
  const marker = (id: string, state?: "selected") => ({
    ...{ id, label: id, x: 100, y: 100, size: 10, state },
  });
  drawDeveloperMarkers(ui, [marker("one"), marker("two", "selected")]);
  expect(text.mock.calls.map(([said]) => said)).toEqual(["two"]);
});
