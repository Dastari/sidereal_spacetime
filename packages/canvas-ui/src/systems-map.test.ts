import { test, expect, vi } from "vitest";
import {
  createSystemsMapView,
  mapLines,
  mapProjection,
  type SystemsMap,
} from "./systems-map";
import type { CanvasUI } from "./toolkit";
import type { ShipSystemsState } from "./ship-systems";
const base = { from: "a", to: "b", points: [] };
const map: SystemsMap = {
  locations: new Map([
    ["a", [0, 0]],
    ["b", [0, 0]],
  ]),
  thermal: new Map(),
  hulls: [],
  walls: [],
  skipped: 0,
  planned: [{ ...base, channel: "fuel" }],
  installed: [
    { ...base, channel: "fluid" },
    { ...base, channel: "signal" },
    { ...base, channel: "power" },
  ],
};
test("only display rated heat, keep common fluid distinct from proposed fuel or coolant", () => {
  expect(mapLines(map, "Plan", "fuel").map((l) => l.channel)).toEqual(["fuel"]);
  expect(mapLines(map, "Plan", "coolant")).toEqual([]);
  for (const key of ["fuel", "coolant"])
    expect(mapLines(map, "Installed", key).map((l) => l.channel)).toEqual([
      "fluid",
    ]);
  expect(mapLines(map, "Installed", "data")[0].channel).toBe("signal");
  expect(mapLines(map, "Heat", "power")).toEqual([]);
  const { point } = mapProjection({ x: 10, y: 20, w: 200, h: 300 }, map);
  expect(point([0, 0])).toEqual([110, 170]);
  expect(point([0, 1])[1]).toBeLessThan(170);
});
test("hover previews both ways, click pins a selection, follow a link and operate only in installed mode", () => {
  const view = createSystemsMapView();
  const buttons = new Map<
    string,
    { run: () => void; active: boolean; x: number; y: number }
  >();
  const noop = () => {};
  const ui = {
    width: 1150,
    height: 750,
    hover: "",
    ctx: new Proxy({}, { get: () => noop }),
    panel: noop,
    windowFrame: noop,
    scrollRegion(_: unknown, fn: () => void) {
      fn();
    },
    text: noop,
    button(
      id: string,
      _label: string,
      r: { x: number; y: number },
      run: () => void,
      opts?: { selected: boolean },
    ) {
      buttons.set(id, { ...r, run, active: !!opts?.selected });
    },
    listButton(
      id: string,
      _label: string,
      _hint: string,
      r: { x: number; y: number },
      run: () => void,
      active: boolean,
    ) {
      buttons.set(id, { ...r, run, active });
    },
  };
  const rows = ["a", "b"].map((id) => ({
    id,
    name: id,
    group: "Logic" as const,
    status: "idle",
    details: [],
    ports: [],
    links: [],
    buttonId: id === "b" ? "local" : undefined,
  }));
  const press = vi.fn();
  const draw = () => {
    buttons.clear();
    view.draw(
      ui as unknown as CanvasUI,
      { name: "Ship" } as ShipSystemsState,
      map,
      rows,
      noop,
      press,
      noop,
    );
  };
  ui.hover = "node-b";
  draw();
  expect(buttons.get("row-b")?.active).toBe(true);
  expect(buttons.has("local-panel-local")).toBe(false);
  expect(buttons.get("node-a")?.x).not.toEqual(buttons.get("node-b")?.x);
  ui.hover = "row-b";
  draw();
  expect(buttons.get("node-b")?.active).toBe(true);
  buttons.get("trace-a-0-b")!.run();
  ui.hover = "";
  draw();
  buttons.get("local-panel-local")!.run();
  expect(press).toHaveBeenCalledWith("local");
  buttons.get("map-Plan")!.run();
  draw();
  expect(buttons.has("local-panel-local")).toBe(false);
  buttons.get("node-a")!.run();
  draw();
  expect(buttons.get("row-a")?.active).toBe(true);
});
