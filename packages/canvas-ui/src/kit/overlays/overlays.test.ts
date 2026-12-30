import { afterEach, expect, test, vi } from "vitest";
import { drawActionTip, overActionTip } from "./action-tip";
import type { CanvasUI } from "../../toolkit";
import { kitFixture } from "../test-fixture";
import {
  createCommandPalette,
  createShortcutOverview,
} from "./command-palette";
import { createAlertDialog, createDialog, createSheet } from "./dialog";
import { drawSettingList } from "../forms/setting-list";
import { drawEdgeSheet, edgeSheetRect } from "./edge-sheet";
import { createLightbox } from "./lightbox";
import {
  createRadialMenu,
  drawContextMenu,
  drawMenu,
  drawMenubar,
  drawMenuButton,
  menuFromActions,
  menuIsOpen,
  toggleMenu,
  type MenuEntry,
} from "./menu";
import { createPopover, drawHoverCard, drawTooltip } from "./popover";
import { createToasts, drawBanner } from "./toast";
import { createTour } from "./tour";
import { scrollState, scrollView } from "./parts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function page(draw: (ui: CanvasUI) => void, w = 960, h = 640) {
  const f = kitFixture(w, h);
  f.ui.modal = true;
  f.ui.draw = () => draw(f.ui);
  f.paint();
  return f;
}
const box = { x: 20, y: 20, w: 140, h: 36 };

function itemMenu() {
  const calls: string[] = [];
  let grid = false;
  const entries = (): MenuEntry[] => [
    { id: "use", label: "Use", action: () => calls.push("use") },
    {
      id: "sell",
      label: "Sell",
      disabledReason: "Dock first",
      action: () => calls.push("sell"),
    },
    {
      kind: "submenu",
      id: "move",
      label: "Move to",
      entries: [
        { id: "hold", label: "Hold", action: () => calls.push("hold") },
      ],
    },
    {
      kind: "check",
      id: "grid",
      label: "Grid",
      checked: grid,
      change: (v) => (grid = v),
    },
    {
      id: "scrap",
      label: "Scrap",
      danger: true,
      action: () => calls.push("scrap"),
    },
  ];
  const f = page((ui) => drawMenuButton(ui, "item", "Item", box, entries()));
  return { ...f, calls, grid: () => grid };
}

test("a menu runs a command with the mouse and closes", () => {
  const f = itemMenu();
  f.click("item");
  f.click("Use");
  expect(f.calls).toEqual(["use"]);
  expect(f.ui.hasOverlay()).toBe(false);
});

test("menu keys skip nothing by accident, open submenus and return focus", () => {
  const f = itemMenu();
  f.key("Tab");
  f.key("Enter");
  expect(f.ui.focus).toBe("item-menu-use");
  f.key("m");
  expect(f.ui.focus).toBe("item-menu-move");
  f.key("ArrowRight");
  expect(f.ui.focus).toBe("item-menu-move-hold");
  f.key("ArrowLeft");
  expect(f.has("item-menu-move-hold")).toBe(false);
  expect(f.ui.focus).toBe("item-menu-move");
  f.key("ArrowRight");
  f.key("Enter");
  expect(f.calls).toEqual(["hold"]);
  expect(f.ui.focus).toBe("item");
});

test("a check stays open, and a disabled row says why and does nothing", () => {
  const f = itemMenu();
  f.click("item");
  f.click("Grid");
  expect(f.grid()).toBe(true);
  expect(f.ui.hasOverlay()).toBe(true);
  expect(f.find("Sell").a11y?.description).toBe("Dock first");
  f.click("Sell");
  expect(f.calls).toEqual([]);
  f.key("Escape");
  expect(f.ui.hasOverlay()).toBe(false);
});

test("a context menu opens at the pointer and from the keyboard", () => {
  const chosen: string[] = [];
  const f = page((ui) =>
    drawContextMenu(
      ui,
      "pod",
      [{ id: "scan", label: "Scan", action: () => chosen.push("scan") }],
      {
        area: { x: 100, y: 100, w: 200, h: 100 },
        label: "Pod",
      },
    ),
  );
  f.pointer("pointerdown", 150, 150, { button: 2 });
  f.pointer("pointerup", 150, 150, { button: 2 });
  f.paint();
  expect(f.find("Scan").rect.x).toBeGreaterThanOrEqual(150);
  f.click("Scan");
  f.key("Tab");
  f.key("F10", { shiftKey: true });
  f.key("Enter");
  expect(chosen).toEqual(["scan", "scan"]);
});

test("the menu bar moves between menus with the arrow keys", () => {
  const entry = (id: string): MenuEntry => ({
    id,
    label: id,
    action: () => {},
  });
  const f = page((ui) =>
    drawMenubar(ui, "bar", { x: 0, y: 0, w: 500, h: 34 }, [
      { id: "file", label: "File", entries: [entry("save")] },
      { id: "off", label: "Off", disabled: true, entries: [entry("never")] },
      { id: "view", label: "View", entries: [entry("grid")] },
    ]),
  );
  f.click("File");
  expect(f.has(f.find("save").id)).toBe(true);
  f.key("ArrowRight");
  expect(f.find("grid")).toBeTruthy();
  expect(() => f.find("save")).toThrow();
});

test("existing item actions become menu entries", () => {
  const entries = menuFromActions([
    { id: "a", label: "A", action: () => {} },
    {
      id: "b",
      label: "B",
      dividerBefore: true,
      checked: true,
      action: () => {},
    },
  ] as never);
  expect(entries.map((e) => e.kind ?? "item")).toEqual([
    "item",
    "separator",
    "check",
  ]);
});

test("a radial menu picks by direction and refuses disabled items", () => {
  const picked: string[] = [];
  let menu: ReturnType<typeof createRadialMenu> | undefined;
  const f = page((ui) => {
    menu ??= createRadialMenu(ui, "orders");
    menu.draw([
      { id: "up", label: "Up", icon: "ship", action: () => picked.push("up") },
      {
        id: "right",
        label: "Right",
        icon: "ship",
        disabledReason: "Out of range",
        action: () => picked.push("right"),
      },
      {
        id: "down",
        label: "Down",
        icon: "ship",
        action: () => picked.push("down"),
      },
      {
        id: "left",
        label: "Left",
        icon: "ship",
        action: () => picked.push("left"),
      },
    ]);
  });
  menu!.open(480, 320);
  f.paint();
  f.clickAt(480 + 95, 320);
  expect(picked).toEqual([]);
  if (!menu!.isOpen()) menu!.open(480, 320);
  f.paint();
  f.clickAt(480, 320 + 95);
  expect(picked).toEqual(["down"]);
  expect(menu!.isOpen()).toBe(false);
  menu!.open(480, 320);
  f.paint();
  f.key("Escape");
  expect(menu!.isOpen()).toBe(false);
});

test("a popover holds controls and gives focus back", () => {
  let pop: ReturnType<typeof createPopover> | undefined;
  let done = 0;
  const f = page((ui) => {
    pop ??= createPopover(ui, "limit");
    ui.button("open", "Open", box, () => pop!.toggle("open"));
    pop.draw({
      width: 200,
      title: "Limit",
      draw: (r) => {
        ui.button("apply", "Apply", { ...r, h: 30 }, () => done++);
        return 30;
      },
    });
  });
  f.key("Tab");
  f.key("Enter");
  expect(pop!.isOpen()).toBe(true);
  f.click("apply");
  expect([done, pop!.isOpen()]).toEqual([1, true]);
  f.key("Escape");
  expect(pop!.isOpen()).toBe(false);
  expect(f.ui.focus).toBe("open");
});

test("a tooltip waits, follows focus and never takes input", () => {
  vi.useFakeTimers();
  const shown = vi.fn();
  const f = page((ui) => {
    ui.button("scan", "Scan", box, () => {});
    if (drawTooltip(ui, "scan", { title: "Scan contacts", shortcut: "q" }))
      shown();
  });
  f.pointer("pointermove", 40, 30);
  f.paint();
  expect(shown).not.toHaveBeenCalled();
  f.advance(500);
  f.paint();
  expect(shown).toHaveBeenCalled();
  expect(f.ui.hits.filter((h) => !h.disabled).map((h) => h.id)).toEqual([
    "scan",
  ]);
});

test("a hover card stays while the pointer is on it and then closes", () => {
  vi.useFakeTimers();
  let open = false;
  const f = page((ui) => {
    ui.button("ship", "Wren", { x: 20, y: 20, w: 100, h: 30 }, () => {});
    open = drawHoverCard(ui, "ship", {
      title: "Wren",
      rows: [{ label: "Crew", value: "2" }],
    });
  });
  f.pointer("pointermove", 40, 30);
  f.paint();
  f.advance(500);
  f.paint();
  expect(open).toBe(true);
  f.pointer("pointermove", 180, 40);
  f.paint();
  f.advance(400);
  f.paint();
  expect(open).toBe(true);
  f.pointer("pointermove", 800, 600);
  f.paint();
  f.advance(400);
  f.paint();
  expect(open).toBe(false);
});

function formDialog(props: { alert?: boolean; unsaved?: boolean } = {}) {
  let dialog: ReturnType<typeof createDialog> | undefined;
  const calls: string[] = [];
  const f = page((ui) => {
    dialog ??= createDialog(ui, "form");
    ui.button("open", "Open", box, () => dialog!.open());
    ui.button("under", "Under", { x: 0, y: 500, w: 100, h: 40 }, () =>
      calls.push("under"),
    );
    dialog.draw({
      title: "Form",
      ...props,
      actions: [
        {
          id: "check",
          label: "Check",
          stay: true,
          action: () => calls.push("check"),
        },
        { id: "ok", label: "OK", action: () => calls.push("ok") },
      ],
      onClose: () => calls.push("closed"),
      draw: () => 60,
    });
  });
  f.click("open");
  return { ...f, calls, dialog: () => dialog! };
}
test("a dialog blocks the page, keeps Tab inside and closes on its actions", () => {
  const f = formDialog();
  f.clickAt(50, 520);
  expect(f.calls).not.toContain("under");
  if (!f.dialog().isOpen()) f.click("open");
  for (let i = 0; i < 8; i++) {
    f.key("Tab");
    expect(f.ui.focus.startsWith("form")).toBe(true);
  }
  f.click("Check");
  expect(f.dialog().isOpen()).toBe(true);
  f.click("OK");
  expect(f.dialog().isOpen()).toBe(false);
  expect(f.calls).toContain("ok");
});
test("unsaved changes ask before the dialog closes", () => {
  const f = formDialog({ unsaved: true });
  f.key("Escape");
  expect(f.dialog().isOpen()).toBe(true);
  expect(f.calls).not.toContain("closed");
});
test("an alert dialog needs its phrase and ignores an outside press", () => {
  let ask: ReturnType<typeof createAlertDialog> | undefined;
  const accept = vi.fn();
  const f = page((ui) => {
    ask ??= createAlertDialog(ui, "scrap");
    ui.button("open", "Open", box, () => ask!.open());
    ask.draw({
      title: "Scrap?",
      message: "Gone for good.",
      phrase: "WREN",
      acceptLabel: "Scrap",
      accept,
    });
  });
  f.click("open");
  f.clickAt(5, 600);
  expect(ask!.isOpen()).toBe(true);
  f.click("Scrap");
  expect(accept).not.toHaveBeenCalled();
  f.type("WREN");
  f.click("Scrap");
  expect(accept).toHaveBeenCalledTimes(1);
  expect(ask!.isOpen()).toBe(false);
});

test("a sheet closes on Escape, and a non-modal one leaves the page usable", () => {
  let sheet: ReturnType<typeof createSheet> | undefined;
  let under = 0,
    modal = true;
  const f = page((ui) => {
    sheet ??= createSheet(ui, "s");
    ui.button("under", "Under", box, () => under++);
    sheet.draw({ title: "Cargo", modal, size: 300, draw: () => 40 });
  });
  sheet!.open();
  f.paint();
  f.click("under");
  expect(under).toBe(0);
  sheet!.open();
  f.paint();
  f.key("Escape");
  expect(sheet!.isOpen()).toBe(false);
  modal = false;
  sheet!.open();
  f.paint();
  f.click("under");
  expect([under, sheet!.isOpen()]).toEqual([1, true]);
});

test("a sheet at the edge holds settings for the mouse and the keyboard", () => {
  const change = vi.fn(),
    close = vi.fn();
  const f = page((ui) => {
    const { page: r } = drawEdgeSheet(ui, "s", { title: "Settings", close });
    drawSettingList(ui, r, [
      { kind: "head", label: "Picture" },
      {
        ...{ kind: "switch", id: "glow", label: "Glow", on: true, change },
        reset: () => change("usual"),
      },
      // An own mix: none of the choices is marked.
      {
        ...{ kind: "choice", id: "fog", label: "Fog", value: "mix", change },
        options: ["low", "full"].map((value) => ({ value, label: value })),
      },
      {
        ...{ kind: "switch", id: "off", label: "Stars", on: true, change },
        blocked: "Not available.",
      },
    ]);
  });
  const sheet = edgeSheetRect(f.ui);
  expect(sheet.x + sheet.w).toBe(960);
  for (const { rect } of f.ui.hits)
    expect(rect.x).toBeGreaterThanOrEqual(sheet.x);
  f.click("glow");
  f.click("glow-default");
  f.click("fog-full");
  f.click("off");
  expect(change.mock.calls).toEqual([[false], ["usual"], ["full"]]);
  f.ui.focus = "glow";
  f.key("Enter");
  expect(change).toHaveBeenLastCalledWith(false);
  f.click("s-close");
  expect(close).toHaveBeenCalledOnce();
});

test("toasts stack, replace by id, run their action and expire", () => {
  let toasts: ReturnType<typeof createToasts> | undefined;
  const undo = vi.fn();
  const f = page((ui) => {
    toasts ??= createToasts(ui);
    toasts.draw();
  });
  for (let i = 0; i < 5; i++) toasts!.push({ title: `Message ${i}` });
  f.paint();
  expect(toasts!.count).toBe(5);
  toasts!.clear();
  toasts!.push({ id: "job", title: "Smelting", progress: 0.2 });
  toasts!.update("job", { progress: 0.9 });
  expect(toasts!.count).toBe(1);
  for (let i = 0; i < 90; i++) f.paint();
  expect(toasts!.count).toBe(1);
  toasts!.dismiss("job");
  toasts!.undo("Scrapped 12 plates", undo);
  f.paint();
  f.click("Undo");
  expect(undo).toHaveBeenCalledTimes(1);
  expect(toasts!.count).toBe(0);
  toasts!.push({ title: "Docked" });
  for (let i = 0; i < 60; i++) f.paint();
  // The pointer still rests there, so the message waits.
  expect(toasts!.count).toBe(1);
  f.pointer("pointermove", 10, 10);
  for (let i = 0; i < 60; i++) f.paint();
  expect(toasts!.count).toBe(0);
});

test("a banner offers its action and can be dismissed", () => {
  const action = vi.fn(),
    dismiss = vi.fn();
  const f = page((ui) =>
    drawBanner(
      ui,
      "b",
      { x: 0, y: 0, w: 600, h: 0 },
      {
        title: "Not connected",
        tone: "warning",
        actions: [{ id: "show", label: "Show", action }],
        dismiss,
      },
    ),
  );
  f.click("Show");
  f.click("b-dismiss");
  expect([action.mock.calls.length, dismiss.mock.calls.length]).toEqual([1, 1]);
});

test("a tour steps with keys, skips missing targets and reports how it ended", () => {
  const ended = vi.fn();
  let tour: ReturnType<typeof createTour> | undefined;
  const f = page((ui) => {
    tour ??= createTour(ui, "t", { onEnd: ended });
    ui.button("helm", "Helm", box, () => {});
    tour.draw();
  });
  tour!.start([
    { title: "One", text: "Start" },
    { target: "missing", title: "Two", text: "Not here" },
    { target: "helm", title: "Three", text: "Helm" },
  ]);
  f.paint();
  f.key("ArrowRight");
  for (let i = 0; i < 12; i++) f.paint();
  expect(tour!.step).toBe(2);
  f.key("Enter");
  expect(ended).toHaveBeenCalledWith("complete", 2);
  tour!.start([{ title: "One", text: "Start" }]);
  f.paint();
  f.key("Escape");
  expect(ended).toHaveBeenLastCalledWith("skip", 0);
});

test("the command palette searches, runs and remembers", () => {
  const ran: string[] = [];
  const saved: (readonly string[])[] = [];
  let palette: ReturnType<typeof createCommandPalette> | undefined;
  const command = (id: string, label: string, extra = {}) => ({
    id,
    label,
    run: () => ran.push(id),
    ...extra,
  });
  const f = page((ui) => {
    palette ??= createCommandPalette(ui, "p", {
      recent: { load: () => [], save: (ids) => saved.push(ids) },
    });
    palette.draw({
      commands: [
        command("hold", "Open cargo hold"),
        command("map", "Open star map"),
        command("dock", "Dock", { disabledReason: "Too far" }),
      ],
    });
  });
  palette!.open();
  f.paint();
  f.type("star");
  f.key("Enter");
  expect(ran).toEqual(["map"]);
  expect(saved.at(-1)?.[0]).toBe("map");
  expect(palette!.isOpen()).toBe(false);
  palette!.open();
  f.paint();
  f.type("dock");
  f.key("Enter");
  expect(ran).toEqual(["map"]);
  // On a slow page Enter comes before the picture of the text just typed.
  palette!.open();
  f.paint();
  const paint = vi.spyOn(f.ui, "paint").mockImplementation(() => {});
  f.type("hold");
  f.key("Enter");
  paint.mockRestore();
  expect(ran).toEqual(["map", "hold"]);
});

test("the shortcut list opens, filters and closes", () => {
  let list: ReturnType<typeof createShortcutOverview> | undefined;
  const f = page((ui) => {
    list ??= createShortcutOverview(ui, "k");
    list.draw([{ title: "Flight", items: [{ keys: "w", label: "Thrust" }] }]);
  });
  list!.open();
  f.paint();
  f.type("thr");
  f.key("Escape");
  if (list!.isOpen()) f.key("Escape");
  expect(list!.isOpen()).toBe(false);
});

test("the lightbox pages through pictures and closes", () => {
  let light: ReturnType<typeof createLightbox> | undefined;
  const drawn: string[] = [];
  const image = (id: string) => ({
    id,
    title: id,
    width: 100,
    height: 100,
    media: { draw: () => void drawn.push(id) },
  });
  const f = page((ui) => {
    light ??= createLightbox(ui, "l");
    light.draw([image("one"), image("two")]);
  });
  light!.open(0);
  f.paint();
  f.key("ArrowRight");
  expect(f.has("l-next")).toBe(false);
  expect(f.has("l-previous")).toBe(true);
  f.key("Escape");
  expect(light!.isOpen()).toBe(false);
  expect(drawn).toContain("two");
});

test("a tooltip gives way to the menu its control opened", () => {
  vi.useFakeTimers();
  let tip = false;
  const f = page((ui) => {
    ui.button("view", "View", box, () => toggleMenu(ui, "view-menu", "view"));
    tip = drawTooltip(ui, "view", "Change the view");
    drawMenu(ui, "view-menu", [{ id: "grid", label: "Grid", action() {} }]);
  });
  f.pointer("pointermove", 40, 30);
  f.paint();
  f.advance(500);
  f.paint();
  expect(tip).toBe(true);
  f.click("view");
  f.paint();
  f.advance(500);
  f.paint();
  expect(menuIsOpen(f.ui, "view-menu")).toBe(true);
  expect(tip).toBe(false);
});

test("a menu is as wide as its title in spaced capitals", () => {
  const title = "Patrol point 3 of 4",
    drawn: string[] = [];
  const f = page((ui) => {
    ui.button("view", "View", box, () => toggleMenu(ui, "place", "view"));
    drawMenu(ui, "place", [{ id: "go", label: "Go", action() {} }], { title });
  });
  f.ui.ctx.fillText = (text: string) => void drawn.push(text);
  f.click("view");
  f.paint();
  expect(drawn).toContain(title.toUpperCase());
});

test("a finger scrolls a list from the gaps between its rows too", () => {
  const f = kitFixture(400, 300),
    state = scrollState(),
    pressed = vi.fn();
  f.ui.modal = true;
  f.ui.draw = () =>
    scrollView(f.ui, "list", { x: 0, y: 0, w: 300, h: 100 }, state, (c) => {
      f.ui.button("row", "Row", { x: 0, y: c.y, w: 280, h: 40 }, pressed);
      return 400;
    });
  f.paint();
  const swipe = (from: number, pointerType: string) => {
    f.pointer("pointerdown", 100, from, { pointerType });
    // The next picture knows what kind of pointer it is.
    f.paint();
    f.pointer("pointermove", 100, from - 20, { pointerType });
    f.pointer("pointerup", 100, from - 20, { pointerType });
    f.paint();
    return state.offset;
  };
  expect(swipe(80, "mouse")).toBe(0);
  f.pointer("pointermove", 100, 80, { pointerType: "touch" });
  f.paint();
  expect(swipe(80, "touch")).toBe(20);
  state.offset = 0;
  f.paint();
  expect(swipe(30, "touch")).toBe(20);
  expect(pressed).not.toHaveBeenCalled();
  f.pointer("pointerdown", 100, 10, { pointerType: "touch" });
  f.pointer("pointerup", 100, 10, { pointerType: "touch" });
  expect(pressed).toHaveBeenCalledOnce();
});

test("the count opens the other actions without triggering the first one", () => {
  const choose = vi.fn();
  let allowed = true,
    id = "one";
  const f = page((ui) =>
    drawActionTip(ui, "tip", {
      id,
      name: "Locker",
      anchor: box,
      brief: true,
      choose,
      rows: [
        { id: "open", label: "Open locker", key: "E", allowed: true },
        {
          id: "equip",
          label: "Equip",
          allowed,
          why: allowed ? undefined : "Too far away",
        },
        { id: "inspect", label: "Inspect", allowed: true },
      ],
    }),
  );
  f.pointer("pointermove", box.x + box.w + 6, box.y);
  expect(overActionTip(f.ui, "tip", id, box)).toBe(true);
  f.pointer("pointermove", 800, 600);
  expect(overActionTip(f.ui, "tip", id, box)).toBe(false);
  f.click("tip-more-one");
  expect(overActionTip(f.ui, "tip", id, box)).toBe(true);
  expect(choose).not.toHaveBeenCalled();
  allowed = false;
  f.paint();
  f.click("Equip");
  expect(choose).not.toHaveBeenCalled();
  f.click("Inspect");
  expect(choose).toHaveBeenCalledWith("inspect");
  f.click("tip-more-one");
  id = "two";
  f.paint();
  expect(f.ui.hasOverlay()).toBe(false);
  f.click("Open locker");
  expect(choose).toHaveBeenLastCalledWith("open");
});

test("compact tooltip shows verb then quieter name; expanded tooltip moves the name to the heading", () => {
  const rows = [
    {
      id: "open",
      label: "Open",
      object: "Gun locker",
      key: "E",
      allowed: true,
    },
    { id: "lock", label: "Lock", allowed: true },
    {
      id: "take",
      label: "Take",
      object: "5.7 mm rifle",
      key: "X",
      allowed: true,
    },
  ];
  const paintTip = (brief: boolean) => {
    const drawn: { text: string; font: string; color: string }[] = [];
    const f = kitFixture(960, 640);
    f.ui.modal = true;
    f.ui.ctx.fillText = (text: string) => {
      drawn.push({
        text,
        font: f.ui.ctx.font,
        color: String(f.ui.ctx.fillStyle),
      });
    };
    f.ui.draw = () => {
      drawn.length = 0;
      drawActionTip(f.ui, "tip", {
        id: "locker",
        name: "Gun locker",
        anchor: box,
        brief,
        choose() {},
        rows,
      });
    };
    f.paint();
    return { f, drawn };
  };

  const compact = paintTip(true);
  const openVerb = compact.drawn.find((d) => d.text === "OPEN")!;
  const openName = compact.drawn.find((d) => d.text === "GUN LOCKER")!;
  expect(openVerb).toBeDefined();
  expect(openName).toBeDefined();
  expect(openName.color).not.toBe(openVerb.color);
  expect(openName.font).not.toBe(openVerb.font);
  expect(compact.f.find("tip-open").label).toBe("Open gun locker");

  const full = paintTip(false);
  expect(full.drawn.filter((d) => d.text === "GUN LOCKER")).toHaveLength(1);
  expect(full.drawn.map((d) => d.text)).toContain("OPEN");
  expect(full.drawn.map((d) => d.text)).toContain("LOCK");
  expect(full.drawn.map((d) => d.text)).toContain("TAKE");
  expect(full.drawn.map((d) => d.text)).toContain("5.7 mm RIFLE");
  expect(full.f.find("tip-open").label).toBe("Open gun locker");
});
