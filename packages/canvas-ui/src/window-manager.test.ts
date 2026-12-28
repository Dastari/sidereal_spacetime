import { uiTheme } from "@sidereal/ui/theme";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createScrollArea } from "./kit/data/scroll-area";
import { CanvasUI } from "./toolkit";
import { createWindowManager, type ManagedWindowSpec } from "./window-manager";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function createManagerFixture(width = 1024, height = 700) {
  const canvasHandlers = new Map<string, Function>();
  const windowHandlers = new Map<string, Function>();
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
    setAttribute() {},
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
  const resize = (w: number, h: number) => {
    (canvas as { clientWidth: number; clientHeight: number }).clientWidth = w;
    (canvas as { clientWidth: number; clientHeight: number }).clientHeight = h;
    paint();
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
  const key = (k: string, code = k, shiftKey = false) =>
    windowHandlers.get("keydown")?.({
      key: k,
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
  const wheel = (deltaY: number, x: number, y: number) =>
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

  return { ui, paint, resize, pointer, click, key, wheel };
}

describe("createWindowManager", () => {
  it("focuses background windows on press, drags within bounds, scrolls independently, and enforces Escape priority", () => {
    const f = createManagerFixture(1024, 700);
    const bounds = { x: 20, y: 40, w: 980, h: 620 };
    const focusLog: string[] = [];
    const manager = createWindowManager(f.ui, {
      onFocusChange: (id) => {
        if (id) focusLog.push(id);
      },
    });
    const onAction = vi.fn();
    const onConfirm = vi.fn();
    let revision = "1";

    const specs: ManagedWindowSpec[] = [
      {
        id: "smelter",
        title: "Small smelter",
        rect: { x: 40, y: 60, w: 320, h: 280 },
        draw: ({ content, openContextMenu, openDialog }) => {
          f.ui.button(
            "smelter-btn",
            "Run batch",
            { x: content.x, y: content.y, w: content.w, h: 36 },
            onAction,
          );
          const hit = f.ui.hits.at(-1)!;
          hit.context = (event) =>
            openContextMenu({
              anchor: { x: event.x, y: event.y, w: 0, h: 0 },
              triggerId: "smelter-btn",
              title: "Small smelter",
              revision,
              entries: [
                {
                  id: "menu-purge",
                  label: "Purge queue",
                  danger: true,
                  action: () =>
                    openDialog({
                      title: "Purge?",
                      message: "Clear queue.",
                      tone: "danger",
                      acceptLabel: "Purge",
                      returnFocus: "smelter-btn",
                      onAccept: onConfirm,
                    }),
                },
              ],
            });
          return 120;
        },
      },
      {
        id: "cargo",
        title: "Cargo manifest",
        rect: { x: 400, y: 60, w: 320, h: 280 },
        draw: ({ content }) => {
          for (let i = 0; i < 12; i++) {
            f.ui.button(
              `cargo-row-${i}`,
              `Item ${i}`,
              { x: content.x, y: content.y + i * 44, w: content.w, h: 38 },
              () => {},
            );
          }
          return 12 * 44;
        },
      },
    ];

    manager.open("smelter", specs[0].rect);
    manager.open("cargo", specs[1].rect);
    f.ui.scroll = (delta, x, y) => {
      manager.scroll(delta, x, y);
    };
    f.ui.escape = () => {
      manager.closeTop();
    };
    f.ui.draw = () => {
      manager.draw(specs, { bounds, revision });
    };
    f.paint();
    // Second paint settles scroll gutter if overflow just became active.
    f.paint();

    expect(manager.top()?.id).toBe("cargo");
    const smelterRect = manager.stack.get("smelter")!.rect;
    const cargoRect = manager.stack.get("cargo")!.rect;
    expect(smelterRect.x).toBeGreaterThanOrEqual(bounds.x);
    expect(cargoRect.x).toBeGreaterThanOrEqual(smelterRect.x + smelterRect.w);

    // Clicking inside background Small smelter raises it to top and invokes its button.
    const smelterBtn = f.ui.hits.find((h) => h.id === "smelter-btn")!;
    f.click(smelterBtn.rect.x + 12, smelterBtn.rect.y + 12);
    f.paint();
    expect(manager.top()?.id).toBe("smelter");
    expect(onAction).toHaveBeenCalledOnce();
    expect(focusLog.at(-1)).toBe("smelter");

    // Dragging the title bar moves the window and keeps it on the screen.
    const titleHit = f.ui.hits.find((h) => h.id === "smelter-title")!;
    const from = manager.stack.get("smelter")!.rect;
    f.pointer("pointerdown", titleHit.rect.x + 20, titleHit.rect.y + 16);
    f.pointer("pointermove", titleHit.rect.x + 40, titleHit.rect.y + 216);
    f.pointer("pointerup", titleHit.rect.x + 40, titleHit.rect.y + 216);
    f.paint();
    const moved = manager.stack.get("smelter")!.rect;
    expect([moved.x, moved.y]).toEqual([from.x + 20, from.y + 200]);
    expect(moved.y + moved.h).toBeLessThanOrEqual(bounds.y + bounds.h);

    // Scrolling over Cargo manifest scrolls only Cargo manifest.
    f.wheel(100, cargoRect.x + 40, cargoRect.y + 90);
    f.paint();
    expect(manager.stack.get("cargo")!.scroll).toBeGreaterThan(0);
    expect(manager.stack.get("smelter")!.scroll).toBe(0);

    // Right-click opens context menu -> selecting Purge opens modal dialog -> Escape closes dialog,
    // restoring focus back to smelter-btn, then next Escape closes top window (smelter).
    const btnNow = f.ui.hits.find((h) => h.id === "smelter-btn")!;
    f.pointer("pointerdown", btnNow.rect.x + 10, btnNow.rect.y + 10, {
      button: 2,
    });
    f.paint();
    expect(manager.hasContextMenu()).toBe(true);
    // Wheel scrolling is blocked while context menu is open.
    const scrollBefore = manager.stack.get("cargo")!.scroll;
    f.wheel(80, cargoRect.x + 40, cargoRect.y + 90);
    expect(manager.stack.get("cargo")!.scroll).toBe(scrollBefore);

    const purgeHit = f.ui.hits.find((h) => h.id === "menu-purge")!;
    f.click(purgeHit.rect.x + 10, purgeHit.rect.y + 10);
    f.paint();
    expect(manager.hasContextMenu()).toBe(false);
    expect(manager.hasDialog()).toBe(true);

    // 1st Escape dismisses dialog (leaving windows open).
    f.key("Escape", "Escape");
    f.paint();
    expect(manager.hasDialog()).toBe(false);
    expect(manager.isOpen("smelter")).toBe(true);
    expect(f.ui.focus).toBe("smelter-btn");

    // 2nd Escape closes topmost window (smelter), leaving cargo open.
    f.key("Escape", "Escape");
    f.paint();
    expect(manager.isOpen("smelter")).toBe(false);
    expect(manager.top()?.id).toBe("cargo");

    f.ui.dispose();
  });

  it("switches to accessible tab bar and >=44px touch targets on narrow/touch viewports and restores desktop layout", () => {
    const f = createManagerFixture(390, 680);
    const manager = createWindowManager(f.ui);
    const specs: ManagedWindowSpec[] = [
      {
        id: "smelter",
        title: "Small smelter",
        compactTitle: "Smelter",
        rect: { x: 0, y: 0, w: 320, h: 300 },
        draw: ({ content, touch }) => {
          f.ui.button(
            "s-act",
            "Start",
            { x: content.x, y: content.y, w: content.w, h: touch ? 44 : 36 },
            () => {},
          );
          return 60;
        },
      },
      {
        id: "cargo",
        title: "Cargo manifest",
        compactTitle: "Cargo",
        rect: { x: 0, y: 0, w: 340, h: 300 },
        draw: ({ content, touch }) => {
          f.ui.button(
            "c-act",
            "Inspect",
            { x: content.x, y: content.y, w: content.w, h: touch ? 44 : 36 },
            () => {},
          );
          return 60;
        },
      },
    ];
    manager.open("smelter", specs[0].rect);
    manager.open("cargo", specs[1].rect);
    f.ui.draw = () => {
      manager.draw(specs, {
        bounds: { x: 0, y: 0, w: f.ui.width, h: f.ui.height },
        touch: f.ui.width < 540,
      });
    };
    f.paint();

    // Compact mode renders window switcher tabs with >=44px touch targets and only active window.
    const smelterTab = f.ui.hits.find((h) => h.id === "wm-tab-smelter");
    const cargoTab = f.ui.hits.find((h) => h.id === "wm-tab-cargo");
    expect(smelterTab).toBeDefined();
    expect(cargoTab).toBeDefined();
    expect(smelterTab!.rect.h).toBeGreaterThanOrEqual(44);
    expect(
      f.ui.hits.find((h) => h.id === "cargo-close")!.rect.h,
    ).toBeGreaterThanOrEqual(44);
    expect(f.ui.hits.some((h) => h.id === "c-act")).toBe(true);
    expect(f.ui.hits.some((h) => h.id === "s-act")).toBe(false);

    // Tapping Smelter tab switches active window cleanly.
    f.click(smelterTab!.rect.x + 12, smelterTab!.rect.y + 12, "touch");
    f.paint();
    expect(manager.top()?.id).toBe("smelter");
    expect(f.ui.hits.some((h) => h.id === "s-act")).toBe(true);

    // Enlarging back to desktop restores floating multi-window layout & preferred widths.
    f.resize(1100, 720);
    expect(f.ui.hits.some((h) => h.id === "wm-tab-smelter")).toBe(false);
    expect(f.ui.hits.some((h) => h.id === "s-act")).toBe(true);
    expect(f.ui.hits.some((h) => h.id === "c-act")).toBe(true);
    expect(manager.stack.get("smelter")!.rect.w).toBe(320);
    expect(manager.stack.get("cargo")!.rect.w).toBe(340);

    f.ui.dispose();
  });

  it("auto-dismisses context menus on revision change or owning window close and skips non-closable windows on closeTop", () => {
    const f = createManagerFixture(960, 640);
    const manager = createWindowManager(f.ui);
    let revision = "r1";
    const menuClosed = vi.fn();
    const specs: ManagedWindowSpec[] = [
      {
        id: "pinned",
        title: "Pinned panel",
        rect: { x: 0, y: 0, w: 300, h: 240 },
        closable: false,
        draw: () => 40,
      },
      {
        id: "temp",
        title: "Temporary panel",
        rect: { x: 0, y: 0, w: 300, h: 240 },
        draw: () => 40,
      },
    ];
    manager.open("pinned", specs[0].rect);
    manager.open("temp", specs[1].rect);
    f.ui.draw = () => {
      manager.draw(specs, { revision });
    };
    f.paint();

    manager.openContextMenu({
      windowId: "temp",
      anchor: { x: 400, y: 120, w: 0, h: 0 },
      revision: "r1",
      entries: [{ id: "m-ok", label: "Run", action: () => {} }],
      onClose: menuClosed,
    });
    f.paint();
    expect(manager.hasContextMenu()).toBe(true);

    // Revision bump auto-dismisses stale context menu.
    revision = "r2";
    f.paint();
    expect(manager.hasContextMenu()).toBe(false);
    expect(menuClosed).toHaveBeenCalledOnce();

    // Closing owning window auto-dismisses context menu.
    manager.openContextMenu({
      windowId: "temp",
      anchor: { x: 400, y: 120, w: 0, h: 0 },
      entries: [{ id: "m-ok", label: "Run", action: () => {} }],
    });
    f.paint();
    expect(manager.hasContextMenu()).toBe(true);
    manager.close("temp");
    expect(manager.hasContextMenu()).toBe(false);

    // Non-closable window cannot be dismissed via closeTop().
    expect(manager.closeTop()).toBe(false);
    expect(manager.isOpen("pinned")).toBe(true);

    f.ui.dispose();
  });

  it("taps and swipes a list inside a window on a touch screen", () => {
    const f = createManagerFixture(390, 844),
      manager = createWindowManager(f.ui),
      tapped: number[] = [];
    const area = createScrollArea(f.ui, "goods", {
      label: "Goods",
      reducedMotion: () => true,
    });
    manager.open("shop", { x: 0, y: 0, w: 390, h: 844 });
    f.ui.draw = () =>
      manager.draw([
        {
          id: "shop",
          title: "Weapons",
          rect: { x: 0, y: 0, w: 390, h: 844 },
          draw: ({ content }) => {
            area.draw({ ...content, h: 400 }, (view) => {
              for (let i = 0; i < 40; i++)
                f.ui.button(
                  `good-${i}`,
                  `Good ${i}`,
                  { x: view.x, y: view.y + i * 60, w: view.w, h: 56 },
                  () => tapped.push(i),
                );
              return 40 * 60;
            });
          },
        },
      ]);
    f.paint();
    const { rect } = f.ui.hits.find((h) => h.id === "good-2")!,
      x = rect.x + 40,
      y = rect.y + 20;
    f.click(x, y, "touch");
    expect(tapped).toEqual([2]);
    f.pointer("pointerdown", x, y, { pointerType: "touch" });
    f.pointer("pointermove", x, y - 60, { pointerType: "touch" });
    f.pointer("pointermove", x, y - 120, { pointerType: "touch" });
    f.pointer("pointerup", x, y - 120, { pointerType: "touch" });
    expect(area.y).toBeGreaterThan(60);
    expect(tapped).toEqual([2]);
  });

  it("dresses each window in its own look, and what it opens in the same", () => {
    const f = createManagerFixture(1024, 700);
    const looks = {
      place: { colors: { text: "#000001" } },
      own: { colors: { text: "#000002" } },
    };
    const manager = createWindowManager(f.ui);
    let seen: string[] = [];
    const note = (what: string) => seen.push(what + uiTheme.colors.text);
    const spec = (id: string, look?: "place"): ManagedWindowSpec => ({
      ...{ id, title: id, look },
      rect: { x: look ? 20 : 500, y: 60, w: 300, h: 240 },
      draw: ({ content }) => {
        note(id);
        f.ui.overlay({
          ...{ id: id + "-list", rect: content, dismiss() {} },
          draw: () => note(id + "-list"),
        });
      },
    });
    f.ui.draw = () => {
      note("page");
      manager.draw([spec("ship", "place"), spec("bag")], {
        bounds: { x: 0, y: 0, w: 1024, h: 700 },
      });
    };
    const plain = uiTheme.colors.text;
    for (const { id, rect } of [spec("ship", "place"), spec("bag")])
      manager.open(id, rect);
    f.paint();
    expect(new Set(seen)).toEqual(
      new Set(
        ["page", "ship", "bag", "ship-list", "bag-list"].map((s) => s + plain),
      ),
    );
    seen = [];
    f.ui.looks = looks;
    f.paint();
    expect(new Set(seen)).toEqual(
      new Set([
        "page" + plain,
        "ship#000001",
        "ship-list#000001",
        "bag#000002",
        "bag-list#000002",
      ]),
    );
  });
});
