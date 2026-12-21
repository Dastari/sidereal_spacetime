import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import {
  createDataTable,
  type CellEdit,
  type DataTableProps,
} from "./data-table";
import { cargoLots, type CargoLot } from "./fixtures";
import { drawPagination } from "./pagination";
import type { Selection } from "./selection";
import {
  columnTotal,
  describeFilter,
  filterRows,
  pageNumbers,
  placeColumns,
  reorderColumns,
  sortRows,
  tableLines,
  tableText,
  type TableColumn,
  type TableState,
} from "./table-model";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const columns: TableColumn<CargoLot>[] = [
  {
    id: "name",
    title: "Item",
    value: (l) => l.name,
    width: 160,
    edit: { kind: "text", max: 20 },
    filter: "text",
  },
  {
    id: "kind",
    title: "Kind",
    value: (l) => l.kind,
    width: 110,
    filter: "choice",
    groupable: true,
    edit: {
      kind: "select",
      options: [
        { value: "Ore", label: "Ore" },
        { value: "Fuel", label: "Fuel" },
      ],
    },
  },
  {
    id: "units",
    title: "Units",
    value: (l) => l.units,
    width: 90,
    filter: "number",
    total: "sum",
    edit: { kind: "number", min: 0, max: 500 },
  },
  { id: "bay", title: "Bay", value: (l) => l.bay, width: 80 },
  {
    id: "sealed",
    title: "Sealed",
    value: (l) => l.sealed,
    width: 80,
    edit: { kind: "toggle" },
  },
];

test("rows sort by several columns and keep missing values last", () => {
  type R = { a: number | undefined; b: string };
  const cols: TableColumn<R>[] = [
    { id: "a", title: "A", value: (r) => r.a },
    { id: "b", title: "B", value: (r) => r.b },
  ];
  const rows: R[] = [
    { a: 2, b: "Bay 10" },
    { a: undefined, b: "x" },
    { a: 2, b: "Bay 9" },
    { a: 1, b: "y" },
  ];
  const by = (descending: boolean) =>
    sortRows(rows, cols, [
      { column: "a", descending },
      { column: "b", descending: false },
    ]).map((r) => r.b);
  expect(by(false)).toEqual(["y", "Bay 9", "Bay 10", "x"]);
  expect(by(true)).toEqual(["Bay 9", "Bay 10", "y", "x"]);
  expect(sortRows(rows, cols, [])).toBe(rows);
});

test("search and filters combine", () => {
  const rows = cargoLots(500);
  const found = filterRows(rows, columns, "ore", [
    { field: "units", min: 100, max: 200 },
    { field: "kind", any: ["Ore"] },
  ]);
  expect(found.length).toBeGreaterThan(0);
  for (const r of found) {
    expect(r.kind).toBe("Ore");
    expect(r.units >= 100 && r.units <= 200).toBe(true);
  }
  expect(filterRows(rows, columns, " ", [{ field: "kind", any: [] }])).toBe(
    rows,
  );
  const field = {
    id: "mass",
    label: "Mass",
    kind: "number" as const,
    unit: "t",
  };
  expect(describeFilter(field, { field: "mass", min: 3 })).toBe(
    "Mass: at least 3 t",
  );
});

test("lines hold groups, rows and open details", () => {
  const rows = cargoLots(40);
  const lines = tableLines(rows, (r) => r.id, {
    group: columns[1],
    collapsed: new Set(["Ore"]),
    expanded: new Set([rows.find((r) => r.kind === "Fuel")!.id]),
    canExpand: () => true,
  });
  const ore = lines.findIndex((l) => l.kind === "group" && l.label === "Ore");
  expect(lines[ore + 1]?.kind).not.toBe("row");
  expect(lines.filter((l) => l.kind === "detail")).toHaveLength(1);
  expect(columnTotal(columns[2], rows)).toBe(
    rows.reduce((n, r) => n + r.units, 0).toLocaleString("en-AU"),
  );
});

test("columns fill the width, pin, hide and reorder", () => {
  const state = { order: [], hidden: [], pins: {}, widths: {} };
  const wide = placeColumns(columns, state, 1000, 36);
  expect(wide.total).toBe(1000);
  expect(wide.columns[0].w).toBe(160 + 1000 - 36 - 520);
  const pinned = placeColumns(
    columns,
    { ...state, pins: { bay: "start", name: "end" }, hidden: ["sealed"] },
    440,
  );
  expect(pinned.columns.map((c) => c.column.id)).toEqual([
    "bay",
    "kind",
    "units",
    "name",
  ]);
  expect([pinned.start, pinned.end]).toEqual([80, 160]);
  // A narrow table gives up pinning instead of leaving no room to scroll.
  const narrow = placeColumns(
    columns,
    { ...state, pins: { name: "start" } },
    240,
  );
  expect(narrow.start).toBe(0);
  expect(reorderColumns(["a", "b", "c"], "a", "c", true)).toEqual([
    "b",
    "c",
    "a",
  ]);
  expect(reorderColumns(["a", "b", "c"], "c", "a", false)).toEqual([
    "c",
    "a",
    "b",
  ]);
});

test("copied text is tab separated", () => {
  const [row] = cargoLots(1);
  expect(tableText(columns.slice(0, 2), [row])).toBe(
    `Item\tKind\n${row.name}\t${row.kind}`,
  );
});

test("page numbers keep the ends and the current page", () => {
  expect(pageNumbers(1, 5, 7)).toEqual([1, 2, 3, 4, 5]);
  for (const slots of [5, 7, 9])
    for (let page = 1; page <= 30; page++) {
      const shown = pageNumbers(page, 30, slots);
      expect(shown).toHaveLength(slots);
      expect(shown).toContain(page);
      expect([shown[0], shown.at(-1)]).toEqual([1, 30]);
      const numbers = shown.filter((n) => n !== undefined);
      expect(numbers).toEqual([...new Set(numbers)].sort((a, b) => a - b));
    }
});

function tableFixture(
  extra: Partial<DataTableProps<CargoLot>> = {},
  setup: { width?: number; rows?: number; state?: Partial<TableState> } = {},
) {
  const f = kitFixture(1000, 700);
  let rows = cargoLots(setup.rows ?? 200);
  const state = {
    selected: new Set<string>() as Selection,
    edits: [] as CellEdit<CargoLot>[],
    opened: [] as string[],
  };
  const table = createDataTable<CargoLot>(f.ui, "cargo", {
    label: "Cargo",
    columns,
    keyOf: (l) => l.id,
    state: setup.state,
    reducedMotion: () => true,
  });
  f.ui.modal = true;
  f.ui.draw = () =>
    table.draw(
      { x: 10, y: 10, w: setup.width ?? 700, h: 500 },
      {
        rows,
        mode: "check",
        selected: state.selected,
        onSelect: (next) => (state.selected = next),
        onActivate: (l) => state.opened.push(l.id),
        onEdit: (edit) => {
          state.edits.push(edit);
          rows = rows.map((r) =>
            r.id === edit.key ? { ...r, [edit.column]: edit.value } : r,
          );
        },
        ...extra,
      },
    );
  f.paint();
  const visible = () =>
    f.ui.hits
      .filter((h) => /^cargo:L-\d+$/.test(h.id))
      .map((h) => h.id.slice(6));
  return { ...f, table, state, visible, rows: () => rows };
}

test("heading presses sort, then reverse, then restore the order", () => {
  const f = tableFixture();
  f.click("cargo-head-units");
  const first = () => f.table.rows()[0].units;
  const low = Math.min(...f.rows().map((r) => r.units));
  const high = Math.max(...f.rows().map((r) => r.units));
  expect(first()).toBe(low);
  f.click("cargo-head-units");
  expect(first()).toBe(high);
  f.click("cargo-head-units");
  expect(f.table.rows()).toBe(f.rows());
  f.click("cargo-head-kind");
  const { x, y } = f.find("cargo-head-units").rect;
  f.pointer("pointerdown", x + 20, y + 9, { shiftKey: true });
  f.pointer("pointerup", x + 20, y + 9, { shiftKey: true });
  expect(f.table.state.sort.map((s) => s.column)).toEqual(["kind", "units"]);
});

test("columns resize, reorder by dragging, hide and pin from the menu", () => {
  const f = tableFixture();
  const width = f.find("cargo-head-kind").rect.w;
  f.drag("cargo-size-kind", 40, 0);
  expect(f.find("cargo-head-kind").rect.w).toBe(width + 40);
  f.drag("cargo-head-kind", 190, 0);
  expect(f.table.state.order.slice(0, 3)).toEqual(["name", "units", "kind"]);
  f.pointer("pointermove", f.find("cargo-head-bay").rect.x + 9, 70);
  f.paint();
  f.click("cargo-column-bay");
  f.click("Hide column");
  expect(f.has("cargo-head-bay")).toBe(false);
  f.click("cargo-view");
  f.click("Bay");
  f.key("Escape");
  expect(f.has("cargo-head-bay")).toBe(true);
  const head = f.find("cargo-head-bay").rect;
  f.pointer("pointerdown", head.x + 9, head.y + 9, { button: 2 });
  f.paint();
  f.click("Pin to the start");
  expect(f.table.state.pins.bay).toBe("start");
  expect(f.find("cargo-head-bay").rect.x).toBeLessThan(
    f.find("cargo-head-name").rect.x,
  );
});

test("rows select by check box, range and all at once", () => {
  const f = tableFixture();
  f.click("cargo:L-00002/check");
  const { x, y } = f.find("cargo:L-00005/check").rect;
  f.pointer("pointerdown", x + 5, y + 5, { shiftKey: true });
  f.pointer("pointerup", x + 5, y + 5, { shiftKey: true });
  f.paint();
  expect([...f.state.selected]).toEqual([
    "L-00002",
    "L-00003",
    "L-00004",
    "L-00005",
  ]);
  f.click("cargo-all");
  expect(f.state.selected.size).toBe(200);
  f.click("cargo-all");
  expect(f.state.selected.size).toBe(0);
});

test("the keyboard moves by cell and edits in place", () => {
  const f = tableFixture();
  f.click("cargo:L-00001");
  f.key("Home");
  f.key("ArrowRight");
  f.key("ArrowRight");
  f.key("ArrowDown");
  expect(f.table.cursor).toEqual({ row: "L-00002", column: "units" });
  f.key("Enter");
  expect(f.ui.focus).toBe("cargo-editor");
  for (let i = 0; i < 4; i++) f.key("Backspace");
  f.type("900");
  f.key("Enter");
  // Out of range: the editor stays open and nothing is saved.
  expect(f.ui.focus).toBe("cargo-editor");
  expect(f.state.edits).toEqual([]);
  f.key("Escape");
  expect(f.ui.focus).toBe("cargo-cells");
  f.key("4");
  f.key("2");
  f.key("Enter");
  expect(f.state.edits).toMatchObject([
    { key: "L-00002", column: "units", value: 42 },
  ]);
  expect(f.table.cursor.row).toBe("L-00003");
  // A toggle flips at once; Tab continues to the next text or number cell.
  f.key("End");
  f.key("Enter");
  expect(f.state.edits.at(-1)).toMatchObject({ column: "sealed" });
  f.key("Home");
  f.key("F2");
  f.key("Tab");
  expect(f.table.cursor.column).toBe("units");
  expect(f.ui.focus).toBe("cargo-editor");
});

test("a choice cell opens a menu", () => {
  const f = tableFixture();
  f.click("cargo:L-00001");
  f.key("Home");
  f.key("ArrowRight");
  f.key("Enter");
  f.click("Fuel");
  expect(f.state.edits.at(-1)).toMatchObject({ column: "kind", value: "Fuel" });
});

test("a refused save shows why and keeps the old value", async () => {
  let refuse = (_: Error) => {};
  const f = tableFixture({
    onEdit: () =>
      new Promise((_, reject) => {
        refuse = reject;
      }),
  });
  f.click("cargo:L-00001");
  f.key("Home");
  f.key("End");
  f.key("ArrowLeft");
  f.key("ArrowLeft");
  f.key("7");
  f.key("Enter");
  f.key("ArrowUp");
  // Editing again waits for the pending save.
  f.key("Enter");
  expect(f.ui.focus).toBe("cargo-cells");
  refuse(new Error("Hold is locked"));
  await Promise.resolve();
  await Promise.resolve();
  f.paint();
  const text = vi.spyOn(f.ui, "text");
  f.paint();
  expect(text.mock.calls.some(([t]) => t === "Hold is locked")).toBe(true);
});

test("filters add from the menu, show as chips and clear", () => {
  const f = tableFixture();
  f.click("cargo-filter-add");
  f.click("Kind");
  f.click("Fuel");
  f.key("Escape");
  expect(f.table.rows().every((r) => r.kind === "Fuel")).toBe(true);
  expect(f.has("cargo-filter-chip-kind")).toBe(true);
  f.click("cargo-filter-query");
  f.type("zzz");
  expect(f.visible()).toEqual([]);
  f.click("Clear search");
  expect(f.visible().length).toBeGreaterThan(3);
  f.click("cargo-filter-chip-kind-remove");
  expect(f.table.rows()).toHaveLength(200);
});

test("groups fold and details open under a row", () => {
  const drawn: string[] = [];
  const f = tableFixture(
    {
      detail: { height: () => 80, draw: (l) => void drawn.push(l.id) },
    },
    { state: { groupBy: "kind" } },
  );
  const ammunition = f.find("cargo:group Ammunition");
  const before = f.visible().length;
  f.click(ammunition.id);
  expect(f.table.state.collapsed).toEqual(["Ammunition"]);
  expect(f.visible().length).toBeGreaterThan(0);
  f.key("ArrowRight");
  expect(f.visible().length).toBe(before);
  const [row] = f.visible();
  f.click(`cargo:${row}/expand`);
  expect(drawn).toContain(row);
});

test("pages split the rows, and narrow tables become cards", () => {
  const f = tableFixture({ pageSize: 25 });
  f.click("cargo-pages-next");
  expect(f.table.state.page).toBe(2);
  expect(f.visible()[0]).toBe("L-00026");
  const cards = tableFixture({}, { width: 340 });
  expect(cards.has("cargo-head-name")).toBe(false);
  const [first, second] = cards.visible();
  expect(cards.find(`cargo:${first}`).rect.h).toBeGreaterThan(80);
  cards.click(`cargo:${first}`);
  cards.key("ArrowDown");
  expect(cards.table.cursor.row).toBe(second);
  cards.click(`cargo:${second}/edit-units`);
  expect(cards.ui.focus).toBe("cargo-editor");
});

test("10,000 rows sort, scroll and repaint without drawing them all", () => {
  const f = tableFixture({}, { rows: 10_000 });
  const text = vi.spyOn(f.ui, "text");
  f.paint();
  expect(text.mock.calls.length / 3).toBeLessThan(140);
  f.wheel(200, 300, 1e6);
  expect(f.visible().at(-1)).toBe("L-10000");
  f.key("Tab");
  expect(f.visible().length).toBeLessThan(16);
});

test("pagination folds and works from the keyboard", () => {
  const f = kitFixture(900, 200);
  let page = 3,
    w = 600;
  f.ui.modal = true;
  f.ui.draw = () =>
    drawPagination(
      f.ui,
      "p",
      { x: 0, y: 0, w, h: 40 },
      {
        page,
        pages: 40,
        total: 1000,
        pageSize: 25,
        onPage: (n) => (page = n),
      },
    );
  f.paint();
  f.click("p-page-4");
  expect(page).toBe(4);
  f.key("ArrowRight");
  f.key("End");
  expect(page).toBe(40);
  expect(f.find("p-next").disabled).toBe(true);
  w = 200;
  f.paint();
  expect(f.has("p-page-40")).toBe(false);
  f.click("p-previous");
  expect(page).toBe(39);
});
