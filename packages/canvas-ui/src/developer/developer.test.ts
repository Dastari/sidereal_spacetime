import { afterEach, expect, test, vi } from "vitest";
import type { TreeItem } from "../kit/data/tree";
import { kitFixture } from "../kit/test-fixture";
import {
  createDeveloperDefinitions,
  createDeveloperHistory,
  createDeveloperNameDialog,
  createDeveloperReview,
  createDeveloperScreen,
  definitionsLayout,
  developerLayout,
  drawDeveloperGhost,
  drawDeveloperMarkers,
  drawDeveloperPlacing,
  filterTree,
  freeLabels,
  type DeveloperDefinitionsProps,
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

const spoken = (f: ReturnType<typeof kitFixture>) => {
  const text = vi.fn();
  f.ui.ctx.fillText = text;
  f.paint();
  return text.mock.calls.map(([said]) => String(said)).join(" ");
};
test("a change is agreed to only after the list is there, and never when it cannot be done", () => {
  const f = kitFixture(1400, 800),
    review = createDeveloperReview(f.ui, "review");
  const calls = { accept: vi.fn(), again: vi.fn(), closed: vi.fn() };
  let plan: Parameters<typeof review.draw>[0]["plan"];
  f.ui.draw = () =>
    review.draw({ title: "Remove?", acceptLabel: "Remove", plan, ...calls });
  review.open();
  f.paint();
  f.click("review-accept");
  expect(calls.accept).not.toHaveBeenCalled();
  plan = { lines: ["It goes away"], warnings: ["Undo brings it back"] };
  const said = spoken(f);
  expect(said).toContain("It goes away");
  expect(said).toContain("Undo brings it back");
  f.click("review-accept");
  expect(calls.accept).toHaveBeenCalledOnce();
  // Much at once: the button waits for the tick, also when it is opened again.
  plan = { lines: ["It is much"], warnings: [], sure: "Yes, all of it" };
  review.open();
  f.paint();
  f.click("review-accept");
  expect(calls.accept).toHaveBeenCalledOnce();
  f.click("review-sure");
  review.open();
  f.paint();
  f.click("review-accept");
  expect(calls.accept).toHaveBeenCalledOnce();
  f.click("review-sure");
  f.click("review-accept");
  expect(calls.accept).toHaveBeenCalledTimes(2);
  plan = { lines: [], warnings: [], blocked: "Somebody is aboard" };
  expect(spoken(f)).toContain("Somebody is aboard");
  expect(f.has("review-accept")).toBe(false);
  f.click("review-again");
  expect(calls.again).toHaveBeenCalledOnce();
  f.click("review-cancel");
  expect(calls.closed).toHaveBeenCalledOnce();
  expect(review.isOpen()).toBe(false);
});
test("a name needs two letters", () => {
  const f = kitFixture(1400, 800),
    dialog = createDeveloperNameDialog(f.ui, "name");
  const accept = vi.fn();
  let value = "A";
  f.ui.draw = () =>
    dialog.draw({
      ...{ title: "Name", value, max: 40, acceptLabel: "Save", accept },
      ...{ change: () => {}, closed: () => {} },
    });
  dialog.open();
  f.paint();
  f.click("name-accept");
  expect(accept).not.toHaveBeenCalled();
  value = "Aurora";
  f.paint();
  f.click("name-accept");
  expect(accept).toHaveBeenCalledOnce();
  expect(dialog.isOpen()).toBe(false);
});
test("the list of changes takes back the chosen one", () => {
  const f = kitFixture(1400, 800),
    history = createDeveloperHistory(f.ui, "history");
  const takeBack = vi.fn(),
    openIt = vi.fn();
  f.ui.draw = () =>
    history.draw({
      events: [
        { id: "a", text: "Wren 12 moves 5 m", takeBack },
        { id: "b", text: "Keystone was published", openIt },
      ],
      closed: () => {},
    });
  history.open();
  expect(spoken(f)).toContain("Wren 12 moves 5 m");
  f.click("history-back");
  expect(takeBack).not.toHaveBeenCalled();
  // A published design is opened, a change of the world is taken back, and never the other way.
  f.click("history-list:b");
  f.paint();
  f.click("history-back");
  expect(takeBack).not.toHaveBeenCalled();
  f.click("history-open");
  expect(openIt).toHaveBeenCalledOnce();
});
test("placing something can be turned and stopped, and its strip is no world", () => {
  for (const width of [390, 1400]) {
    const f = kitFixture(width, 800),
      calls = { turn: vi.fn(), stop: vi.fn() };
    f.ui.draw = () => {
      drawDeveloperGhost(f.ui, {
        at: { x: 200, y: 300 },
        front: { x: 230, y: 300 },
        outlines: [[]],
        label: "12 m",
      });
      drawDeveloperPlacing(
        f.ui,
        "placing",
        { x: 10, y: 60, w: width - 20, h: 600 },
        { title: "Moving Wren 12", hint: "Click where it goes", ...calls },
      );
    };
    f.paint();
    f.click("placing-left");
    f.click("placing-stop");
    expect(calls.turn, String(width)).toHaveBeenCalledWith(1);
    expect(calls.stop, String(width)).toHaveBeenCalledOnce();
    f.pointer("pointermove", width / 2, 75);
    expect(f.ui.pointerBlocked()).toBe(true);
  }
});

function definitionsRoom(
  width = 1400,
  over: object = {},
  height = 800,
  sections?: DeveloperDefinitionsProps["sections"],
) {
  const f = kitFixture(width, height),
    screen = createDeveloperScreen(f.ui),
    view = createDeveloperDefinitions(f.ui, "defs");
  const calls = {
    ...{ select: vi.fn(), publish: vi.fn(), discard: vi.fn() },
    ...{ change: vi.fn(), openTab: vi.fn(), add: vi.fn(), close: vi.fn() },
  };
  const props = {
    tabs: [
      { id: "weapon", label: "Weapons" },
      { id: "item", label: "Items" },
    ],
    sections,
    ...{ tab: "weapon", openTab: calls.openTab, select: calls.select },
    ...{ title: "Weapons", icon: "rifle", detail: "" },
    columns: [{ id: "damage", title: "Damage", number: true }],
    lines: ["Pistol", "Rifle"].map((name) => ({
      ...{ id: name, name, values: { damage: 5 } },
      state: { label: "Published", tone: "success" },
    })),
    selected: "Rifle",
    add: { label: "Make a new one", run: calls.add },
    form: {
      ...{ title: "Rifle", detail: "", icon: "rifle", tools: [] },
      close: calls.close,
      groups: [
        {
          ...{ id: "values", title: "Values" },
          fields: [
            {
              ...{ id: "damage", label: "Damage", kind: "number", value: 5 },
              onChange: calls.change,
            },
          ],
        },
      ],
      problems: [],
      changes: [{ id: "d", label: "Damage", before: "4", after: "5" }],
      discard: calls.discard,
      publish: { label: "Publish revision 2", run: calls.publish },
      ...over,
    },
  } as unknown as DeveloperDefinitionsProps;
  f.ui.draw = () =>
    void screen.draw({
      bar: {
        workspaces: [{ id: "world", label: "World" }],
        ...{ workspace: "world", openWorkspace: () => {}, access: "" },
        world: { label: "DRAFT", tone: "warning" },
        ...{ search: () => {}, leave: () => {} },
      },
      status: { left: [], right: [] },
      room: (r) => view.draw(r, props),
    });
  f.paint();
  return { ...f, calls };
}
test("a section inside a definition tab can be chosen without opening an item", () => {
  const change = vi.fn();
  const f = definitionsRoom(1400, {}, 800, {
    items: [
      { id: "common", label: "Common" },
      { id: "all", label: "All" },
    ],
    value: "common",
    change,
  });
  f.click("defs-sections-all");
  expect(change).toHaveBeenCalledWith("all");
  expect(f.calls.select).not.toHaveBeenCalled();
});
test("a definition is published, thrown away and closed from its form", () => {
  const f = definitionsRoom();
  f.click("defs-publish");
  f.click("defs-discard");
  f.click("defs-form-close");
  f.click("defs-add");
  for (const call of ["publish", "discard", "close", "add"] as const)
    expect(f.calls[call], call).toHaveBeenCalledOnce();
});
test("what cannot be published yet has a button that does nothing", () => {
  const f = definitionsRoom(1400, {
    publish: { label: "Publish", run: () => {}, blocked: "Not yet" },
  });
  expect(f.has("defs-publish") && f.calls.publish.mock.calls.length).toBe(0);
});
test("a phone keeps the values of a draft in reach", () => {
  const field = (width: number, height: number) =>
    definitionsRoom(
      width,
      { tools: [{ id: "revisions", label: "Revisions" }], problems: ["Wrong"] },
      height,
    ).find("defs-fields-values-damage").rect.h;
  // The whole field, not the strip that the list of changes would leave of it.
  expect(field(844, 390)).toBe(field(1400, 800));
});
test("the room covers the world, and a small screen shows one part at a time", () => {
  const { ui, pointer } = definitionsRoom();
  pointer("pointermove", 700, 400);
  expect(ui.pointerBlocked()).toBe(true);
  const r = { x: 0, y: 0, w: 390, h: 700 };
  expect(definitionsLayout(r, true).table).toBeUndefined();
  expect(definitionsLayout(r, false).form).toBeUndefined();
  const wide = definitionsLayout({ ...r, w: 1200 }, true);
  expect(wide.table!.x + wide.table!.w).toBeLessThan(wide.form!.x);
});

test("developer review lists unplaced items and lets the user pick a disposition", () => {
  const f = kitFixture(1200, 800);
  const review = createDeveloperReview(f.ui, "rev");
  const pick = vi.fn();
  const accept = vi.fn();
  const again = vi.fn();
  review.open();
  f.ui.draw = () =>
    review.draw({
      title: "Change Wren to Wren (rev 2)?",
      acceptLabel: "Change the design",
      plan: {
        lines: [],
        warnings: [],
        blocked: "1 entry has no place in the new design",
        unplaced: [
          {
            key: "item:i1",
            kind: "item",
            label: "Medkit ×1",
            reason: "Locker removed",
            options: [
              { value: "move-to-storage", label: "Move to ship storage" },
              { value: "remove", label: "Remove (Undo restores)" },
            ],
          },
        ],
      },
      placements: {},
      onPickPlacement: pick,
      accept,
      again,
      closed: () => {},
    });
  f.paint();
  f.click("rev-place-item:i1-move-to-storage");
  expect(pick).toHaveBeenCalledWith("item:i1", "move-to-storage");
});
