import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasUI, dialogLayout } from "./toolkit";
import { drawItemActions } from "./item-actions";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function createDialogFixture(width = 960, height = 640) {
  const canvasHandlers = new Map<string, Function>();
  const windowHandlers = new Map<string, Function>();
  const attrs = new Map<string, string>();
  const noop = () => {};
  const ctx = new Proxy(
    {
      measureText: (value: string) => ({ width: value.length * 7 }),
      createLinearGradient: () => ({ addColorStop: noop }),
    },
    {
      get: (target, key) => Reflect.get(target, key) ?? noop,
      set: (target, key, value) => Reflect.set(target, key, value),
    },
  );
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    addEventListener: (name: string, fn: Function) =>
      windowHandlers.set(name, fn),
    removeEventListener() {},
  });
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    activeElement: null,
    fonts: { ready: Promise.resolve() },
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});

  const canvas = {
    clientWidth: width,
    clientHeight: height,
    style: { cursor: "" },
    dataset: {},
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    focus() {},
    setPointerCapture() {},
    hasPointerCapture: () => true,
    releasePointerCapture() {},
    getContext: () => ctx,
    setAttribute: (name: string, value: string) => attrs.set(name, value),
    addEventListener: (name: string, fn: Function) =>
      canvasHandlers.set(name, fn),
    removeEventListener() {},
  } as unknown as HTMLCanvasElement;

  const ui = new CanvasUI(canvas);
  const paint = () => {
    ui.fluid = true;
    ui.invalidate();
    ui.paint();
  };
  const pointer = (
    name: string,
    x: number,
    y: number,
    options: { button?: number; pointerType?: string } = {},
  ) =>
    canvasHandlers.get(name)?.({
      clientX: x,
      clientY: y,
      button: options.button ?? 0,
      shiftKey: false,
      pointerId: 1,
      pointerType: options.pointerType ?? "mouse",
      preventDefault() {},
      stopImmediatePropagation() {},
    });
  const click = (x: number, y: number, pointerType = "mouse") => {
    pointer("pointerdown", x, y, { pointerType });
    pointer("pointerup", x, y, { pointerType });
  };
  const key = (
    k: string,
    code = k,
    options: { shiftKey?: boolean; repeat?: boolean } = {},
  ) =>
    windowHandlers.get("keydown")?.({
      key: k,
      code,
      shiftKey: !!options.shiftKey,
      repeat: !!options.repeat,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      target: null,
      preventDefault() {},
      stopImmediatePropagation() {},
    });
  const wheel = (deltaY: number, x = width / 2, y = height / 2) =>
    canvasHandlers.get("wheel")?.({
      clientX: x,
      clientY: y,
      deltaX: 0,
      deltaY,
      deltaMode: 0,
      shiftKey: false,
      preventDefault() {},
      stopImmediatePropagation() {},
    });

  return { ui, attrs, paint, click, pointer, key, wheel };
}

describe("dialogLayout", () => {
  it("keeps panel and buttons inside viewport bounds across desktop, phone and landscape sizes", () => {
    for (const [w, h, touch] of [
      [1280, 720, false],
      [820, 640, false],
      [390, 844, true],
      [320, 568, true],
      [568, 320, true],
      [844, 390, true],
      [260, 220, true],
    ] as const) {
      for (const count of [1, 2, 3]) {
        const layout = dialogLayout(w, h, count, touch);
        expect(layout.panel.x).toBeGreaterThanOrEqual(0);
        expect(layout.panel.y).toBeGreaterThanOrEqual(0);
        expect(layout.panel.x + layout.panel.w).toBeLessThanOrEqual(w + 0.001);
        expect(layout.panel.y + layout.panel.h).toBeLessThanOrEqual(h + 0.001);
        expect(layout.buttons).toHaveLength(count);
        for (const button of layout.buttons) {
          expect(button.x).toBeGreaterThanOrEqual(layout.panel.x);
          expect(button.y).toBeGreaterThanOrEqual(layout.panel.y);
          expect(button.x + button.w).toBeLessThanOrEqual(
            layout.panel.x + layout.panel.w + 0.001,
          );
          expect(button.y + button.h).toBeLessThanOrEqual(
            layout.panel.y + layout.panel.h + 0.001,
          );
          if (touch && h >= 320 && count <= 2) {
            expect(button.h).toBeGreaterThanOrEqual(44);
          }
        }
      }
    }
    expect(dialogLayout(320, 568, 2, true).stacked).toBe(true);
    expect(dialogLayout(960, 640, 2, false).stacked).toBe(false);
    expect(dialogLayout(960, 640, 3, false).stacked).toBe(true);
  });
});

describe("CanvasUI reusable dialogs", () => {
  it("captures input, traps Tab/Arrow focus, blocks background clicks/scroll, and restores trigger focus on Escape", () => {
    const f = createDialogFixture();
    const bgClick = vi.fn();
    const onAccept = vi.fn();
    const onCancel = vi.fn();
    const onScroll = vi.fn();
    f.ui.scroll = onScroll;
    f.ui.draw = () => {
      f.ui.button(
        "bg-btn",
        "Background",
        { x: 20, y: 20, w: 120, h: 40 },
        bgClick,
      );
      f.ui.button(
        "trigger",
        "Purge",
        { x: 20, y: 80, w: 120, h: 40 },
        () => {},
      );
    };
    f.paint();

    f.ui.focus = "trigger";
    f.ui.keyboard = true;
    f.ui.openDialog({
      title: "Purge queue?",
      message: "Discard queued batches.",
      tone: "danger",
      acceptLabel: "Purge",
      cancelLabel: "Cancel",
      onAccept,
      onCancel,
    });
    f.paint();

    expect(f.ui.hasDialog()).toBe(true);
    expect(f.ui.blocked()).toBe(true);
    expect(f.ui.pointerBlocked()).toBe(true);
    expect(f.ui.focus).toBe("dialog-cancel");
    expect(f.attrs.get("aria-label")).toContain("Purge queue?");

    // Background click and wheel scroll must never leak through.
    f.click(50, 35);
    f.wheel(120, 50, 35);
    expect(bgClick).not.toHaveBeenCalled();
    expect(onScroll).not.toHaveBeenCalled();
    expect(f.ui.hasDialog()).toBe(true);

    // Tab and Arrow keys stay trapped inside dialog buttons.
    f.key("Tab", "Tab");
    expect(f.ui.focus).toBe("dialog-accept");
    f.key("ArrowLeft", "ArrowLeft");
    expect(f.ui.focus).toBe("dialog-cancel");
    f.key("End", "End");
    expect(f.ui.focus).toBe("dialog-accept");
    f.key("Home", "Home");
    expect(f.ui.focus).toBe("dialog-cancel");

    // Repeated Escape is ignored; fresh Escape cancels and restores focus.
    f.key("Escape", "Escape", { repeat: true });
    expect(f.ui.hasDialog()).toBe(true);
    f.key("Escape", "Escape");
    expect(f.ui.hasDialog()).toBe(false);
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onAccept).not.toHaveBeenCalled();
    expect(f.ui.focus).toBe("trigger");
    expect(f.ui.keyboard).toBe(true);

    f.ui.dispose();
  });

  it("supports backdrop dismissal when opted in, pending non-dismissible state, and auto-invalidates when source expires", () => {
    const f = createDialogFixture();
    const bgClick = vi.fn();
    const onCancel = vi.fn();
    const onAccept = vi.fn();
    let pending = false;
    let valid = true;
    f.ui.draw = () => {
      f.ui.button(
        "bg-btn",
        "Background",
        { x: 12, y: 12, w: 120, h: 40 },
        bgClick,
      );
    };
    f.paint();

    f.ui.openDialog({
      title: "Inspect item",
      message: "Details about the selected item.",
      dismissOnBackdrop: true,
      onCancel,
      onAccept,
      read: () => ({ pending, valid }),
    });
    f.paint();

    // While pending, Escape and backdrop clicks are blocked.
    pending = true;
    f.paint();
    f.key("Escape", "Escape");
    f.click(20, 20);
    expect(f.ui.hasDialog()).toBe(true);
    expect(onCancel).not.toHaveBeenCalled();
    expect(bgClick).not.toHaveBeenCalled();

    // Once no longer pending, backdrop click dismisses cleanly without clicking through.
    pending = false;
    f.paint();
    f.click(20, 20);
    expect(f.ui.hasDialog()).toBe(false);
    expect(onCancel).toHaveBeenCalledOnce();
    expect(bgClick).not.toHaveBeenCalled();

    // Reopen and expire via read() -> valid: false.
    f.ui.openDialog({
      title: "Live action",
      message: "Still valid?",
      onAccept,
      read: () => ({ valid }),
    });
    f.paint();
    expect(f.ui.hasDialog()).toBe(true);
    valid = false;
    f.paint();
    expect(f.ui.hasDialog()).toBe(false);
    expect(onAccept).not.toHaveBeenCalled();

    f.ui.dispose();
  });

  it("dismisses an active context menu when opening a dialog and preserves legacy confirmation buttons", () => {
    const f = createDialogFixture();
    let menuOpen = true;
    const menuClosed = vi.fn(() => {
      menuOpen = false;
    });
    const confirmed = vi.fn();
    f.ui.draw = () => {
      f.ui.button(
        "legacy-danger",
        "Reset",
        { x: 20, y: 20, w: 120, h: 40 },
        confirmed,
        {
          variant: "danger",
          confirmation: {
            title: "Confirm reset?",
            message: "This resets local state.",
            accept: "Reset",
          },
        },
      );
      if (menuOpen) {
        drawItemActions(f.ui, {
          anchor: { x: 160, y: 20, w: 0, h: 0 },
          entries: [{ id: "m-1", label: "Open dialog", action: () => {} }],
          close: menuClosed,
        });
      }
    };
    f.paint();
    expect(f.ui.hasActionMenu()).toBe(true);

    f.ui.openDialog({
      title: "From menu",
      message: "Menu should close first.",
      acceptLabel: "Proceed",
      onAccept: confirmed,
    });
    expect(menuClosed).toHaveBeenCalledOnce();
    expect(f.ui.hasActionMenu()).toBe(false);
    expect(f.ui.hasDialog()).toBe(true);
    f.paint();
    f.key("Tab", "Tab");
    f.key("Enter", "Enter");
    expect(confirmed).toHaveBeenCalledOnce();
    expect(f.ui.hasDialog()).toBe(false);

    // Legacy confirmation button still works end-to-end.
    f.paint();
    f.click(50, 35);
    f.paint();
    expect(f.ui.hasDialog()).toBe(true);
    expect(f.ui.focus).toBe("dialog-cancel");
    f.key("Tab", "Tab");
    f.key("Enter", "Enter");
    expect(confirmed).toHaveBeenCalledTimes(2);
    expect(f.ui.hasDialog()).toBe(false);

    f.ui.dispose();
  });
});
