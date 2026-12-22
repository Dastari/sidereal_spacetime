import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { createChangeList, createTextDiff, diffLines } from "./diff-view";
import {
  drawMilestones,
  drawQuestSteps,
  type QuestStep,
} from "./milestone-track";
import { createNodeCanvas, type GraphPositions } from "./node-canvas";
import { layerNodes } from "./node-layout";
import {
  aggregate,
  createPivotGrid,
  pivot,
  type PivotCell,
} from "./pivot-grid";
import { createPropertyGrid, type PropertyField } from "./property-grid";
import { createRecordPane } from "./record-pane";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const still = { reducedMotion: () => true };

test("a text diff keeps unchanged lines and both numberings", () => {
  const lines = diffLines(["a", "b", "c", "d", "e"], ["a", "c", "x", "d", "e"]);
  expect(
    lines.map(
      (l) => `${l.kind[0]}${l.text}${l.before ?? "."}${l.after ?? "."}`,
    ),
  ).toEqual(["sa11", "rb2.", "sc32", "ax.3", "sd44", "se55"]);
  expect(diffLines([], ["a"])).toHaveLength(1);
  expect(diffLines(["a"], ["a"]).every((l) => l.kind === "same")).toBe(true);
});

test("changes are read aloud and selected", () => {
  const f = kitFixture(700, 400);
  let picked = "";
  const list = createChangeList(f.ui, "refit", { label: "Refit", ...still });
  const text = createTextDiff(f.ui, "log", { label: "Order", ...still });
  const lines = diffLines(["old"], ["new"]);
  f.ui.modal = true;
  f.ui.draw = () => {
    list.draw(
      { x: 0, y: 0, w: 600, h: 200 },
      {
        changes: [
          {
            id: "gun",
            group: "Weapons",
            label: "Turret",
            before: "Light",
            after: "Heavy",
            delta: "+40",
            better: true,
          },
          { id: "bay", group: "Weapons", label: "Drone bay", before: "Mk 1" },
        ],
        selected: picked,
        onSelect: (id) => (picked = id),
      },
    );
    text.draw({ x: 0, y: 210, w: 600, h: 100 }, { lines, split: true });
  };
  f.paint();
  f.click("refit:gun");
  f.key("ArrowDown");
  f.key(" ");
  expect(picked).toBe("bay");
  expect(f.find("refit-focus").a11y?.valueText).toBe("removed Mk 1");
  // Side by side, the pair is one row.
  expect(f.find("log-focus").a11y).toMatchObject({
    label: "Removed: old. Added: new",
    position: { total: 1 },
  });
});

interface Trade {
  port: string;
  kind: string;
  month: string;
  value: number;
}
const trades: Trade[] = [
  { port: "Ceres", kind: "Ore", month: "May", value: 10 },
  { port: "Ceres", kind: "Ore", month: "June", value: 30 },
  { port: "Ceres", kind: "Fuel", month: "May", value: 5 },
  { port: "Vesta", kind: "Ore", month: "May", value: 100 },
];

test("a pivot totals records, not its own cells", () => {
  const { columns, total } = pivot(
    trades,
    [(t) => t.port, (t) => t.kind],
    (t) => t.month,
    ["May"],
  );
  expect(columns).toEqual(["May", "June"]);
  expect(total.children.map((n) => n.path.join())).toEqual(["Ceres", "Vesta"]);
  const ceres = total.children[0];
  expect(ceres.children.map((n) => n.path.at(-1))).toEqual(["Fuel", "Ore"]);
  expect(
    aggregate(
      ceres.items.map((t) => t.value),
      "average",
    ),
  ).toBe(15);
  expect(aggregate([], "sum")).toBeUndefined();
  expect(aggregate([], "count")).toBe(0);
});

test("pivot groups open and cells are reached by keyboard and mouse", () => {
  const f = kitFixture(700, 400);
  const opened: PivotCell<Trade>[] = [];
  const grid = createPivotGrid<Trade>(f.ui, "trade", {
    label: "Trade",
    expanded: "none",
    ...still,
  });
  f.ui.modal = true;
  f.ui.draw = () =>
    grid.draw(
      { x: 0, y: 0, w: 600, h: 300 },
      {
        data: trades,
        rows: [
          { label: "Port", of: (t) => t.port },
          { label: "Kind", of: (t) => t.kind },
        ],
        column: { label: "Month", of: (t) => t.month, order: ["May"] },
        measure: { label: "Value", of: (t) => t.value },
        onOpen: (cell) => opened.push(cell),
      },
    );
  f.paint();
  const rows = () => f.find("trade-cells").a11y?.position?.total;
  expect(rows()).toBe(3);
  f.key("Tab");
  f.key("ArrowRight");
  expect(rows()).toBe(5);
  f.key("ArrowRight");
  f.key("ArrowDown");
  f.key("Enter");
  expect(opened[0]).toMatchObject({
    path: ["Ceres", "Fuel"],
    column: "May",
    value: 5,
  });
  f.key("ArrowLeft");
  f.key("ArrowLeft");
  expect(grid.cursor.path).toEqual(["Ceres"]);
  f.key("ArrowLeft");
  expect(rows()).toBe(3);
  // The last row and column are totals.
  f.click("trade:2/2");
  expect(opened[1]).toMatchObject({ path: [], value: 145 });
});

test("milestones report progress and steps are pressed", () => {
  const f = kitFixture(700, 500);
  const pressed: string[] = [];
  let wide = 0,
    slim = 0;
  const milestones = [10, 12, 14, 16, 90].map((at) => ({
    id: `m${at}`,
    label: `Threshold ${at}`,
    at,
  }));
  const steps: QuestStep[] = [
    { id: "find", title: "Find the wreck", state: "done" },
    {
      id: "crates",
      title: "Recover crates",
      state: "active",
      count: { value: 3, of: 5 },
    },
  ];
  f.ui.modal = true;
  f.ui.draw = () => {
    const track = {
      label: "Standing",
      value: 13,
      max: 100,
      milestones,
      onPress: (m: { id: string }) => pressed.push(m.id),
    };
    wide = drawMilestones(
      f.ui,
      "wide",
      { x: 0, y: 0, w: 600, h: 0 },
      { ...track, milestones: [milestones[0], milestones[4]] },
    );
    slim = drawMilestones(f.ui, "slim", { x: 0, y: 120, w: 280, h: 0 }, track);
    drawQuestSteps(
      f.ui,
      "quest",
      { x: 320, y: 120, w: 280, h: 0 },
      { steps, onPress: (s) => pressed.push(s.id) },
    );
  };
  f.paint();
  expect(f.find("wide-track").a11y?.description).toBe("Next: Threshold 90");
  // Crowded labels become a list, one line each.
  expect(slim).toBeGreaterThan(wide + 80);
  f.click("slim-m14");
  f.click("quest-crates");
  f.key("Enter");
  expect(pressed).toEqual(["m14", "crates", "crates"]);
  expect(f.find("slim-m12").a11y?.valueText).toContain("reached");
  expect(f.find("slim-m14").a11y?.valueText).toContain("not reached");
});

function inspector() {
  const f = kitFixture(500, 500);
  const values = { name: "Wren", power: 5, lights: false, mode: "auto" };
  const set = (patch: Partial<typeof values>) => Object.assign(values, patch);
  const grid = createPropertyGrid(f.ui, "props", {
    label: "Thruster",
    ...still,
  });
  f.ui.modal = true;
  f.ui.draw = () => {
    const fields: PropertyField[] = [
      {
        id: "name",
        label: "Name",
        kind: "text",
        value: values.name,
        onChange: (name) => set({ name }),
      },
      {
        id: "power",
        label: "Power",
        kind: "number",
        value: values.power,
        min: 0,
        max: 10,
        step: 0.5,
        onChange: (power) => set({ power }),
        onReset: values.power === 5 ? undefined : () => set({ power: 5 }),
      },
      {
        id: "lights",
        label: "Lights",
        kind: "toggle",
        value: values.lights,
        onChange: (lights) => set({ lights }),
      },
    ];
    grid.draw(
      { x: 0, y: 0, w: 400, h: 400 },
      { groups: [{ id: "main", title: "Main", fields }] },
    );
  };
  f.paint();
  return { ...f, values, grid };
}

test("typed values apply on Enter or when the field is left", () => {
  const f = inspector();
  f.click("props-main-name");
  f.type("s");
  expect(f.values.name).toBe("Wren");
  f.key("Enter");
  expect(f.values.name).toBe("Wrens");
  f.type("x");
  f.click("props-main-lights");
  expect(f.values).toMatchObject({ name: "Wrensx", lights: true });
  f.click("props-main-name");
  f.type("y");
  f.key("Escape");
  f.click("props-main-lights");
  expect(f.values.name).toBe("Wrensx");
});

test("numbers step, stay in range and can be reset", () => {
  const f = inspector();
  f.click("props-main-power");
  f.key("ArrowUp");
  expect(f.values.power).toBe(5.5);
  f.key("ArrowUp", { shiftKey: true });
  expect(f.values.power).toBe(10);
  f.type("0");
  f.key("Enter");
  // 100 is refused, and stays in the field to be corrected.
  expect(f.values.power).toBe(10);
  expect(f.grid.editing).toBe("props-main-power");
  f.click("props-main-power-reset");
  expect(f.values.power).toBe(5);
  f.click("props-main");
  expect(f.has("props-main-power")).toBe(false);
});

test("a record pane resizes when wide and stacks when narrow", () => {
  for (const width of [800, 360]) {
    const f = kitFixture(width, 400);
    const pane = createRecordPane(f.ui, "pane", { label: "Crew list" });
    let open = false,
      listW = 0,
      detailW = 0;
    f.ui.modal = true;
    f.ui.draw = () => {
      listW = detailW = 0;
      pane.draw(
        { x: 0, y: 0, w: width, h: 380 },
        {
          open,
          onBack: () => {
            open = false;
          },
          list: (r) => {
            listW = r.w;
            f.ui.button("row", "Nova", { ...r, h: 30 }, () => {
              open = true;
            });
          },
          detail: (r) => (detailW = r.w),
        },
      );
    };
    f.paint();
    f.click("row");
    if (width === 800) {
      const before = listW;
      expect(detailW).toBeGreaterThan(200);
      f.drag("pane-divider", 60, 0);
      expect(listW).toBe(before + 60);
      f.ui.focus = "pane-divider";
      f.key("End");
      expect(detailW).toBe(260);
    } else {
      expect(listW).toBe(0);
      expect(detailW).toBe(360);
      f.click("pane-back");
      expect(listW).toBe(360);
    }
    vi.unstubAllGlobals();
  }
});

test("automatic layout points links onwards, even around a loop", () => {
  const box = (id: string) => ({ id, w: 100, h: 40 });
  const at = layerNodes(["a", "b", "c", "d", "alone"].map(box), [
    { from: "a", to: "b" },
    { from: "a", to: "c" },
    { from: "b", to: "d" },
    { from: "c", to: "d" },
    { from: "d", to: "a" },
  ]);
  const x = (id: string) => at.get(id)!.x;
  expect(x("a")).toBeLessThan(x("b"));
  expect(x("b")).toBe(x("c"));
  expect(x("d")).toBeGreaterThan(x("b"));
  // No two boxes overlap.
  const all = [...at.values()];
  for (const p of all)
    for (const q of all)
      if (p !== q)
        expect(Math.abs(p.x - q.x) >= 100 || Math.abs(p.y - q.y) >= 40).toBe(
          true,
        );
  expect(Math.min(...all.map((p) => p.y))).toBe(0);
});

function graph(movable = false) {
  const f = kitFixture(800, 500);
  let selected: string | undefined, positions: GraphPositions | undefined;
  const open = vi.fn();
  const nodes = ["reactor", "bus", "shield", "drive"].map((id) => ({
    id,
    title: id,
  }));
  const links = [
    ["reactor", "bus"],
    ["bus", "shield"],
    ["bus", "drive"],
  ].map(([from, to]) => ({
    id: `${from}-${to}`,
    from: { node: from },
    to: { node: to },
  }));
  const canvas = createNodeCanvas(f.ui, "graph", {
    label: "Power",
    ...still,
  });
  f.ui.modal = true;
  f.ui.draw = () =>
    canvas.draw(
      { x: 0, y: 0, w: 760, h: 400 },
      {
        nodes,
        links,
        selected,
        onSelect: (id) => (selected = id),
        onOpen: open,
        positions,
        onPositions: movable ? (next) => (positions = next) : undefined,
      },
    );
  f.paint();
  return {
    ...f,
    canvas,
    open,
    selected: () => selected,
    positions: () => positions,
  };
}

test("a flowing diagram does not repaint on every frame", () => {
  const f = kitFixture(800, 600);
  const canvas = createNodeCanvas(f.ui, "flow", {
    label: "Flow",
    reducedMotion: () => false,
  });
  const nodes = ["a", "b"].map((id) => ({ id, title: id }));
  const links = [
    { id: "ab", from: { node: "a" }, to: { node: "b" }, flowing: true },
  ];
  let paints = 0;
  f.ui.draw = () => {
    paints++;
    canvas.draw({ x: 0, y: 0, w: 760, h: 400 }, { nodes, links });
  };
  f.paint();
  paints = 0;
  // One second on a 125 Hz screen.
  for (let i = 0; i < 125; i++) {
    f.advance(8);
    f.ui.paint();
  }
  expect(paints).toBeGreaterThan(10);
  expect(paints).toBeLessThanOrEqual(20);
});

test("a diagram is selected and walked by keyboard and mouse", () => {
  const f = graph();
  f.click("graph:bus");
  expect(f.selected()).toBe("bus");
  f.key("ArrowRight");
  expect(["shield", "drive"]).toContain(f.canvas.cursor);
  f.key("ArrowLeft");
  f.key("ArrowLeft");
  expect(f.canvas.cursor).toBe("reactor");
  f.key("Enter");
  expect(f.open).toHaveBeenCalledOnce();
  expect(f.find("graph-nodes").a11y?.description).toContain("To bus");
  f.key("Escape");
  expect(f.selected()).toBeUndefined();
});

test("a diagram pans, zooms about the pointer and fits again", () => {
  const f = graph();
  const start = f.find("graph:bus").rect;
  f.drag("graph:bus", 40, 30);
  expect(f.find("graph:bus").rect).toMatchObject({
    x: start.x + 40,
    y: start.y + 30,
  });
  const { x, y } = f.find("graph:bus").rect;
  f.pointer("pointermove", x, y);
  f.wheel(x, y, -200);
  const after = f.find("graph:bus").rect;
  expect(after.w).toBeGreaterThan(start.w * 1.2);
  expect(after.x).toBeCloseTo(x, 0);
  f.click("graph-fit");
  expect(f.find("graph:bus").rect.x).toBeCloseTo(start.x, 0);
});

test("boxes move by dragging or Shift and arrows when allowed", () => {
  const f = graph(true);
  const before = f.find("graph:drive").rect;
  f.drag("graph:drive", 50, 20);
  expect(f.find("graph:drive").rect.x).toBeCloseTo(before.x + 50, 0);
  const x = f.positions()!.get("drive")!.x;
  f.key("ArrowRight", { shiftKey: true });
  expect(f.positions()!.get("drive")!.x).toBe(x + 16);
});

test("boxes painted by the caller open with one press and spread their belts", () => {
  for (const direction of ["right", "down"] as const) {
    const f = kitFixture(800, 600);
    const open = vi.fn(),
      mark = vi.fn();
    const drawn = new Map<string, { x: number; y: number }>();
    const canvas = createNodeCanvas(f.ui, "line", {
      label: "Line",
      direction,
      tools: false,
      margin: 10,
      ...still,
    });
    const line = { kind: "belt", state: "moving" } as const;
    f.ui.modal = true;
    f.ui.draw = () =>
      canvas.draw(
        { x: 0, y: 0, w: 400, h: 400 },
        {
          nodes: ["in", "a", "b"].map((id) => ({
            id,
            title: id,
            size: { w: 120, h: 80 },
          })),
          links: ["a", "b"].map((id) => ({
            id: `to-${id}`,
            from: { node: "in" },
            to: { node: id },
            line,
          })),
          openOnPress: true,
          onOpen: (n) => open(n.id),
          mark: (l, at) => {
            mark(l.id);
            drawn.set(l.id, at);
          },
          render: (_node, r) => {
            expect(r).toMatchObject({ w: 120, h: 80 });
          },
        },
      );
    f.paint();
    f.click("line:a");
    expect(open).toHaveBeenCalledExactlyOnceWith("a");
    expect(mark).toHaveBeenCalledWith("to-b");
    // Two belts leave one side at two places, not from the same point.
    const [a, b] = [drawn.get("to-a")!, drawn.get("to-b")!];
    const across = direction === "down" ? "x" : "y";
    expect(Math.abs(a[across] - b[across])).toBeGreaterThan(40);
    expect(canvas.clipped).toBe(false);
    canvas.zoom(2);
    f.paint();
    expect(canvas.clipped).toBe(true);
    expect(f.ui.hits.some((h) => h.label === "Zoom in")).toBe(false);
  }
});

test("a side chain can sit next to the box that uses it", () => {
  const nodes = ["a", "b", "c", "side"].map((id) => ({ id, w: 50, h: 40 }));
  const links = [
    { from: "a", to: "b" },
    { from: "b", to: "c" },
    { from: "side", to: "c" },
  ];
  const at = layerNodes(nodes, links, { late: true });
  expect(at.get("side")!.x).toBe(at.get("b")!.x);
});
