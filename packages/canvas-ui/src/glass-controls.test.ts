import { wornSkin } from "@sidereal/ui/theme";
import { drawItemActions } from "./item-actions";
import { createServiceWindow } from "./service-window";
import { afterEach, expect, it, vi } from "vitest";
import {
  choiceLayout,
  drawMasthead,
  drawStages,
  drawStepper,
  drawBearing,
} from "./glass-controls";
import { CanvasUI } from "./toolkit";

afterEach(() => vi.unstubAllGlobals());

function fixture() {
  const events = new Map<string, Function>();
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
  vi.stubGlobal("window", { ...listeners, devicePixelRatio: 1 });
  vi.stubGlobal("document", {
    ...listeners,
    fonts: { ready: Promise.resolve() },
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const ui = new CanvasUI({
    ...listeners,
    clientWidth: 360,
    clientHeight: 270,
    getContext: () => ctx,
    setAttribute() {},
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  } as unknown as HTMLCanvasElement);
  const select = vi.fn(),
    behind = vi.fn(),
    world = vi.fn(() => false);
  ui.pointerAction = world;
  ui.keyboard = true;
  ui.focus = "grade";
  const paint = (disabled = false) => {
    ui.fluid = true;
    ui.invalidate();
    ui.draw = () => {
      ui.scrollRegion({ x: 210, y: 0, w: 150, h: 240 }, () => {
        ui.select(
          "grade",
          "Grade",
          ["All", "Rare", "Epic"],
          "All",
          { x: 220, y: 220, w: 140, h: 40 },
          select,
          { disabled },
        );
      });
      ui.button("behind", "Behind", { x: 10, y: 12, w: 100, h: 32 }, behind);
    };
    ui.paint();
    return ui.hits.filter((h) => h.id.includes(":choice:"));
  };
  const key = (key: string) =>
    events.get("keydown")!({
      key,
      code: key,
      stopImmediatePropagation() {},
      preventDefault() {},
    });
  paint();
  return { ui, paint, key, events, select, behind, world };
}
it("a clipped field opens a fully visible keyboard menu above it and commits only on confirmation", () => {
  const { ui, paint, key, select } = fixture();
  key("Enter");
  const choices = paint();
  expect(choices).toHaveLength(3);
  for (const { rect } of choices) {
    expect(rect.x + rect.w).toBeLessThanOrEqual(ui.width);
    expect(rect.y + rect.h).toBeLessThanOrEqual(220);
  }
  key("ArrowUp");
  expect(ui.focus).toBe("grade:choice:2");
  key("ArrowDown");
  expect(ui.focus).toBe("grade:choice:0");
  key("End");
  key("Escape");
  expect(paint()).toHaveLength(0);
  expect(select).not.toHaveBeenCalled();
  key("ArrowDown");
  key("End");
  key("Home");
  key("ArrowDown");
  key("Enter");
  expect(select).toHaveBeenCalledExactlyOnceWith("Rare");
  expect(ui.focus).toBe("grade");
  ui.dispose();
});
it("outside clicks and disabled fields dismiss a menu without activating world or window controls", () => {
  const { ui, paint, key, events, select, behind, world } = fixture();
  key("Enter");
  paint();
  const preventDefault = vi.fn();
  events.get("pointerdown")!({
    clientX: 30,
    clientY: 20,
    button: 0,
    preventDefault,
    stopImmediatePropagation() {},
  });
  expect(preventDefault).toHaveBeenCalled();
  expect(paint()).toHaveLength(0);
  expect(behind).not.toHaveBeenCalled();
  expect(world).not.toHaveBeenCalled();
  key("Enter");
  expect(paint(true)).toHaveLength(0);
  key("Enter");
  expect(select).not.toHaveBeenCalled();
  ui.dispose();
});
it("short viewports fit every choice and preserve the screen margin", () => {
  const r = choiceLayout({ x: 152, y: 3, w: 80, h: 30 }, 7, 220, 180);
  expect(r.y).toBeGreaterThanOrEqual(6);
  expect(r.y + r.h).toBeLessThanOrEqual(174);
  expect(r.x + r.w).toBeLessThanOrEqual(214);
});
it("unknown progress marks no stage as done", () => {
  const ctx = {
    save() {},
    restore() {},
    beginPath() {},
    stroke() {},
    moveTo() {},
    lineTo() {},
    arc: vi.fn(),
    fillRect: vi.fn(),
  };
  const text = vi.fn(),
    ui = { ctx, text } as unknown as CanvasUI;
  const r = { x: 0, y: 0, w: 90, h: 90 };
  drawStages(ui, r, ["one", "two"], "unknown");
  expect(ctx.fillRect).toHaveBeenCalledTimes(2);
});

it("confirmation traps input, defaults to Cancel and cannot run a removed action", () => {
  const { ui, key, world } = fixture();
  const reset = vi.fn();
  let enabled = true;
  ui.draw = () => {
    if (enabled)
      ui.button("reset", "Reset", { x: 5, y: 5, w: 120, h: 33 }, reset, {
        confirmation: {
          title: "Reset?",
          message: "Restore defaults",
          accept: "Reset",
        },
      });
  };
  const refresh = () => {
    ui.fluid = true;
    ui.invalidate();
    ui.paint();
  };
  ui.focus = "reset";
  refresh();
  key("Enter");
  refresh();
  expect(ui.hits.map((h) => h.id)).toEqual(["dialog-cancel", "dialog-accept"]);
  expect(ui.focus).toBe("dialog-cancel");
  key("Escape");
  refresh();
  expect(ui.focus).toBe("reset");
  expect(reset).not.toHaveBeenCalled();
  key("Enter");
  refresh();
  key("Tab");
  key("Enter");
  refresh();
  expect(reset).toHaveBeenCalledTimes(1);
  key("Enter");
  refresh();
  enabled = false;
  refresh();
  key("Enter");
  expect(reset).toHaveBeenCalledTimes(1);
  expect(world).not.toHaveBeenCalled();
  ui.dispose();
});
it("bounded steppers reject out-of-range values", () => {
  const { ui } = fixture();
  const change = vi.fn(),
    r = { x: 0, y: 0, w: 260, h: 40 };
  drawStepper(ui, "qty", r, 1, 1, 3, change, { label: "count" });
  ui.hits.find((h) => h.id === "qty-prev")!.action!();
  ui.hits.find((h) => h.id === "qty-next")!.action!();
  expect(change).toHaveBeenCalledExactlyOnceWith(2);
  ui.dispose();
});
it("a positive relative bearing draws to the left of the ship", () => {
  const { ui } = fixture();
  const line = vi.fn();
  ui.ctx.lineTo = line;
  drawBearing(ui, { x: 0, y: 0, w: 60, h: 60 }, 90);
  expect(
    line.mock.calls.some(([x, y]) => x === -25 && Math.abs(y) < 0.01),
  ).toBe(true);
  ui.dispose();
});
it("bounded service quantities support direct input and keyboard adjustment without editing units of liquid", () => {
  const { ui, key } = fixture();
  let value = "1",
    maximum: number | undefined = 3;
  const view = createServiceWindow(
    () => ({
      title: "Stacks",
      rows: [
        {
          kind: "input",
          id: "amount",
          value,
          label: "Split quantity",
          maxQuantity: maximum,
          change: (v) => {
            value = v;
          },
        },
      ],
    }),
    () => {},
  );
  ui.draw = () => view.draw(ui);
  const render = () => {
    ui.fluid = true;
    ui.invalidate();
    ui.paint();
  };
  const hit = (id: string) => ui.hits.find((h) => h.id === id);
  render();
  expect(hit("amount-prev")!.disabled).toBe(true);
  hit("amount-next")!.action!();
  expect(value).toBe("2");
  render();
  ui.focus = "amount";
  key("ArrowUp");
  key("ArrowUp");
  expect(value).toBe("3");
  render();
  expect(hit("amount-next")!.disabled).toBe(true);
  key("Home");
  expect(value).toBe("1");
  key("End");
  expect(value).toBe("3");
  key("Backspace");
  key("9");
  expect(value).toBe("9");
  key("ArrowDown");
  expect(value).toBe("3");
  maximum = undefined;
  value = "0.75";
  render();
  expect(hit("amount-next")).toBeUndefined();
  expect(hit("amount-prev")).toBeUndefined();
  key("ArrowUp");
  expect(value).toBe("0.75");
  ui.dispose();
});

it("overflowing service rows remain reachable in a small window and shrink when the list does", () => {
  const { ui } = fixture();
  let count = 8;
  const display = createServiceWindow(
    () => ({
      title: "Operations",
      rows: Array.from({ length: count }, (_, i) => ({
        kind: "button" as const,
        text: "Row " + i,
        id: "row-" + i,
        run() {},
      })),
    }),
    () => {},
  );
  const draw = () => {
    ui.hits = [];
    ui.panels = [];
    display.draw(ui);
  };
  draw();
  const visible = (id: string) =>
    (ui.hits.find((h) => h.id === id)?.rect.h ?? 0) > 0;
  const thumb = () => ui.hits.find((h) => h.id === "service-thumb");
  draw();
  expect(thumb()).toBeDefined();
  expect(visible("row-7")).toBe(false);
  // Over a row, the wheel still scrolls the list.
  ui.hits.find((h) => h.id === "row-0")!.wheel!(4000, 0);
  draw();
  expect(visible("row-7")).toBe(true);
  count = 1;
  draw();
  draw();
  expect(thumb()).toBeUndefined();
  expect(visible("row-0")).toBe(true);
  ui.dispose();
});

it("buttons, toggles and sliders honor opt-in icon hooks, narrow layouts and disabled states", () => {
  const { ui } = fixture();
  const iconHook = vi.fn();
  const onClick = vi.fn();
  const onToggle = vi.fn();
  const onSlide = vi.fn();

  ui.hits = [];
  // Narrow icon button (40 px) draws icon cleanly and stays actionable.
  ui.button(
    "narrow-icon",
    "Long label",
    { x: 8, y: 8, w: 40, h: 36 },
    onClick,
    {
      icon: iconHook,
    },
  );
  expect(iconHook).toHaveBeenCalledOnce();
  ui.hits.find((h) => h.id === "narrow-icon")!.action!();
  expect(onClick).toHaveBeenCalledOnce();

  // Disabled toggle & slider suppress mutations.
  ui.toggle(
    "dis-toggle",
    "Maglock",
    false,
    { x: 8, y: 52, w: 180, h: 34 },
    onToggle,
    {
      disabled: true,
    },
  );
  ui.hits.find((h) => h.id === "dis-toggle")!.action!();
  expect(onToggle).not.toHaveBeenCalled();

  ui.slider(
    "dis-slider",
    "Gain",
    0.5,
    { x: 8, y: 92, w: 180, h: 52 },
    onSlide,
    undefined,
    {
      disabled: true,
    },
  );
  expect(ui.hits.find((h) => h.id === "dis-slider")!.change).toBeUndefined();
  expect(ui.hits.find((h) => h.id === "dis-slider")!.disabled).toBe(true);
  ui.dispose();
});

it("fits the complete entry masthead inside the card before fonts settle", () => {
  const { ui } = fixture();
  const paint = vi.fn();
  ui.ctx.fillText = paint;
  ui.ctx.measureText = () => ({ width: 900 }) as TextMetrics;
  drawMasthead(ui, 0, 0, 67, 426);
  expect(paint).toHaveBeenCalledWith(
    "SIDEREAL",
    67 * 1.2,
    -67 * 0.035,
    426 - 67 * 1.2,
  );
  ui.dispose();
});

it("service windows share touch sizing and block dismissal while pending", () => {
  const { ui } = fixture();
  let pending = true;
  const close = vi.fn();
  const view = createServiceWindow(
    () => ({
      title: "EVA suit",
      pending,
      rows: [{ kind: "button", id: "seal", text: "Seal helmet", run() {} }],
    }),
    close,
  );
  ui.pointerType = "touch";
  const render = () => {
    ui.hits = [];
    ui.panels = [];
    view.draw(ui);
    return ui.hits.find((h) => h.id === "service-close")!;
  };
  const first = render();
  expect(first.disabled).toBe(true);
  expect(first.rect.h).toBeGreaterThanOrEqual(44);
  expect(ui.hits.find((h) => h.id === "seal")!.rect.h).toBeGreaterThanOrEqual(
    44,
  );
  view.close();
  expect(close).not.toHaveBeenCalled();
  pending = false;
  render().action!();
  expect(close).toHaveBeenCalledOnce();
  ui.dispose();
});

it("repaints delayed choices and confirmations in their trigger's current theme", () => {
  const { ui, key } = fixture();
  const place = { colors: { primary: "#fb8d34" } };
  const own = { colors: { primary: "#13bdff" } };
  const painted: unknown[] = [];
  const panel = ui.panel.bind(ui);
  vi.spyOn(ui, "panel").mockImplementation((...args) => {
    painted.push(wornSkin());
    panel(...args);
  });
  const refresh = () => {
    ui.fluid = true;
    ui.invalidate();
    ui.paint();
  };
  ui.looks = { place, own };
  const r = { x: 24, y: 14, w: 214, h: 36 };
  ui.draw = () =>
    ui.dress("place", () => {
      ui.select("grade", "Grade", ["All", "Rare"], "All", r, () => {});
      ui.button("reset", "Reset", { ...r, y: 70 }, () => {}, {
        confirmation: {
          title: "Reset?",
          message: "Restore defaults",
          accept: "Reset",
        },
      });
    });
  refresh();
  key("Enter");
  refresh();
  expect(painted.at(-1)).toBe(place);
  key("Escape");
  ui.focus = "reset";
  refresh();
  key("Enter");
  refresh();
  expect(painted.at(-1)).toBe(place);
  ui.looks = undefined;
  refresh();
  expect(painted.at(-1)).toBe(undefined);
  expect(wornSkin()).toBe(undefined);
  ui.dispose();
});

it("leaves long warnings readable without putting scrolling in the action order", () => {
  const { ui, key } = fixture();
  const accept = vi.fn();
  ui.openDialog({
    title: "Leave?",
    message: "Cargo left in the bay will be lost. ".repeat(18),
    onAccept: accept,
  });
  const refresh = () => {
    ui.fluid = true;
    ui.invalidate();
    ui.paint();
  };
  refresh();
  const thumb = () => ui.hits.find((h) => h.id === "dialog-body-thumb")!.rect.y;
  const start = thumb();
  key("PageDown");
  refresh();
  expect(thumb()).toBeGreaterThan(start);
  expect(ui.focus).toBe("dialog-cancel");
  key("PageUp");
  refresh();
  expect(thumb()).toBe(start);
  key("Tab");
  key("Enter");
  expect(accept).toHaveBeenCalledOnce();
  ui.dispose();
});

it("dresses scene menus like personal windows and respects a themed parent", () => {
  const { ui } = fixture();
  const own = { colors: { primary: "#13bdff" } };
  const place = { colors: { primary: "#fb8d34" } };
  const painted: unknown[] = [];
  vi.spyOn(ui, "panel").mockImplementation(() => {
    painted.push(wornSkin());
  });
  const show = () =>
    drawItemActions(ui, {
      anchor: { x: 16, y: 28, w: 0, h: 0 },
      entries: [{ id: "open", label: "Open", action: () => {} }],
      close() {},
    });
  ui.looks = { own, place };
  show();
  expect(wornSkin()).toBeUndefined();
  ui.dress("place", show);
  ui.looks = undefined;
  show();
  expect(painted).toEqual([own, place, undefined]);
  ui.dispose();
});
