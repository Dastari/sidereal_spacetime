import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createGlassFocusRing,
  drawGlassFocusRing,
  formatGlassAriaLabel,
  nextFocusableIndex,
  spatialFocusTarget,
  type GlassFocusItem,
} from "./glass-focus";
import { drawTabs } from "./kit/overlays/tabs";
import { CanvasUI } from "./toolkit";

afterEach(() => vi.unstubAllGlobals());

function canvasFixture(width = 480, height = 320) {
  const events = new Map<string, Function>();
  const attrs = new Map<string, string>();
  const listeners = {
    addEventListener: (name: string, handler: Function) =>
      events.set(name, handler),
    removeEventListener() {},
  };
  const ctx = new Proxy(
    {
      measureText: (value: string) => ({ width: value.length * 7 }),
      createLinearGradient: () => ({ addColorStop() {} }),
    },
    {
      get(target, key) {
        return Reflect.get(target, key) ?? (() => {});
      },
    },
  );
  let pads: (Gamepad | null)[] = [];
  vi.stubGlobal("window", { ...listeners, devicePixelRatio: 1 });
  vi.stubGlobal("document", {
    ...listeners,
    hidden: false,
    hasFocus: () => true,
    activeElement: null,
    fonts: { ready: Promise.resolve() },
  });
  vi.stubGlobal("navigator", {
    getGamepads: () => pads,
  });
  vi.stubGlobal(
    "KeyboardEvent",
    class {
      key: string;
      code: string;
      shiftKey: boolean;
      repeat = false;
      ctrlKey = false;
      metaKey = false;
      altKey = false;
      target = null;
      constructor(
        _type: string,
        init: { key?: string; code?: string; shiftKey?: boolean } = {},
      ) {
        this.key = init.key ?? "";
        this.code = init.code ?? "";
        this.shiftKey = !!init.shiftKey;
      }
      preventDefault() {}
      stopImmediatePropagation() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});

  const canvas = {
    ...listeners,
    style: { cursor: "" },
    dataset: {},
    clientWidth: width,
    clientHeight: height,
    focus() {},
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture: () => false,
    getContext: () => ctx,
    setAttribute: (name: string, value: string) => attrs.set(name, value),
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  } as unknown as HTMLCanvasElement;

  const ui = new CanvasUI(canvas);
  const paint = () => {
    ui.fluid = true;
    ui.invalidate();
    ui.paint();
  };
  const key = (code: string, shiftKey = false) =>
    events.get("keydown")!({
      key: code,
      code,
      shiftKey,
      repeat: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      target: null,
      preventDefault() {},
      stopImmediatePropagation() {},
    });
  const click = (x: number, y: number) => {
    events.get("pointerdown")!({
      clientX: x,
      clientY: y,
      button: 0,
      pointerId: 1,
      shiftKey: false,
      preventDefault() {},
      stopImmediatePropagation() {},
    });
    events.get("pointerup")!({
      clientX: x,
      clientY: y,
      button: 0,
      pointerId: 1,
      pointerType: "mouse",
      shiftKey: false,
      preventDefault() {},
      stopImmediatePropagation() {},
    });
  };
  const pressPadButton = (buttonIndex: number | null) => {
    const buttons = Array.from({ length: 16 }, (_, idx) => ({
      pressed: idx === buttonIndex,
      touched: idx === buttonIndex,
      value: idx === buttonIndex ? 1 : 0,
    }));
    pads = [
      {
        connected: true,
        mapping: "standard",
        buttons,
        axes: [0, 0, 0, 0],
      } as unknown as Gamepad,
    ];
    events.get("gamepadconnected")?.({});
    paint();
  };
  return { ui, attrs, paint, key, click, pressPadButton };
}

describe("glass-focus accessibility, multi-input navigation & focus ring", () => {
  it("formats deterministic ARIA labels with role, state flags, position and hint", () => {
    expect(
      formatGlassAriaLabel(
        {
          role: "tab",
          label: "Loadout",
          selected: true,
          position: { index: 1, total: 3 },
        },
        "Arrow keys switch tabs",
      ),
    ).toBe("Loadout, tab, selected, 2 of 3. Arrow keys switch tabs");

    expect(
      formatGlassAriaLabel({
        role: "toggle",
        label: "Maglock",
        checked: false,
        disabled: true,
        pending: true,
      }),
    ).toBe("Maglock, toggle, unchecked, pending, disabled");
  });

  it("skips disabled and skipTab items in linear and 2D spatial navigation", () => {
    const items: GlassFocusItem[] = [
      { id: "a", rect: { x: 0, y: 0, w: 80, h: 50 } },
      { id: "b", rect: { x: 90, y: 0, w: 80, h: 50 }, disabled: true },
      { id: "c", rect: { x: 0, y: 60, w: 80, h: 50 } },
      { id: "d", rect: { x: 90, y: 60, w: 80, h: 50 } },
    ];
    expect(nextFocusableIndex(items, 0, 1)).toBe(2);
    expect(nextFocusableIndex(items, 0, -1)).toBe(3);
    expect(
      nextFocusableIndex(
        items.map((x) => ({ ...x, disabled: true })),
        0,
        1,
      ),
    ).toBe(-1);

    expect(spatialFocusTarget(items, "a", "right")?.id).toBe("d");
    expect(spatialFocusTarget(items, "a", "down")?.id).toBe("c");
    expect(spatialFocusTarget(items, "c", "right")?.id).toBe("d");
    expect(spatialFocusTarget(items, "d", "up")?.id).toBe("a");
  });

  it("drives a grid of buttons and tabs across keyboard, gamepad and pointer while skipping disabled controls", () => {
    const { ui, attrs, paint, key, click, pressPadButton } = canvasFixture();
    const activated: string[] = [];
    let activeTab = "alpha";

    ui.draw = () => {
      ui.modal = true;
      drawTabs(
        ui,
        "tabs",
        { x: 16, y: 12, w: 320, h: 34 },
        {
          items: [
            { id: "alpha", label: "Alpha" },
            { id: "locked", label: "Locked", disabledReason: "No access" },
            { id: "beta", label: "Beta" },
          ],
          value: activeTab,
          change: (next) => {
            activeTab = next;
          },
        },
      );

      const cards: GlassFocusItem[] = [
        { id: "card-1", rect: { x: 16, y: 64, w: 150, h: 72 }, label: "Helm" },
        {
          id: "card-2",
          rect: { x: 176, y: 64, w: 150, h: 72 },
          label: "Locked bay",
          disabled: true,
        },
        {
          id: "card-3",
          rect: { x: 16, y: 146, w: 150, h: 72 },
          label: "Reactor",
        },
      ];
      const nav = createGlassFocusRing(
        ui,
        () => cards,
        () => ui.invalidate(),
        {
          orientation: "grid",
        },
      );
      cards.forEach((c) =>
        ui.button(c.id, c.label!, c.rect, () => activated.push(c.id), {
          disabled: c.disabled,
          grid: nav,
        }),
      );
    };

    paint();
    // 1. Keyboard: Tab into tabs, ArrowRight skips locked tab, Enter activates Beta.
    key("F6");
    paint();
    expect(ui.inputModality).toBe("keyboard");
    expect(ui.focus).toBe("tabs-alpha");
    expect(attrs.get("aria-label")).toContain("Alpha, tab, selected, 1 of 3");

    key("ArrowRight");
    paint();
    expect(ui.focus).toBe("tabs-beta");
    key("Enter");
    paint();
    expect(activeTab).toBe("beta");

    // 2. Tab moves from tab bar group to card grid group.
    key("Tab");
    paint();
    expect(ui.focus).toBe("card-1");
    key("ArrowDown");
    paint();
    expect(ui.focus).toBe("card-3");
    key("Enter");
    expect(activated).toEqual(["card-3"]);

    // 3. Gamepad D-pad up (button 12) + A confirm (button 0) activates card-1 and switches modality to gamepad.
    pressPadButton(12);
    expect(ui.inputModality).toBe("gamepad");
    expect(ui.focus).toBe("card-1");
    pressPadButton(null);
    pressPadButton(0);
    expect(activated).toEqual(["card-3", "card-1"]);
    pressPadButton(null);

    // 4. Pointer click on disabled card-2 switches modality to pointer and MUST NOT activate.
    click(210, 90);
    expect(ui.inputModality).toBe("pointer");
    expect(activated).toEqual(["card-3", "card-1"]);

    // Pointer click on enabled card-3 activates cleanly.
    click(40, 170);
    expect(activated).toEqual(["card-3", "card-1", "card-3"]);

    ui.dispose();
  });

  it("drawGlassFocusRing adapts cleanly to modality and skips degenerate rects", () => {
    const { ui } = canvasFixture();
    const stroke = vi.fn();
    ui.ctx.stroke = stroke;
    drawGlassFocusRing(
      ui,
      { x: 0, y: 0, w: 3, h: 3 },
      { modality: "keyboard" },
    );
    expect(stroke).not.toHaveBeenCalled();

    drawGlassFocusRing(
      ui,
      { x: 10, y: 10, w: 80, h: 36 },
      { modality: "gamepad" },
    );
    expect(stroke).toHaveBeenCalledOnce();
    ui.dispose();
  });

  it("reaches every button with the D-pad where the arrow keys walk", () => {
    const { ui, paint, key, pressPadButton } = canvasFixture();
    ui.draw = () => {
      ui.modal = true;
      ui.sceneKeyCodes = new Set(["ArrowRight"]);
      ui.button("turn", "Turn", { x: 20, y: 20, w: 80, h: 30 }, () => {});
      ui.button("build", "Build", { x: 200, y: 20, w: 80, h: 30 }, () => {});
    };
    paint();
    ui.focus = "turn";
    key("ArrowRight");
    expect(ui.focus).toBe("turn");
    pressPadButton(15);
    expect(ui.focus).toBe("build");
    ui.dispose();
  });

  it("gives the controller to the page of a screen in use, but not the menu button", () => {
    const { ui, paint, pressPadButton } = canvasFixture();
    const pad = vi.fn();
    ui.padWorld = { owns: () => false, read: vi.fn(), leave: vi.fn() };
    ui.draw = () => {
      ui.through = {
        ...{ pointer: vi.fn(), wheel: vi.fn(), cursor: () => "default" },
        ...{ key: () => false, pad },
      };
      ui.button("leave", "Leave", { x: 20, y: 20, w: 80, h: 30 }, () => {});
    };
    paint();
    for (const button of [15, 0, 1, 9]) pressPadButton(button);
    expect(pad.mock.calls.flat()).toEqual(["right", "confirm", "back"]);
    expect(ui.focus).toBe("");
    ui.dispose();
  });

  it("moves by direction in a modal window and hands the pad to the world without one", () => {
    const { ui, paint, key, pressPadButton } = canvasFixture();
    let modal = true;
    const read = vi.fn(),
      leave = vi.fn();
    ui.padWorld = { owns: () => !modal, read, leave };
    ui.draw = () => {
      ui.modal = modal;
      if (!modal) return;
      ui.button("one", "One", { x: 20, y: 20, w: 80, h: 30 }, () => {});
      ui.button("two", "Two", { x: 200, y: 20, w: 80, h: 30 }, () => {});
      ui.button("three", "Three", { x: 200, y: 90, w: 80, h: 30 }, () => {});
    };
    paint();
    ui.focus = "one";
    key("ArrowDown");
    paint();
    expect(ui.focus).toBe("three");
    key("ArrowDown");
    expect(ui.focus).toBe("three");
    pressPadButton(12);
    expect(ui.focus).toBe("two");
    pressPadButton(null);
    pressPadButton(14);
    expect(ui.focus).toBe("one");
    expect(read).not.toHaveBeenCalled();
    modal = false;
    pressPadButton(null);
    pressPadButton(0);
    expect(read).toHaveBeenCalled();
    ui.dispose();
  });
});
