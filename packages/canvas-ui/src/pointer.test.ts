import { afterEach, expect, test, vi } from "vitest";
vi.mock("@babylonjs/core/Materials/Textures/dynamicTexture", () => ({
  DynamicTexture: class {
    getContext() {
      return {};
    }
    update() {}
  },
}));
vi.mock("@babylonjs/core/Layers/layer", () => ({
  Layer: class {
    onBeforeRenderObservable = { add() {} };
    onAfterRenderObservable = { add() {} };
    dispose() {}
  },
}));
import { CanvasUI } from "./toolkit";
import { sceneSurface } from "./scene-surface";
import { COMBAT_CURSOR } from "./combat-cursor";
import { cursorValue, gameCursors } from "./cursors";
afterEach(() => vi.unstubAllGlobals());
function setup() {
  const handlers = new Map<string, Function>();
  vi.stubGlobal("window", {
    innerWidth: 900,
    // The window-level pointermove only re-reads the cursor after scene listeners ran.
    addEventListener: (name: string, handler: Function) =>
      name === "pointermove" || handlers.set(name, handler),
    removeEventListener() {},
  });
  vi.stubGlobal("document", { fonts: { ready: Promise.resolve() } });
  let inert = false;
  const canvas = {
    closest: (selector: string) =>
      selector === "[inert]" && inert ? canvas : null,
    addEventListener: (name: string, handler: Function) =>
      handlers.set(name, handler),
    removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    focus() {},
    setPointerCapture() {},
    hasPointerCapture: () => true,
    releasePointerCapture() {},
    style: {},
  };
  const scene = {
    getEngine: () => ({ currentViewport: null, setViewport() {} }),
    onBeforeCameraRenderObservable: { add() {}, remove() {} },
    onDisposeObservable: { add() {} },
  };
  const ui = new CanvasUI(
    canvas as unknown as HTMLCanvasElement,
    sceneSurface(scene as never),
  );
  const action = vi.fn(),
    drag = vi.fn(),
    drop = vi.fn(),
    context = vi.fn();
  ui.hits = [
    {
      id: "item",
      label: "Item",
      rect: { x: 10, y: 10, w: 100, h: 100 },
      action,
      drag,
      drop,
      context,
    },
  ];
  const pointer = (
    name: string,
    x: number,
    button = 0,
    shiftKey = false,
    pointerType = "mouse",
  ) =>
    handlers.get(name)!({
      clientX: x,
      clientY: 20,
      button,
      shiftKey,
      pointerId: 1,
      pointerType,
      preventDefault() {},
      stopImmediatePropagation() {},
    });
  const key = (key: string, code: string, ctrlKey = false, stop = () => {}) =>
    handlers.get("keydown")!({
      key,
      code,
      ctrlKey,
      preventDefault() {},
      stopImmediatePropagation: stop,
    });
  const wheel = (deltaX: number, deltaY: number, shiftKey = false, x = 20) =>
    handlers.get("wheel")!({
      clientX: x,
      clientY: 20,
      deltaX,
      deltaY,
      deltaMode: 0,
      shiftKey,
      preventDefault() {},
      stopImmediatePropagation() {},
    });
  return {
    ui,
    pointer,
    key,
    wheel,
    action,
    drag,
    drop,
    context,
    setInert: (value: boolean) => {
      inert = value;
    },
  };
}
test("trackpad and Shift-wheel preserve the horizontal scroll axis", () => {
  const f = setup();
  f.ui.panels = [{ x: 0, y: 0, w: 100, h: 100 }];
  f.ui.scroll = vi.fn();
  f.wheel(48, 0);
  expect(f.ui.scroll).toHaveBeenLastCalledWith(0, 20, 20, 48);
  f.wheel(0, 48, true);
  expect(f.ui.scroll).toHaveBeenLastCalledWith(0, 20, 20, 48);
  f.wheel(0, 48);
  expect(f.ui.scroll).toHaveBeenLastCalledWith(48, 20, 20, 0);
});

test("combat reticle yields to controls and menus and resets without mouse movement", () => {
  const f = setup(),
    cursors = gameCursors();
  f.pointer("pointermove", 400);
  f.ui.setWorldCursor(COMBAT_CURSOR);
  expect(f.ui.canvas.style.cursor).toBe(COMBAT_CURSOR);
  f.pointer("pointermove", 30);
  expect(f.ui.canvas.style.cursor).toBe(cursors.interact);
  f.pointer("pointermove", 400);
  f.ui.modal = true;
  f.ui.setWorldCursor(COMBAT_CURSOR);
  expect(f.ui.canvas.style.cursor).toBe(cursors.default);
  f.ui.modal = false;
  f.ui.setWorldCursor("default");
  expect(f.ui.canvas.style.cursor).toBe(cursors.default);
});
test("themed cursors: interact, grab while dragging or holding, not-allowed and text", () => {
  const f = setup(),
    cursors = gameCursors();
  f.pointer("pointermove", 30);
  expect(f.ui.canvas.style.cursor).toBe(cursors.interact);
  f.pointer("pointerdown", 30);
  f.pointer("pointermove", 60);
  expect(f.ui.canvas.style.cursor).toBe(cursors.grab);
  f.pointer("pointerup", 60);
  expect(f.ui.canvas.style.cursor).toBe(cursors.interact);
  f.ui.holding = true;
  f.pointer("pointermove", 400);
  expect(f.ui.canvas.style.cursor).toBe(cursors.grab);
  f.ui.holding = false;
  f.ui.hits[0].disabled = true;
  f.pointer("pointermove", 30);
  expect(f.ui.canvas.style.cursor).toBe(cursors["not-allowed"]);
  f.ui.hits[0] = {
    id: "search",
    label: "Search",
    rect: { x: 10, y: 10, w: 100, h: 100 },
    edit: { value: "", max: 10, change() {} },
  };
  f.pointer("pointermove", 30);
  expect(f.ui.canvas.style.cursor).toBe(cursors.text);
  // Every themed cursor is an OS-drawn image with a keyword fallback: nothing trails the pointer.
  for (const value of Object.values(cursors))
    expect(value).toMatch(
      /^url\("data:image\/svg\+xml,.+"\) \d+ \d+, [a-z-]+$/,
    );
});
test("a map shows its own pointer, and the hand only while it is dragged", () => {
  const f = setup(),
    { precise, pan } = gameCursors();
  Object.assign(f.ui.hits[0]!, { cursor: precise, dragCursor: pan });
  const { style } = f.ui.canvas;
  f.pointer("pointermove", 30);
  expect(style.cursor).toBe(precise);
  f.pointer("pointerdown", 30);
  expect(style.cursor).toBe(precise);
  f.pointer("pointermove", 60);
  expect(style.cursor).toBe(pan);
  f.pointer("pointerup", 60);
  expect(style.cursor).toBe(precise);
});
test("hi-DPI cursors prefer image-set with a 2x image when the browser supports it", () => {
  const value = cursorValue("grab", (v) => v.startsWith("image-set("));
  expect(value.startsWith("image-set(")).toBe(true);
  expect(value).toContain(" 1x, ");
  expect(value).toContain(" 2x) 16 16, grabbing");
  expect(decodeURIComponent(value)).toContain('width="64" height="64"');
  expect(cursorValue("text", () => false)).toMatch(/\) 16 16, text$/);
});
test("search typing accumulates before repaint and select-all clears or replaces the query", () => {
  const f = setup(),
    change = vi.fn();
  f.ui.hits = [
    {
      id: "search",
      label: "Search",
      rect: { x: 10, y: 10, w: 100, h: 40 },
      edit: { value: "", max: 60, change },
    },
  ];
  f.pointer("pointerdown", 20);
  f.pointer("pointerup", 20);
  for (const letter of "scanner") f.key(letter, "Key" + letter.toUpperCase());
  expect(change).toHaveBeenLastCalledWith("scanner");
  f.key("a", "KeyA", true);
  f.key("m", "KeyM");
  expect(change).toHaveBeenLastCalledWith("m");
  f.key("a", "KeyA", true);
  f.key("Backspace", "Backspace");
  expect(change).toHaveBeenLastCalledWith("");
  f.key("Enter", "Enter");
  expect(f.ui.keyboard).toBe(false);
});
test("slow one-pixel pointer movement crosses the drag threshold cumulatively", () => {
  const f = setup();
  f.pointer("pointerdown", 20);
  for (let x = 21; x <= 30; x++) f.pointer("pointermove", x);
  f.pointer("pointerup", 30);
  expect(f.drag.mock.calls.reduce((n, [dx]) => n + dx, 0)).toBe(10);
  expect(f.drop).toHaveBeenCalledWith(30, 20);
  expect(f.action).not.toHaveBeenCalled();
});
test("click jitter remains a click, Shift is retained and right-click opens actions", () => {
  const f = setup();
  f.pointer("pointerdown", 20, 0, true);
  f.pointer("pointermove", 21);
  f.pointer("pointerup", 21, 0, true);
  expect(f.drag).not.toHaveBeenCalled();
  expect(f.action).toHaveBeenCalledWith({
    x: 21,
    y: 20,
    button: 0,
    shiftKey: true,
  });
  f.pointer("pointerdown", 30, 2);
  expect(f.context).toHaveBeenCalledWith({
    x: 30,
    y: 20,
    button: 2,
    shiftKey: false,
  });
});

test("loading surface blocks window keyboard shortcuts until inert is cleared", () => {
  const f = setup();
  f.ui.shortcut = vi.fn(() => true);
  f.setInert(true);
  f.key("v", "KeyV");
  expect(f.ui.shortcut).not.toHaveBeenCalled();
  f.setInert(false);
  f.key("v", "KeyV");
  expect(f.ui.shortcut).toHaveBeenCalledExactlyOnceWith("KeyV");
});

test("clipboard paste preserves selection and length limits on the actual canvas input", async () => {
  const f = setup(),
    change = vi.fn();
  let resolve!: (text: string) => void;
  vi.stubGlobal("navigator", {
    clipboard: {
      readText: () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
    },
  });
  f.ui.hits = [
    {
      id: "transfer",
      label: "Code",
      rect: { x: 0, y: 0, w: 200, h: 40 },
      edit: { value: "old", max: 6, change },
    },
  ];
  f.ui.focus = "transfer";
  f.ui.keyboard = true;
  f.key("a", "KeyA", true);
  f.key("v", "KeyV", true);
  resolve("abcdefghi\n");
  await Promise.resolve();
  expect(change).toHaveBeenLastCalledWith("abcdef");
});
test("late clipboard reads cannot change a replaced, blurred or disposed field", async () => {
  for (const reason of ["focus", "replacement", "disposed"]) {
    const f = setup(),
      change = vi.fn();
    let resolve!: (text: string) => void;
    vi.stubGlobal("navigator", {
      clipboard: {
        readText: () =>
          new Promise<string>((done) => {
            resolve = done;
          }),
      },
    });
    f.ui.hits = [
      {
        id: "transfer",
        label: "Code",
        rect: { x: 0, y: 0, w: 200, h: 40 },
        edit: { value: "", max: 66, change },
      },
    ];
    f.ui.focus = "transfer";
    f.ui.keyboard = true;
    f.key("v", "KeyV", true);
    if (reason === "focus") f.ui.focus = "other";
    if (reason === "replacement") f.ui.hits[0].edit!.change = vi.fn();
    if (reason === "disposed") f.ui.dispose();
    resolve("a".repeat(64));
    await Promise.resolve();
    expect(change).not.toHaveBeenCalled();
  }
});

test("Escape clears a focused search before closing and subsequent typing starts fresh", () => {
  const f = setup(),
    change = vi.fn();
  f.ui.hits[0].edit = { value: "cell", max: 60, change, clearOnEscape: true };
  f.ui.focus = "item";
  f.ui.keyboard = true;
  f.ui.escape = vi.fn();
  f.key("Escape", "Escape");
  expect(change).toHaveBeenCalledWith("");
  expect(f.ui.escape).not.toHaveBeenCalled();
  expect(f.ui.focus).toBe("item");
  f.key("m", "KeyM");
  expect(change).toHaveBeenLastCalledWith("m");
  f.key("Escape", "Escape");
  f.key("Escape", "Escape");
  expect(f.ui.escape).toHaveBeenCalledOnce();
});

test("opt-in item taps and Enter open the action menu, preserving left-click and touch drag", () => {
  const { ui, pointer, key, action, context, drop } = setup();
  ui.hits[0].actionsOnActivate = true;
  pointer("pointerdown", 20);
  pointer("pointerup", 20);
  expect(action).toHaveBeenCalledOnce();
  pointer("pointerdown", 20, 0, false, "touch");
  pointer("pointerup", 20, 0, false, "touch");
  expect(context).toHaveBeenCalledOnce();
  pointer("pointerdown", 20, 0, false, "touch");
  pointer("pointermove", 70, 0, false, "touch");
  pointer("pointerup", 70, 0, false, "touch");
  expect(drop).toHaveBeenCalledOnce();
  ui.keyboard = true;
  key("Enter", "Enter");
  expect(context).toHaveBeenCalledTimes(2);
  expect(action).toHaveBeenCalledOnce();
});

test("menu navigation stays inside, skips disabled actions and consumes outside presses", () => {
  const { ui, pointer, key, action } = setup();
  const rect = { x: 200, y: 0, w: 100, h: 80 };
  const run = vi.fn();
  const close = vi.fn(() => ui.releaseActionMenu());
  ui.hits.push(
    ...["A", "B", "C"].map((id) => ({
      id,
      label: id,
      rect,
      disabled: id === "B",
      action: run,
    })),
  );
  ui.keyboard = true;
  ui.captureActionMenu(rect, 1, close);
  expect(ui.focus).toBe("A");
  key("ArrowDown", "ArrowDown");
  expect(ui.focus).toBe("C");
  key("Tab", "Tab");
  expect(ui.focus).toBe("A");
  key("End", "End");
  expect(ui.focus).toBe("C");
  key("Enter", "Enter");
  expect(run).toHaveBeenCalledOnce();
  pointer("pointerdown", 25);
  pointer("pointerup", 25);
  expect(close).toHaveBeenCalledOnce();
  expect(action).not.toHaveBeenCalled();
});

test("Tab keeps the keyboard in the game while a window stands beside it (#1591)", async () => {
  const { kitFixture } = await import("./kit/test-fixture");
  const { ui, key, paint } = kitFixture();
  ui.draw = () => {
    ui.button("a", "A", { x: 0, y: 0, w: 80, h: 30 }, () => {});
    ui.button("b", "B", { x: 0, y: 40, w: 80, h: 30 }, () => {});
  };
  paint();
  const preventDefault = vi.fn();
  key("Tab", { preventDefault });
  // Nothing takes the focus: whoever walks goes on walking.
  expect(preventDefault).toHaveBeenCalledOnce();
  expect([ui.keyboard, ui.focus]).toEqual([false, ""]);
  key("Tab", { preventDefault, altKey: true });
  expect(preventDefault).toHaveBeenCalledOnce();
  // In a window that has the keyboard it moves on as before.
  ui.modal = true;
  key("Tab", { preventDefault });
  key("Tab", { preventDefault });
  expect(ui.focus).toBe("b");
});

test("what is used in the world gets the input that means nothing on the interface", () => {
  const f = setup();
  const through = {
    ...{ pointer: vi.fn(), wheel: vi.fn(), cursor: () => "crosshair" },
    key: vi.fn((e: KeyboardEvent) => e.key === "Escape"),
  };
  f.ui.through = through;
  f.ui.escape = vi.fn();
  f.pointer("pointermove", 400);
  expect(f.ui.canvas.style.cursor).toBe("crosshair");
  f.pointer("pointerdown", 400);
  f.pointer("pointerup", 400);
  f.wheel(0, 40);
  const sent = () => through.pointer.mock.calls.map(([kind]) => kind);
  expect(sent()).toEqual(["move", "down", "up"]);
  // A key of the interface itself keeps its press.
  f.pointer("pointermove", 30);
  f.pointer("pointerdown", 30);
  f.pointer("pointerup", 30);
  expect(f.action).toHaveBeenCalledOnce();
  expect(sent()).toEqual(["move", "down", "up", "leave"]);
  f.key("Escape", "Escape");
  expect(f.ui.escape).not.toHaveBeenCalled();
  expect(f.ui.pointerBlocked()).toBe(true);
  // A key that the page has no use for goes on to the game: one walks away.
  f.ui.modal = true;
  const stopped = vi.fn();
  f.key("s", "KeyS", false, stopped);
  expect(through.key).toHaveBeenCalledTimes(2);
  expect(stopped).not.toHaveBeenCalled();
  f.ui.through = undefined;
  f.key("s", "KeyS", false, stopped);
  expect(stopped).toHaveBeenCalledOnce();
});

test("a page beside the interface has the pointer while it is over it, and a press until its end", () => {
  const f = setup(),
    page = () => ({
      ...{ pointer: vi.fn(), wheel: vi.fn(), cursor: () => "text" },
    }),
    world = page(),
    framed = page(),
    sent = (p: typeof world) => p.pointer.mock.calls.map(([kind]) => kind);
  // On a glass in the world from 300 to 400, and in a window from 500 on.
  f.ui.near = {
    ...world,
    at: ({ clientX }) => clientX >= 300 && clientX < 400,
  };
  f.ui.hits.push({
    ...{ id: "frame", label: "Page", rect: { x: 500, y: 0, w: 100, h: 400 } },
    guest: framed,
  });
  f.pointer("pointermove", 250);
  expect(f.ui.pointerBlocked()).toBe(false);
  f.pointer("pointermove", 350);
  expect(f.ui.canvas.style.cursor).toBe("text");
  expect(f.ui.pointerBlocked()).toBe(true);
  f.wheel(0, 40, false, 350);
  expect(world.wheel).toHaveBeenCalledOnce();
  f.pointer("pointerdown", 350);
  f.pointer("pointermove", 450);
  expect(sent(world)).toEqual(["move", "move", "down", "move"]);
  f.pointer("pointerup", 450);
  expect(sent(world).slice(4)).toEqual(["up", "leave"]);
  expect(f.ui.pointerBlocked()).toBe(false);
  f.pointer("pointermove", 550);
  f.pointer("pointerdown", 550);
  f.pointer("pointerup", 550);
  f.pointer("pointermove", 450);
  expect(sent(framed)).toEqual(["move", "move", "down", "up", "leave"]);
  // It walks away under a pointer that stands still.
  f.pointer("pointermove", 350);
  f.ui.near.at = () => false;
  f.ui.worldMoved();
  expect(sent(world).at(-1)).toBe("leave");
  expect(f.ui.pointerBlocked()).toBe(false);
});
