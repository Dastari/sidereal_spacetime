import { test, expect, vi } from "vitest";
import type { CanvasUI } from "./toolkit";
import { createShipSystemsWindow, type ShipSystemsState } from "./ship-systems";
test("inspect a mount across updates, page by identity and clear on a ship change", () => {
  const actions = { power: vi.fn(), inspect: vi.fn(), close: vi.fn() };
  const state: ShipSystemsState = {
    name: "Ship",
    status: "",
    ready: true,
    canInspect: true,
    pending: "",
    error: "",
    engines: [],
    budget: [],
    issues: [],
    directoryKey: "ship1",
    directory: Array.from({ length: 7 }, (_, i) => ({
      id: "m" + i,
      name: "Engine " + i,
      group: "Mounts",
      status: "reading " + i,
      links: [],
      ports: [],
      details: [],
    })),
  };
  const view = createShipSystemsWindow(() => state, actions);
  const buttons = new Map<string, () => void>();
  const labels: string[] = [];
  const ui = {
    width: 1024,
    height: 768,
    windowFrame() {},
    scrollRegion(_: unknown, f: () => void) {
      f();
    },
    button(
      id: string,
      _: string,
      _rect: unknown,
      fn: () => void,
      opts: { disabled?: boolean },
    ) {
      if (!opts.disabled) buttons.set(id, fn);
    },
    text(t: string) {
      labels.push(t);
    },
  } as unknown as CanvasUI;
  function draw() {
    labels.length = 0;
    buttons.clear();
    view.draw(ui);
  }
  draw();
  buttons.get("systems-tab-Mounts")!();
  draw();
  expect(buttons.has("systems-prev")).toBe(false);
  buttons.get("systems-next")!();
  draw();
  expect(labels).toContain("reading 5");
  buttons.get("systems-entry-m6")!();
  state.directory = [...state.directory!].reverse();
  draw();
  expect(labels).toContain("reading 6");
  state.directoryKey = "ship2";
  draw();
  expect(buttons.has("systems-design-open")).toBe(true);
  expect(labels).not.toContain("reading 6");
  expect(actions.power).not.toHaveBeenCalled();
});
