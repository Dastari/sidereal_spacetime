import { expect, test } from "vitest";
import { fuzzyMatch, paletteRows } from "./command-palette";
import {
  closePanel,
  movePanel,
  paneDropEdge,
  type PaneNode,
  paneStacks,
  resizePanes,
} from "./panes";
import { placePopup } from "./place";
import { fitTabs } from "./tabs";
import { pageNumbers } from "./toolbar";
import {
  cascadeRect,
  createPlacementStore,
  edgeZone,
  fitRect,
  parsePlacement,
  resizeRect,
  SNAP_LAYOUTS,
  tileRects,
  zoneRect,
} from "./window-geometry";

const screen = { x: 0, y: 0, w: 800, h: 600 };
const inside = (r: { x: number; y: number; w: number; h: number }) =>
  r.x >= 0 && r.y >= 0 && r.x + r.w <= 800 && r.y + r.h <= 600;
const overlap = (a: typeof screen, b: typeof screen) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("a popup flips to the side with room and points at its anchor", () => {
  const size = { w: 200, h: 120 };
  const low = placePopup({ x: 300, y: 560, w: 80, h: 30 }, size, screen);
  expect(low.side).toBe("top");
  expect(low.rect.y + 120).toBeLessThanOrEqual(560);
  expect(low.arrow).toEqual({ x: 340, y: low.rect.y + 120 });
  const right = placePopup({ x: 700, y: 200, w: 80, h: 30 }, size, screen, {
    side: "right",
  });
  expect(right.side).toBe("left");
});

test("a popup shifts along its anchor and shrinks only when nothing fits", () => {
  const edge = placePopup(
    { x: 780, y: 100, w: 20, h: 20 },
    { w: 300, h: 80 },
    screen,
  );
  expect(inside(edge.rect)).toBe(true);
  expect(edge.rect.w).toBe(300);
  expect(edge.arrow.x).toBeLessThanOrEqual(edge.rect.x + 300 - 16);
  const huge = placePopup(
    { x: 10, y: 10, w: 20, h: 20 },
    { w: 2000, h: 2000 },
    screen,
  );
  expect(huge.rect).toEqual({ x: 8, y: 8, w: 784, h: 584 });
});

test("the selected tab always shows when tabs do not fit", () => {
  expect(fitTabs([80, 80], 0, 200, 40, 4).hidden).toEqual([]);
  const fit = fitTabs([80, 80, 80, 80], 3, 260, 40, 4);
  expect(fit.shown).toEqual([0, 3]);
  expect(fit.hidden).toEqual([1, 2]);
});

test("page numbers keep the ends and the neighbours of the current page", () => {
  expect(pageNumbers(1, 5, 7)).toEqual([1, 2, 3, 4, 5]);
  for (let page = 1; page <= 20; page++) {
    const list = pageNumbers(page, 20, 7);
    expect(list).toContain(page);
    expect(list[0]).toBe(1);
    expect(list.at(-1)).toBe(20);
    expect(list.length).toBeLessThanOrEqual(8);
    const numbers = list.filter((n) => n !== "gap");
    expect(numbers).toEqual([...new Set(numbers)].sort((a, b) => a - b));
  }
});

test("command search prefers word starts and names over small print", () => {
  expect(fuzzyMatch("zz", "Open star map")).toBeUndefined();
  expect(fuzzyMatch("osm", "Open star map")!.at).toEqual([0, 5, 10]);
  const run = () => {};
  const commands = [
    {
      id: "vent",
      label: "Vent heat",
      detail: "Uses the star tracker",
      group: "Ship",
      run,
    },
    { id: "map", label: "Open star map", group: "Travel", run },
  ];
  const rows = paletteRows(commands, "star", []);
  expect(rows[0]).toEqual({ group: "Travel" });
  expect(paletteRows(commands, "", ["map", "gone"])[0]).toEqual({
    group: "Recent",
  });
});

test("snap zones of one layout share the workspace without overlap", () => {
  for (const zones of SNAP_LAYOUTS) {
    const rects = zones.map((z) => zoneRect(z, screen));
    expect(rects.every(inside)).toBe(true);
    rects.forEach((a, i) =>
      rects.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)),
    );
  }
  expect(edgeZone(screen, 2, 300)).toBe("left-half");
  expect(edgeZone(screen, 798, 20)).toBe("top-right");
  expect(edgeZone(screen, 400, 3)).toBe("full");
  expect(edgeZone(screen, 400, 300)).toBeUndefined();
});

test("tiling gives every window its own space", () => {
  for (const how of ["columns", "rows", "grid", "focus"] as const)
    for (let n = 1; n <= 7; n++) {
      const rects = tileRects(n, screen, how);
      expect(rects).toHaveLength(n);
      expect(rects.every(inside)).toBe(true);
      rects.forEach((a, i) =>
        rects.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false)),
      );
    }
  expect(tileRects(0, screen)).toEqual([]);
});

test("resizing holds the opposite edge at both limits", () => {
  const r = { x: 200, y: 100, w: 300, h: 200 };
  const least = { w: 220, h: 140 };
  expect(resizeRect(r, "nw", 500, 500, least, screen)).toEqual({
    x: 280,
    y: 160,
    w: 220,
    h: 140,
  });
  expect(resizeRect(r, "nw", -900, -900, least, screen)).toEqual({
    x: 8,
    y: 8,
    w: 492,
    h: 292,
  });
  expect(resizeRect(r, "e", 50, 90, least, screen)).toEqual({ ...r, w: 350 });
});

test("cascaded and fitted windows stay on screen", () => {
  for (let i = 0; i < 30; i++)
    expect(inside(cascadeRect({ w: 500, h: 400 }, screen, i))).toBe(true);
  expect(cascadeRect({ w: 300, h: 200 }, screen, 1)).not.toEqual(
    cascadeRect({ w: 300, h: 200 }, screen, 0),
  );
  expect(fitRect({ x: 900, y: -50, w: 300, h: 200 }, screen)).toEqual({
    x: 492,
    y: 8,
    w: 300,
    h: 200,
  });
});

test("saved positions are checked before use, and storage may fail", () => {
  const rect = { x: 1, y: 2, w: 300, h: 200 };
  expect(parsePlacement({ rect, zone: "left-half" })).toEqual({
    rect,
    zone: "left-half",
  });
  expect(parsePlacement({ rect, zone: "toString" })?.zone).toBeUndefined();
  expect(parsePlacement({ rect: { ...rect, w: NaN } })).toBeUndefined();
  expect(parsePlacement(null)).toBeUndefined();
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
  createPlacementStore(storage, "w").write("cargo", { rect });
  expect(createPlacementStore(storage, "w").read("cargo")?.rect).toEqual(rect);
  expect(
    createPlacementStore(storage, "w").read("constructor"),
  ).toBeUndefined();
  const broken = createPlacementStore(
    {
      getItem: () => "{nonsense",
      setItem: () => {
        throw new Error("full");
      },
    },
    "w",
  );
  broken.write("cargo", { rect });
  expect(broken.read("cargo")?.rect).toEqual(rect);
});

const layout: PaneNode = {
  id: "root",
  split: "row",
  sizes: [1, 1],
  children: [
    { id: "a", panels: ["parts", "layers"], active: "parts" },
    { id: "b", panels: ["plan"], active: "plan" },
  ],
};
test("moving a panel makes, fills and removes stacks", () => {
  const beside = movePanel(layout, "layers", "b", "bottom");
  expect(paneStacks(beside).map((s) => s.panels)).toEqual([
    ["parts"],
    ["plan"],
    ["layers"],
  ]);
  const merged = movePanel(layout, "plan", "a", "centre");
  expect(paneStacks(merged)).toEqual([
    { id: "a", panels: ["parts", "layers", "plan"], active: "plan" },
  ]);
  expect(movePanel(layout, "plan", "b", "left")).toBe(layout);
  const ids = paneStacks(movePanel(beside, "parts", "b", "left")).map(
    (s) => s.id,
  );
  expect(new Set(ids).size).toBe(ids.length);
});
test("the last panel cannot be closed, and bars respect a minimum", () => {
  const one = closePanel(closePanel(layout, "parts"), "layers");
  expect(paneStacks(one).map((s) => s.panels)).toEqual([["plan"]]);
  expect(paneStacks(closePanel(one, "plan"))).toHaveLength(1);
  const wide = resizePanes(layout, "root", 0, 5, 0.1);
  expect(
    "sizes" in wide && wide.sizes[1] / (wide.sizes[0] + wide.sizes[1]),
  ).toBeCloseTo(0.1);
  expect(paneDropEdge(screen, 400, 300)).toBe("centre");
  expect(paneDropEdge(screen, 780, 300)).toBe("right");
});
