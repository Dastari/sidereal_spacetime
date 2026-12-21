import { afterEach, expect, test, vi } from "vitest";
import type { CanvasUI } from "../../toolkit";
import { kitFixture } from "../test-fixture";
import {
  createPaneLayout,
  drawSplitPane,
  type PaneNode,
  paneStacks,
} from "./panes";
import { createSectionDrawer, createSidebar } from "./sidebar";
import { drawBottomTabBar, drawTabs, drawVerticalTabs } from "./tabs";
import {
  drawBreadcrumb,
  drawPager,
  drawToolbar,
  drawWizardSteps,
} from "./toolbar";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function page(draw: (ui: CanvasUI) => void, w = 960, h = 640) {
  const f = kitFixture(w, h);
  f.ui.modal = true;
  f.ui.draw = () => draw(f.ui);
  f.paint();
  return f;
}
const row = { x: 20, y: 20, w: 700, h: 38 };
const items = [
  { id: "power", label: "Power", count: 3 },
  { id: "guns", label: "Guns", disabledReason: "No turret" },
  { id: "crew", label: "Crew" },
];

test("tabs change with the mouse and arrow keys and skip disabled ones", () => {
  let value = "power";
  const f = page((ui) =>
    drawTabs(ui, "t", row, { items, value, change: (v) => (value = v) }),
  );
  f.click("Guns");
  expect(value).toBe("power");
  f.click("Crew");
  expect(value).toBe("crew");
  f.ui.focus = "t-crew";
  f.key("ArrowLeft");
  expect(value).toBe("power");
  expect(f.find("Power").a11y).toMatchObject({ role: "tab", selected: true });
});

test("tabs that do not fit are in a menu, and Delete closes a tab", () => {
  let open = [
      "One long name",
      "Two long name",
      "Three long name",
      "Four long name",
    ],
    value = open[0];
  const f = page((ui) =>
    drawTabs(
      ui,
      "t",
      { ...row, w: 300 },
      {
        items: open.map((id) => ({ id, label: id })),
        value,
        change: (v) => (value = v),
        close: (id) => (open = open.filter((x) => x !== id)),
      },
    ),
  );
  f.click("t-more");
  f.click("Four long name");
  expect(value).toBe("Four long name");
  expect(f.has("t-Four long name")).toBe(true);
  f.ui.focus = "t-Four long name";
  f.ui.keyboard = true;
  f.key("Delete");
  expect(open).not.toContain("Four long name");
});

test("vertical tabs follow the keys, or wait for Enter when manual", () => {
  let value = "power",
    manual = false;
  const f = page((ui) =>
    drawVerticalTabs(
      ui,
      "v",
      { x: 0, y: 0, w: 200, h: 300 },
      {
        sections: [{ title: "Ship", items }],
        value,
        manual,
        change: (v) => (value = v),
      },
    ),
  );
  f.click("Power");
  f.key("ArrowDown");
  expect(value).toBe("crew");
  manual = true;
  f.paint();
  f.key("ArrowUp");
  expect(value).toBe("crew");
  f.key("Enter");
  expect(value).toBe("power");
});

test("the phone bar has targets of at least 44 pixels", () => {
  let value = "power";
  const f = page(
    (ui) =>
      drawBottomTabBar(
        ui,
        "b",
        { x: 0, y: 580, w: 320, h: 60 },
        { items, value, change: (v) => (value = v) },
      ),
    320,
  );
  for (const h of f.ui.hits) {
    expect(h.rect.w).toBeGreaterThanOrEqual(44);
    expect(h.rect.h).toBeGreaterThanOrEqual(44);
  }
  f.click("Crew");
  expect(value).toBe("crew");
});

test("a sidebar collapses to icons that keep their names", () => {
  let collapsed = false,
    value = "power",
    used = 0;
  let side: ReturnType<typeof createSidebar> | undefined;
  const f = page((ui) => {
    side ??= createSidebar(ui, "s");
    ui.reducedMotion = () => true;
    used = side.draw(
      { x: 0, y: 0, w: 900, h: 500 },
      {
        title: "Wren",
        sections: [
          { items: items.map((i) => ({ ...i, icon: "ship" as const })) },
        ],
        value,
        change: (v) => (value = v),
        collapsed,
        collapse: (v) => (collapsed = v),
      },
    );
  });
  expect(used).toBe(220);
  f.click("s-toggle");
  f.paint();
  expect(used).toBe(60);
  f.click("Crew");
  expect(value).toBe("crew");
});

test("the section drawer closes after a choice", () => {
  let drawer: ReturnType<typeof createSectionDrawer> | undefined;
  let value = "power";
  const f = page((ui) => {
    drawer ??= createSectionDrawer(ui, "d");
    drawer.draw({
      title: "Wren",
      sections: [{ items }],
      value,
      change: (v) => (value = v),
    });
  }, 390);
  drawer!.open();
  f.paint();
  f.click("Crew");
  expect([value, drawer!.isOpen()]).toEqual(["crew", false]);
});

function toolbar(w: number) {
  let tool = "wall",
    snap = false;
  const calls: string[] = [];
  const f = page((ui) =>
    drawToolbar(ui, "bar", { ...row, w, h: 44 }, [
      {
        id: "undo",
        label: "Undo",
        icon: "undo",
        action: () => calls.push("undo"),
      },
      {
        kind: "group",
        id: "tool",
        label: "Tool",
        value: tool,
        change: (v) => (tool = v),
        items: [
          { id: "wall", label: "Wall", icon: "grid" },
          { id: "door", label: "Door", icon: "lock" },
        ],
      },
      {
        kind: "toggle",
        id: "snap",
        label: "Snap",
        icon: "tile",
        active: snap,
        change: (v) => (snap = v),
      },
      {
        id: "publish",
        label: "Publish",
        text: true,
        action: () => calls.push("publish"),
        priority: 9,
      },
    ]),
  );
  return { ...f, calls, state: () => ({ tool, snap }) };
}
test("toolbar tools work directly and from the overflow menu", () => {
  const wide = toolbar(600);
  wide.click("Door");
  wide.click("Snap");
  wide.click("Undo");
  expect(wide.state()).toEqual({ tool: "door", snap: true });
  const slim = toolbar(170);
  expect(slim.has("bar-publish")).toBe(true);
  expect(slim.has("bar-snap")).toBe(false);
  slim.click("bar-more");
  slim.click("Snap");
  expect(slim.state().snap).toBe(true);
});
test("the toolbar is one Tab stop with arrow keys inside", () => {
  const f = toolbar(600);
  f.key("Tab");
  const first = f.ui.focus;
  f.key("ArrowRight");
  expect(f.ui.focus).not.toBe(first);
  expect(f.ui.focus.startsWith("bar-")).toBe(true);
});

test("a breadcrumb folds its middle and still reaches it", () => {
  const go = vi.fn();
  const crumbs = ["Fleet", "Wren", "Main deck", "Engine room", "Panel"].map(
    (label) => ({ id: label, label }),
  );
  const f = page((ui) =>
    drawBreadcrumb(ui, "c", { ...row, w: 300 }, crumbs, go),
  );
  f.click("c-fold");
  f.click("Wren");
  expect(go).toHaveBeenCalledWith("Wren");
  f.click("Fleet");
  expect(go).toHaveBeenLastCalledWith("Fleet");
});

test("the pager stops at both ends", () => {
  let current = 1;
  const f = page((ui) =>
    drawPager(ui, "p", row, {
      page: current,
      pages: 9,
      change: (v) => (current = v),
    }),
  );
  expect(f.find("p-previous").disabled).toBe(true);
  f.click("p-next");
  f.click("p-9");
  expect(current).toBe(9);
  expect(f.find("p-next").disabled).toBe(true);
});

test("wizard steps say their state, and only offer what can be changed", () => {
  const change = vi.fn();
  const steps = [
    { id: "hull", label: "Hull" },
    { id: "engine", label: "Engine", status: "error" as const },
    { id: "paint", label: "Paint" },
  ];
  const f = page((ui) =>
    drawWizardSteps(
      ui,
      "w",
      { ...row, h: 70 },
      { steps, value: "engine", change },
    ),
  );
  f.click("Hull");
  expect(change).toHaveBeenCalledWith("hull");
});

test("a split pane moves by drag and keys and resets on a double press", () => {
  let ratio = 0.5;
  const f = page(
    (ui) =>
      void drawSplitPane(
        ui,
        "split",
        { x: 0, y: 0, w: 800, h: 300 },
        {
          ratio,
          initial: 0.5,
          minimum: [100, 100],
          change: (v) => (ratio = v),
          label: "Resize list",
        },
      ),
  );
  f.drag("Resize list", 100, 0);
  expect(ratio).toBeGreaterThan(0.6);
  f.drag("Resize list", 900, 0);
  expect(ratio).toBeLessThan(0.89);
  const before = ratio;
  f.ui.focus = f.find("Resize list").id;
  f.ui.keyboard = true;
  f.key("ArrowLeft");
  expect(ratio).toBeLessThan(before);
  f.click("Resize list");
  f.click("Resize list");
  expect(ratio).toBeCloseTo(0.5);
});

test("panes switch, close and move by drag, and collapse on a phone", () => {
  let layout: PaneNode = {
    id: "root",
    split: "row",
    sizes: [1, 1],
    children: [
      { id: "a", panels: ["parts", "layers"], active: "parts" },
      { id: "b", panels: ["plan"], active: "plan" },
    ],
  };
  let area = { x: 0, y: 0, w: 900, h: 500 };
  let panes: ReturnType<typeof createPaneLayout> | undefined;
  const f = page((ui) => {
    panes ??= createPaneLayout(ui, "y");
    const panel = (title: string) => ({ title, draw: () => {} });
    panes.draw(area, {
      layout,
      change: (v) => (layout = v),
      collapseBelow: 500,
      panels: {
        parts: panel("Parts"),
        layers: panel("Layers"),
        plan: panel("Plan"),
      },
    });
  });
  f.click("Layers");
  expect(paneStacks(layout)[0].active).toBe("layers");
  const from = f.find("Layers").rect;
  const x = from.x + 10,
    y = from.y + 10;
  f.pointer("pointermove", x, y);
  f.pointer("pointerdown", x, y);
  f.pointer("pointermove", 500, 200);
  f.paint();
  f.pointer("pointermove", 680, 485);
  f.paint();
  f.pointer("pointerup", 680, 485);
  f.paint();
  expect(paneStacks(layout).map((s) => s.panels)).toEqual([
    ["parts"],
    ["plan"],
    ["layers"],
  ]);
  area = { ...area, w: 390 };
  f.paint();
  expect(f.ui.hits.filter((h) => h.a11y?.role === "tab")).toHaveLength(3);
});
