import { afterEach, expect, test, vi } from "vitest";
import {
  createWindowManager,
  type ManagedWindowSpec,
  type WindowManagerOptions,
} from "../../window-manager";
import { kitFixture } from "../test-fixture";
import { createWindowSwitcher, drawDock } from "./dock";
import type { SavedPlacement } from "./window-geometry";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const rect = { x: 200, y: 120, w: 300, h: 220 };
function desk(
  extra: Partial<ManagedWindowSpec> = {},
  options: WindowManagerOptions = {},
  w = 960,
) {
  const f = kitFixture(w, 640);
  const manager = createWindowManager(f.ui, {
    layout: "free",
    dockId: "dock",
    ...options,
  });
  const switcher = createWindowSwitcher(f.ui, "switch");
  const specs: ManagedWindowSpec[] = ["cargo", "maker", "notes"].map((id) => ({
    id,
    title: id,
    rect,
    draw: () => 50,
    ...(id === "cargo" ? extra : {}),
  }));
  let area = { x: 0, y: 0, w, h: 580 };
  f.ui.modal = true;
  f.ui.draw = () => {
    manager.draw(specs, { bounds: area });
    const items = manager.desktop!.items();
    drawDock(
      f.ui,
      "dock",
      { x: 0, y: 584, w, h: 50 },
      {
        items,
        activate: manager.desktop!.activate,
        menu: manager.desktop!.menu,
      },
    );
    switcher.draw({ items, choose: manager.focus, close: manager.close });
  };
  manager.open("cargo", rect);
  f.paint();
  return {
    ...f,
    manager,
    switcher,
    place: manager.desktop!,
    specs,
    win: (id = "cargo") => manager.stack.get(id)!.rect,
    area: (next: typeof area) => {
      area = next;
      f.paint();
    },
  };
}

test("the default manager has no desktop and keeps its own layout", () => {
  const f = kitFixture();
  const manager = createWindowManager(f.ui);
  expect(manager.desktop).toBeUndefined();
  f.ui.draw = () =>
    void manager.draw([{ id: "a", title: "A", rect, draw: () => 0 }]);
  manager.open("a", rect);
  f.paint();
  expect(
    f.ui.hits.map((h) => h.id).filter((h) => /size|minimise|maximise/.test(h)),
  ).toEqual([]);
});

test("a title drag moves, an edge drag resizes, and both stay inside", () => {
  const f = desk();
  expect(f.win()).toEqual(rect);
  f.drag("cargo-title", 100, 40);
  expect(f.win()).toEqual({ ...rect, x: 300, y: 160 });
  f.drag("cargo-size-se", 60, 30);
  expect(f.win()).toEqual({ x: 300, y: 160, w: 360, h: 250 });
  f.drag("cargo-size-w", 900, 0);
  expect(f.win().w).toBe(220);
  expect(f.win().x + f.win().w).toBe(660);
});

test("a drag to the side shows and takes half the workspace, and a drag out restores the size", () => {
  const f = desk();
  const t = f.find("cargo-title").rect;
  f.pointer("pointerdown", t.x + 20, t.y + 10);
  f.pointer("pointermove", 300, 300);
  f.pointer("pointermove", 4, 300);
  f.paint();
  expect(f.place.place("cargo")?.zone).toBeUndefined();
  f.pointer("pointerup", 4, 300);
  f.paint();
  expect(f.place.place("cargo")?.zone).toBe("left-half");
  expect(f.win().w).toBeGreaterThan(460);
  f.drag("cargo-title", 200, 100);
  expect(f.win().w).toBe(300);
});

test("maximise, restore and double press", () => {
  const f = desk();
  f.click("cargo-maximise");
  expect(f.win()).toEqual({ x: 8, y: 8, w: 944, h: 564 });
  f.click("cargo-maximise");
  expect(f.win()).toEqual(rect);
  f.click("cargo-title");
  f.click("cargo-title");
  expect(f.place.place("cargo")?.zone).toBe("full");
});

test("a minimised window leaves the desktop, keeps its state and returns from the dock", () => {
  const f = desk();
  f.manager.open("maker", rect);
  f.paint();
  f.click("maker-minimise");
  expect(f.has("maker-title")).toBe(false);
  expect(f.manager.top()?.id).toBe("cargo");
  // Escape closes what is in front, never something out of sight.
  f.manager.closeTop();
  expect(f.manager.isOpen("cargo")).toBe(false);
  expect(f.manager.closeTop()).toBe(false);
  expect(f.manager.isOpen("maker")).toBe(true);
  f.paint();
  f.click("dock-maker");
  expect(f.manager.isFocused("maker")).toBe(true);
  f.click("dock-maker");
  expect(f.place.isMinimised("maker")).toBe(true);
});

test("minimising from the keyboard moves focus to the dock", () => {
  const f = desk();
  f.ui.focus = "cargo-minimise";
  f.ui.keyboard = true;
  f.key("Enter");
  expect(f.ui.focus).toBe("dock-cargo");
  f.key("Enter");
  expect(f.place.isMinimised("cargo")).toBe(false);
});

test("gamepad directions leave a title instead of moving its window", () => {
  const f = desk();
  f.ui.inputModality = "gamepad";
  expect(
    f.find("cargo-title").key?.({
      key: "ArrowRight",
      code: "ArrowRight",
      repeat: false,
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
    }),
  ).toBe(false);
  expect(f.win()).toEqual(rect);
});

test("a smaller viewport moves windows in, and a larger one puts them back", () => {
  const f = desk();
  f.drag("cargo-title", 400, 100);
  const wide = { ...f.win() };
  f.area({ x: 0, y: 0, w: 600, h: 400 });
  expect(f.win().x + f.win().w).toBeLessThanOrEqual(592);
  f.area({ x: 0, y: 0, w: 960, h: 580 });
  expect(f.win()).toEqual(wide);
});

test("positions are saved, and a closed window reopens where it was", () => {
  const saved = new Map<string, SavedPlacement>();
  const f = desk(
    {},
    {
      placements: {
        read: (id) => saved.get(id),
        write: (id, p) => void saved.set(id, p),
      },
    },
  );
  f.drag("cargo-title", 50, 60);
  expect(saved.get("cargo")?.rect).toEqual({ ...rect, x: 250, y: 180 });
  f.click("cargo-close");
  f.manager.open("cargo", rect);
  f.paint();
  expect(f.win().x).toBe(250);
});

test("the title moves, resizes, snaps and opens its menu from the keyboard", () => {
  const f = desk();
  f.ui.focus = "cargo-title";
  f.ui.keyboard = true;
  f.key("ArrowRight");
  expect(f.win().x).toBe(216);
  f.key("ArrowDown", { shiftKey: true });
  expect(f.win().h).toBe(236);
  f.key("ArrowLeft", { ctrlKey: true });
  expect(f.place.place("cargo")?.zone).toBe("left-half");
  f.key("F10", { shiftKey: true });
  f.click("Minimise");
  expect(f.place.isMinimised("cargo")).toBe(true);
});

test("the layout picker snaps from the title bar", () => {
  const f = desk();
  f.click("cargo-layout");
  f.click("Right third");
  expect(f.place.place("cargo")?.zone).toBe("right-third");
  expect(f.ui.hasOverlay()).toBe(false);
});

test("unsaved and busy windows ask before they close", () => {
  const closed = vi.fn();
  const f = desk({ unsaved: "The list has changes.", onClose: closed });
  f.click("cargo-close");
  expect(f.manager.isOpen("cargo")).toBe(true);
  expect(f.ui.hasDialog()).toBe(true);
  f.click("dialog-cancel");
  expect(closed).not.toHaveBeenCalled();
  f.click("cargo-close");
  f.click("dialog-accept");
  expect(closed).toHaveBeenCalledTimes(1);
  expect(f.manager.isOpen("cargo")).toBe(false);
});

test("a pinned window is small, on top and does not count as the front window", () => {
  const f = desk({ pip: { w: 200, h: 140 } });
  f.manager.open("maker", { ...rect, x: 600, y: 380 });
  f.place.pin("cargo");
  f.paint();
  expect(f.win()).toMatchObject({ w: 200, h: 140, x: 752 });
  expect(f.manager.top()?.id).toBe("maker");
  expect(f.has("cargo-minimise")).toBe(false);
  f.click("cargo-unpin");
  expect(f.win()).toEqual(rect);
});

test("arranging shares the workspace and cascade gives titles back", () => {
  const f = desk();
  f.manager.open("maker", rect);
  f.manager.open("notes", rect);
  f.paint();
  f.place.arrange("columns");
  f.paint();
  const xs = ["notes", "maker", "cargo"].map((id) => f.win(id).x);
  expect(xs).toEqual([...xs].sort((a, b) => a - b));
  expect(new Set(xs).size).toBe(3);
  f.place.arrange("cascade");
  f.paint();
  expect(
    new Set(["notes", "maker", "cargo"].map((id) => f.win(id).y)).size,
  ).toBe(3);
});

test("window tabs, header actions and a fixed size", () => {
  let tab = "one";
  const act = vi.fn();
  const f = desk({
    resizable: false,
    headerActions: [
      { id: "help", label: "Help", icon: "info", onActivate: act },
    ],
    tabs: {
      items: [
        { id: "one", label: "One" },
        { id: "two", label: "Two" },
      ],
      value: "one",
      change: (v) => (tab = v),
    },
  });
  f.click("Two");
  f.click("help");
  expect([tab, act.mock.calls.length]).toEqual(["two", 1]);
  expect(f.has("cargo-maximise")).toBe(false);
  expect(f.has("cargo-size-se")).toBe(false);
});

test("the switcher walks windows with keys and closes one with Delete", () => {
  const f = desk();
  f.manager.open("maker", rect);
  f.paint();
  f.switcher.open();
  f.paint();
  expect(f.ui.focus).toBe("switch-cargo");
  f.key("Enter");
  expect(f.manager.isFocused("cargo")).toBe(true);
  expect(f.switcher.isOpen()).toBe(false);
  f.switcher.open();
  f.paint();
  f.key("Delete");
  expect(f.manager.isOpen("maker")).toBe(false);
});

test("on a phone one window fills the workspace, and a pull down puts it away", () => {
  const f = desk({}, {}, 390);
  expect(f.win().w).toBe(378);
  expect(f.has("cargo-size-se")).toBe(false);
  f.manager.open("maker", rect);
  f.paint();
  expect(f.has("cargo-title")).toBe(false);
  f.drag("maker-title", 0, 200);
  expect(f.place.isMinimised("maker")).toBe(true);
  expect(f.has("cargo-title")).toBe(true);
});
