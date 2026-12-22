import { afterEach, describe, expect, it, vi } from "vitest";
import { mount } from "./test-mount";
import {
  type ChoiceNode,
  createCascader,
  createTransferList,
  createTreeSelect,
  flattenTree,
  leavesOf,
  pathTo,
} from "./trees";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const field = { x: 20, y: 20, w: 240, h: 38 };
const nodes: readonly ChoiceNode[] = [
  {
    value: "deck",
    label: "Main deck",
    children: [
      {
        value: "eng",
        label: "Engineering",
        children: [
          { value: "core", label: "Reactor core" },
          { value: "pump", label: "Coolant pump" },
          { value: "old", label: "Old pump", disabled: true },
        ],
      },
      { value: "helm", label: "Helm" },
    ],
  },
  { value: "hull", label: "Outer hull" },
];

describe("tree data", () => {
  it("finds paths and the leaves that can be chosen", () => {
    expect(pathTo(nodes, "pump")?.map((n) => n.value)).toEqual([
      "deck",
      "eng",
      "pump",
    ]);
    expect(pathTo(nodes, "none")).toBeUndefined();
    expect(leavesOf(nodes[0])).toEqual(["core", "pump", "helm"]);
  });
  it("shows open branches, and a search opens the way to a match", () => {
    const values = (open: string[], query = "") =>
      flattenTree(nodes, new Set(open), query).map((r) => r.value);
    expect(values([])).toEqual(["deck", "hull"]);
    expect(values(["deck"])).toEqual(["deck", "eng", "helm", "hull"]);
    expect(values([], "reactor")).toEqual(["deck", "eng", "core"]);
    // A matching branch keeps everything under it.
    expect(values([], "engineering")).toEqual([
      "deck",
      "eng",
      "core",
      "pump",
      "old",
    ]);
  });
  it("marks a branch as mixed until every leaf is chosen", () => {
    const mark = (chosen: string[]) =>
      flattenTree(nodes, new Set(), "", new Set(chosen))[0].mark;
    expect(mark([])).toBe(false);
    expect(mark(["core"])).toBe("mixed");
    expect(mark(["core", "pump", "helm"])).toBe(true);
  });
});

describe("tree select", () => {
  it("opens branches with Right and chooses a leaf with Enter", () => {
    let value: string | null = null;
    const f = mount((ui) => {
      const tree = createTreeSelect(ui, "t");
      return () =>
        tree.draw(field, {
          label: "Device",
          nodes,
          value,
          change: (v) => (value = v),
        });
    });
    f.click("t");
    expect(f.ui.focus).toBe("t-list");
    f.key("ArrowRight");
    f.key("ArrowDown");
    f.key("ArrowRight");
    f.key("ArrowDown");
    expect(value).toBeNull();
    f.key("Enter");
    expect(value).toBe("core");
    expect(f.ui.hasOverlay()).toBe(false);
    // Reopening shows the chosen leaf inside its branches.
    f.click("t");
    expect(f.has("t-list-row-core")).toBe(true);
    f.key("ArrowLeft");
    f.key("ArrowLeft");
    expect(f.has("t-list-row-core")).toBe(false);
  });
  it("ticks every leaf of a branch and clears them again", () => {
    let value: string[] = ["hull"];
    const f = mount((ui) => {
      const tree = createTreeSelect(ui, "t");
      return () =>
        tree.draw(field, {
          label: "Devices",
          nodes,
          multiple: true,
          expanded: ["deck"],
          value,
          change: (v) => (value = v),
        });
    });
    f.click("t");
    f.click("t-list-row-eng");
    expect(value).toEqual(["hull", "core", "pump"]);
    expect(f.ui.hasOverlay()).toBe(true);
    f.click("t-list-row-eng");
    expect(value).toEqual(["hull"]);
    // The arrow opens a branch without ticking it.
    const row = f.find("t-list-row-eng").rect;
    f.clickAt(row.x + 28, row.y + 10);
    expect(f.has("t-list-row-core")).toBe(true);
    expect(value).toEqual(["hull"]);
  });
});

describe("cascader", () => {
  const setup = (screenW: number) => {
    const s = { value: null as string | null, path: "" };
    const f = mount(
      (ui) => {
        const box = createCascader(ui, "c");
        return () =>
          box.draw(field, {
            label: "Place",
            nodes,
            value: s.value,
            change: (v, path) => {
              s.value = v;
              s.path = path.map((n) => n.value).join("/");
            },
          });
      },
      { screenW },
    );
    return { f, s };
  };
  it("moves between columns with the arrow keys", () => {
    const { f, s } = setup(960);
    f.click("c");
    f.key("ArrowRight");
    expect(f.ui.focus).toBe("c-col-1");
    f.key("ArrowRight");
    expect(f.ui.focus).toBe("c-col-2");
    f.key("ArrowLeft");
    expect(f.ui.focus).toBe("c-col-1");
    f.key("ArrowDown");
    f.key("Enter");
    expect(s).toEqual({ value: "helm", path: "deck/helm" });
  });
  it("shows one column and a way back on a narrow screen", () => {
    const { f, s } = setup(320);
    f.click("c");
    f.click("c-col-0-row-deck");
    expect(f.has("c-col-0")).toBe(false);
    f.click("c-back");
    expect(f.has("c-col-0")).toBe(true);
    f.click("c-col-0-row-hull");
    expect(s.value).toBe("hull");
  });
});

describe("transfer list", () => {
  const options = ["a", "b", "c", "d"].map((value) => ({
    value,
    label: `Item ${value}`,
    disabled: value === "d",
  }));
  const setup = (limit?: number, disabled = false) => {
    const s = { value: ["c"] };
    const f = mount(
      (ui) => {
        const list = createTransferList(ui, "x");
        return (r) =>
          list.draw(r, {
            label: "Loadout",
            titles: ["Storage", "Fitted"],
            options,
            value: s.value,
            limit,
            disabled,
            change: (v) => (s.value = v),
          });
      },
      { w: 700, h: 400 },
    );
    return { f, s };
  };
  it("moves ticked rows both ways and leaves locked ones", () => {
    const { f, s } = setup();
    expect(f.find("x-add").disabled).toBe(true);
    f.click("x-from-row-b");
    f.click("x-add");
    expect(s.value).toEqual(["c", "b"]);
    f.click("x-add-all");
    expect(s.value).toEqual(["c", "b", "a"]);
    f.click("x-remove-all");
    expect(s.value).toEqual([]);
  });
  it("moves the highlighted row with Right and Left", () => {
    const { f, s } = setup();
    f.focus("x-from");
    f.key("ArrowRight");
    expect(s.value).toEqual(["c", "a"]);
    f.focus("x-to");
    f.key("ArrowLeft");
    expect(s.value).toEqual(["a"]);
  });
  it("stops at the limit and does nothing while disabled", () => {
    const { f, s } = setup(2);
    f.click("x-add-all");
    expect(s.value).toEqual(["c", "a"]);
    expect(f.find("x-add-all").disabled).toBe(true);
    const off = setup(undefined, true);
    off.f.focus("x-from");
    off.f.key("ArrowRight");
    expect(off.s.value).toEqual(["c"]);
  });
  it("moves only what the search shows", () => {
    const { f, s } = setup();
    f.click("x-from-search");
    f.type("item b");
    f.click("x-add-all");
    expect(s.value).toEqual(["c", "b"]);
  });
});
