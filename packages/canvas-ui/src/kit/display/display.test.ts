import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import {
  createCarousel,
  createCopyButton,
  createHoldButton,
  createRichTextReader,
  createSplitButton,
  createTicker,
  drawActionFooter,
  drawActionTile,
  drawAddSlot,
  drawButton,
  drawButtonGroup,
  drawCallout,
  drawCompareSlider,
  drawCooldownButton,
  drawCooldownSweep,
  drawCrewDetails,
  drawCrewSlot,
  drawEmptyState,
  drawEntity,
  drawFloatingAction,
  drawHoloFrame,
  drawIconButton,
  drawImage,
  drawItemCard,
  drawLink,
  drawNamePlate,
  drawPortrait,
  drawSketchPad,
  drawStatusBar,
  drawTag,
  drawToggleButton,
  drawTransport,
  drawTruncatedText,
  formatPlayTime,
  iconNames,
  isKitIcon,
  parseRichText,
  type SketchStroke,
  drawText,
} from ".";
import { autoGrid, createStack, row, wrapRow } from "./layout";
import { initials } from "./avatar";

const r = { x: 20, y: 20, w: 200, h: 40 };
let kit: ReturnType<typeof kitFixture>;
let reduced = false;
beforeEach(() => {
  kit = kitFixture();
  reduced = false;
  kit.ui.reducedMotion = () => reduced;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const show = (draw: () => void) => {
  // Controls take keys inside a window, as they do in the game.
  kit.ui.draw = () => {
    kit.ui.modal = true;
    draw();
  };
  kit.paint();
};

it("resolves every listed icon exactly once", () => {
  expect(iconNames.length).toBeGreaterThanOrEqual(120);
  expect(iconNames.filter((name) => !isKitIcon(name))).toEqual([]);
  expect(new Set(iconNames).size).toBe(iconNames.length);
});

it("presses buttons by mouse and keyboard, but not while disabled or pending", () => {
  const pressed: string[] = [];
  show(() => {
    drawButton(kit.ui, "go", "Go", r, () => pressed.push("go"), {
      icon: "play",
      hint: "KeyR",
    });
    drawButton(
      kit.ui,
      "off",
      "Jump",
      { ...r, y: 80 },
      () => pressed.push("off"),
      { disabled: true, reason: "Needs fuel" },
    );
    drawIconButton(
      kit.ui,
      "busy",
      "refresh",
      "Refresh",
      { ...r, y: 140, w: 40 },
      () => pressed.push("busy"),
      { pending: true },
    );
  });
  kit.click("go");
  kit.click("off");
  kit.click("busy");
  kit.ui.focus = "go";
  kit.key("Enter");
  expect(pressed).toEqual(["go", "go"]);
  expect(kit.find("go").label).toContain("R key");
  expect(kit.find("off").label).toContain("Needs fuel");
  expect(kit.find("busy").a11y?.label).toBe("Refresh");
});

it("reports a toggle's value and changes it", () => {
  let on = false;
  show(() =>
    drawToggleButton(kit.ui, "lights", "Lights", on, r, (v) => (on = v)),
  );
  kit.click("lights");
  expect(on).toBe(true);
  kit.ui.focus = "lights";
  kit.key(" ");
  expect(on).toBe(false);
});

it("moves through a button group with the arrow keys as one tab stop", () => {
  const used: string[] = [];
  show(() =>
    drawButtonGroup(
      kit.ui,
      "view",
      r,
      ["list", "grid", "map"].map((id) => ({
        id,
        label: id,
        selected: id === "list",
        action: () => used.push(id),
      })),
    ),
  );
  const ids = kit.ui.hits.map((h) => h.id);
  kit.ui.focus = ids[0];
  kit.key("ArrowRight");
  expect(kit.ui.focus).toBe(ids[1]);
  kit.key("Enter");
  expect(used).toEqual(["grid"]);
});

it("opens a split menu, runs an item and closes with Escape", () => {
  const used: string[] = [];
  const split = createSplitButton(kit.ui);
  show(() =>
    split.draw("s", "Launch", r, () => used.push("main"), [
      { id: "quiet", label: "Silent", action: () => used.push("quiet") },
      {
        id: "no",
        label: "Escort",
        disabled: true,
        action: () => used.push("no"),
      },
    ]),
  );
  kit.click("s");
  expect(used).toEqual(["main"]);
  const menu = kit.ui.hits.find((h) => h.id !== "s")!.id;
  kit.click(menu);
  expect(split.isOpen()).toBe(true);
  kit.click("Silent");
  expect(used).toEqual(["main", "quiet"]);
  expect(split.isOpen()).toBe(false);
  kit.click(menu);
  kit.key("Escape");
  expect(split.isOpen()).toBe(false);
});

it("confirms a hold only after the full duration", () => {
  let done = 0;
  const hold = createHoldButton(kit.ui);
  show(() => hold.draw("h", "Jettison", r, () => done++, { duration: 800 }));
  kit.pointer("pointermove", 100, 40);
  kit.pointer("pointerdown", 100, 40);
  kit.advance(300);
  kit.paint();
  kit.pointer("pointerup", 100, 40);
  kit.paint();
  expect(done).toBe(0);
  expect(hold.holding()).toBe(false);
  kit.pointer("pointerdown", 100, 40);
  kit.advance(900);
  kit.paint();
  kit.paint();
  kit.pointer("pointerup", 100, 40);
  kit.paint();
  expect(done).toBe(1);
});

it("blocks an ability during its cooldown and without charges", () => {
  let fired = 0;
  let remaining = 3,
    charges = 2;
  show(() =>
    drawCooldownButton(kit.ui, "a", { ...r, w: 60, h: 60 }, () => fired++, {
      icon: "missile",
      label: "Missile",
      remaining,
      duration: 6,
      charges,
    }),
  );
  kit.click("a");
  expect(fired).toBe(0);
  expect(kit.find("a").label).toContain("3.0 seconds");
  remaining = 0;
  kit.paint();
  kit.click("a");
  expect(fired).toBe(1);
  charges = 0;
  kit.paint();
  kit.click("a");
  expect(fired).toBe(1);
  expect(kit.find("a").label).toContain("no charges");
});

it("sweeps a wait over an item slot, and draws nothing once it is over", () => {
  const fillText = vi.fn();
  Object.assign(kit.ui.ctx, { fillText });
  const paint = (remaining: number, duration: number) => {
    fillText.mockClear();
    show(() =>
      drawCooldownSweep(kit.ui, { ...r, w: 60, h: 60 }, remaining, duration),
    );
    kit.paint();
    return fillText.mock.calls.map((call) => String(call[0]));
  };
  expect(paint(12.2, 20)).toContain("13");
  expect(paint(1.44, 20)).toContain("1.4");
  expect(paint(0, 20)).toEqual([]);
  expect(paint(5, 0)).toEqual([]);
});

it("keeps a cooldown counting without other repaints", () => {
  const until = 5000;
  show(() =>
    drawCooldownButton(kit.ui, "a", { ...r, w: 60, h: 60 }, () => {}, {
      icon: "shield",
      label: "Shield",
      remaining: Math.max(0, (until - performance.now()) / 1000),
      duration: 5,
    }),
  );
  kit.advance(1000);
  kit.ui.paint();
  expect(kit.find("a").label).toContain("ready in 3.9");
});

it("leaves no tip behind after a tap", () => {
  show(() =>
    drawIconButton(kit.ui, "one", "scan", "Scan", { ...r, w: 40 }, () => {}),
  );
  const written: string[] = [];
  kit.ui.ctx.fillText = (value: string) => void written.push(value);
  const touch = { pointerType: "touch" };
  kit.pointer("pointerdown", 40, 40, touch);
  kit.pointer("pointerup", 40, 40, touch);
  kit.paint();
  expect(written).not.toContain("Scan");
  kit.pointer("pointermove", 40, 40);
  kit.paint();
  expect(written).toContain("Scan");
});

it("shows one tip at a time, and the reason a control is disabled", () => {
  show(() => {
    drawIconButton(kit.ui, "one", "scan", "Scan", { ...r, w: 40 }, () => {});
    drawIconButton(
      kit.ui,
      "two",
      "repair",
      "Repair",
      { ...r, x: 100, w: 40 },
      () => {},
    );
    drawButton(kit.ui, "off", "Jump", { ...r, y: 200 }, () => {}, {
      disabled: true,
      reason: "Needs fuel",
    });
  });
  const written: string[] = [];
  kit.ui.ctx.fillText = (value: string) => void written.push(value);
  const seen = () => {
    written.length = 0;
    kit.paint();
    return [...new Set(written)];
  };
  kit.pointer("pointermove", 40, 40);
  expect(seen()).toContain("Scan");
  kit.key("Tab");
  kit.key("Tab");
  expect(kit.ui.focus).toBe("two");
  expect(seen()).toContain("Repair");
  expect(seen()).not.toContain("Scan");
  kit.pointer("pointermove", 100, 220);
  expect(seen()).toContain("Needs fuel");
});

it("says whether a copy worked", async () => {
  const written: string[] = [];
  let fail = false;
  const copy = createCopyButton(kit.ui, async (text) => {
    if (fail) throw new Error("denied");
    written.push(text);
  });
  show(() => void copy.draw("c", "KX-4471", r, {}));
  kit.click("c");
  await Promise.resolve();
  await Promise.resolve();
  expect(written).toEqual(["KX-4471"]);
  expect(copy.state()).toBe("copied");
  fail = true;
  kit.advance(2000);
  kit.paint();
  expect(copy.state()).toBe("idle");
  kit.click("c");
  await new Promise((resolve) => setImmediate(resolve));
  expect(copy.state()).toBe("failed");
});

it("presses links, floating actions, tiles, tags and entities", () => {
  const used: string[] = [];
  const say = (id: string) => () => used.push(id);
  show(() => {
    const { ui } = kit;
    drawLink(ui, "link", "Yard", 20, 20, say("link"));
    drawFloatingAction(
      ui,
      "fab",
      { right: 300, bottom: 120 },
      "add",
      "Add",
      say("fab"),
    );
    drawActionTile(
      ui,
      "tile",
      { ...r, y: 140, h: 60 },
      { label: "Repair", value: "84%", action: say("tile") },
    );
    drawTag(ui, "tag", { ...r, y: 220, w: 100, h: 26 }, "Mining", {
      press: say("tag"),
      remove: say("remove"),
    });
    drawEntity(
      ui,
      "nova",
      { ...r, y: 260, h: 52 },
      { kind: "crew", name: "Nova", press: say("nova") },
    );
    drawEntity(
      ui,
      "gone",
      { ...r, y: 320, h: 52 },
      { kind: "crew", name: "Tovin", disabled: true, press: say("gone") },
    );
  });
  for (const id of ["link", "fab", "tile", "tag", "tag-remove", "nova", "gone"])
    kit.click(id);
  expect(used).toEqual(["link", "fab", "tile", "tag", "remove", "nova"]);
  expect(kit.find("tile").label).toContain("84%");
});

it("opens items unless they are locked, and names the reason", () => {
  let picked = 0;
  show(() => {
    drawItemCard(
      kit.ui,
      "drill",
      { ...r, h: 180 },
      { name: "Drill", rarity: "rare", action: () => picked++ },
    );
    drawItemCard(
      kit.ui,
      "core",
      { ...r, x: 240, h: 180 },
      { name: "Core", locked: "Needs licence 4", action: () => picked++ },
    );
  });
  kit.click("drill");
  kit.click("core");
  kit.ui.focus = "drill";
  kit.key("Enter");
  expect(picked).toBe(2);
  expect(kit.find("core").label).toContain("Needs licence 4");
  expect(kit.find("drill").a11y?.label).toBe("Drill, Rare");
});

it("dismisses callouts, grows them with their text, and runs empty state actions", () => {
  const used: string[] = [];
  let short = 0,
    long = 0;
  show(() => {
    short = drawCallout(
      kit.ui,
      "a",
      { ...r, w: 300 },
      { title: "Saved", dismiss: () => used.push("dismiss") },
    );
    long = drawCallout(
      kit.ui,
      "b",
      { ...r, y: 120, w: 300 },
      {
        title: "Low fuel",
        detail: "word ".repeat(40),
        action: { label: "Route", run: () => used.push("route") },
      },
    );
    drawEmptyState(
      kit.ui,
      "e",
      { ...r, y: 380, w: 300, h: 200 },
      {
        title: "Empty",
        action: { label: "Open", run: () => used.push("open") },
      },
    );
  });
  expect(long).toBeGreaterThan(short + 60);
  kit.click("a-dismiss");
  kit.click("b-action");
  kit.click("e-action");
  expect(used).toEqual(["dismiss", "route", "open"]);
});

it("parses the supported text format and leaves the rest as text", () => {
  const blocks = parseRichText(
    "# Title\nOne **bold** and [link](wiki:x)\nsame paragraph\n\n- a\n  - b\n1) c\n- [x] done\n> said\n\n---\n<b>raw</b> a * b",
  );
  expect(blocks.map((b) => b.kind)).toEqual([
    "heading",
    "paragraph",
    "item",
    "item",
    "item",
    "item",
    "quote",
    "rule",
    "paragraph",
  ]);
  expect(blocks[1]).toMatchObject({
    spans: [
      { text: "One " },
      { text: "bold", bold: true },
      { text: " and " },
      { text: "link", href: "wiki:x" },
      { text: " same paragraph" },
    ],
  });
  expect(blocks[3]).toMatchObject({ depth: 1 });
  expect(blocks[4]).toMatchObject({ marker: "1." });
  expect(blocks[5]).toMatchObject({ done: true });
  expect(blocks.at(-1)).toMatchObject({
    spans: [{ text: "<b>raw</b> a * b" }],
  });
});

it("scrolls the reader by wheel and keyboard, and hands links to the caller", () => {
  const links: string[] = [];
  const reader = createRichTextReader(kit.ui);
  const source =
    "[Go](station:orion)\n\n" + "A line of patch notes.\n\n".repeat(60);
  show(() =>
    reader.draw("notes", { ...r, w: 300, h: 160 }, source, {
      onLink: (href) => links.push(href),
    }),
  );
  kit.click("notes-link-0");
  expect(links).toEqual(["station:orion"]);
  const read = () => kit.find("notes").a11y?.valueText;
  expect(read()).toBe("0% read");
  kit.wheel(60, 80, 300);
  expect(read()).not.toBe("0% read");
  expect(kit.has("notes-link-0")).toBe(false);
  kit.ui.focus = "notes";
  kit.key("End");
  expect(read()).toBe("100% read");
  kit.key("Home");
  expect(read()).toBe("0% read");
});

it("shows cut text in full only when it was cut", () => {
  show(() => {
    drawTruncatedText(kit.ui, "short", { ...r, w: 200 }, "Wren");
    drawTruncatedText(
      kit.ui,
      "long",
      { ...r, y: 80, w: 60 },
      "Meridian Dawn salvage",
    );
  });
  expect(kit.has("short")).toBe(false);
  expect(kit.find("long").label).toContain("Meridian Dawn salvage");
});

it("retries a failed image", () => {
  let tries = 0;
  show(
    () =>
      void drawImage(
        kit.ui,
        "i",
        { ...r, h: 160 },
        { status: "error" },
        { retry: () => tries++ },
      ),
  );
  kit.click("i-retry");
  expect(tries).toBe(1);
});

it("changes slides by button, key, swipe and time", () => {
  const carousel = createCarousel(kit.ui);
  const slides = ["A", "B", "C"].map((label) => ({ label, draw: () => {} }));
  let autoplay: number | undefined;
  show(() =>
    carousel.draw("c", { ...r, w: 300, h: 200 }, slides, { autoplay }),
  );
  kit.click("c-next");
  expect(carousel.index()).toBe(1);
  kit.ui.focus = "c";
  kit.key("End");
  expect(carousel.index()).toBe(2);
  kit.key("ArrowRight");
  expect(carousel.index()).toBe(2);
  kit.drag("c", 120, 0);
  expect(carousel.index()).toBe(1);
  kit.drag("c", 10, 0);
  expect(carousel.index()).toBe(1);
  kit.click("c-dot-0");
  expect(carousel.index()).toBe(0);
  autoplay = 1000;
  kit.ui.focus = "";
  kit.pointer("pointermove", 900, 600);
  kit.advance(1500);
  kit.paint();
  expect(carousel.index()).toBe(1);
  reduced = true;
  kit.advance(5000);
  kit.paint();
  expect(carousel.index()).toBe(1);
  expect(kit.has("c-play")).toBe(false);
});

it("compares by drag and arrow key within its limits", () => {
  let value = 0.5;
  show(() =>
    drawCompareSlider(
      kit.ui,
      "cmp",
      { ...r, h: 100 },
      {
        value,
        change: (v) => (value = v),
        before: () => {},
        after: () => {},
      },
    ),
  );
  kit.drag("cmp", 50, 0);
  expect(value).toBeCloseTo(0.75);
  kit.ui.focus = "cmp";
  kit.key("ArrowLeft");
  expect(value).toBeCloseTo(0.73);
  kit.key("End");
  expect(value).toBe(1);
  expect(kit.find("cmp").a11y?.valueText).toBe("100%");
});

it("seeks, mutes and plays, and stays still without a duration", () => {
  const used: unknown[] = [];
  let duration = 100;
  show(() =>
    drawTransport(
      kit.ui,
      "t",
      { x: 20, y: 20, w: 600, h: 52 },
      {
        playing: false,
        position: 50,
        duration,
        volume: 0.5,
        toggle: () => used.push("toggle"),
        seek: (s) => used.push(Math.round(s)),
        setVolume: (v) => used.push(v),
        mute: () => used.push("mute"),
      },
    ),
  );
  kit.click("t-toggle");
  kit.click("t-seek");
  kit.ui.focus = "t-seek";
  kit.key("ArrowRight");
  kit.click("t-mute");
  expect(used).toEqual(["toggle", 50, 55, "mute"]);
  duration = 0;
  kit.paint();
  kit.click("t-seek");
  expect(used).toHaveLength(4);
  expect([
    formatPlayTime(NaN),
    formatPlayTime(65),
    formatPlayTime(3725),
  ]).toEqual(["0:00", "1:05", "1:02:05"]);
});

it("records, undoes and clears drawing strokes", () => {
  let strokes: readonly SketchStroke[] = [];
  show(() =>
    drawSketchPad(kit.ui, "pad", { ...r, w: 300, h: 200 }, strokes, (next) => {
      strokes = next;
    }),
  );
  kit.drag("pad", 40, 10);
  kit.drag("pad", -40, 10);
  expect(strokes).toHaveLength(2);
  expect(strokes[0].length).toBeGreaterThan(1);
  kit.ui.focus = "pad";
  kit.key("z", { ctrlKey: true });
  expect(strokes).toHaveLength(1);
  kit.click("pad-clear");
  expect(strokes).toEqual([]);
});

it("drops the least important status first", () => {
  let w = 600;
  const item = (id: string, priority: number) => ({
    id,
    value: "reading " + id,
    priority,
    press: () => {},
  });
  show(() =>
    drawStatusBar(
      kit.ui,
      { x: 0, y: 0, w, h: 28 },
      {
        left: [item("a", 1), item("b", 3)],
        right: [item("c", 2)],
      },
    ),
  );
  expect(kit.ui.hits).toHaveLength(3);
  w = 240;
  kit.paint();
  expect(kit.ui.hits.map((h) => h.id)).toEqual(["status-b", "status-c"]);
});

it("pages the alert ticker by key and opens the one shown", () => {
  reduced = true;
  const ticker = createTicker(kit.ui);
  const opened: string[] = [];
  const items = ["Breach", "Low fuel"].map((text, i) => ({
    id: String(i),
    text,
  }));
  show(() =>
    ticker.draw("alerts", { ...r, w: 400 }, items, {
      press: (item) => opened.push(item.text),
    }),
  );
  kit.ui.focus = "alerts";
  kit.key("ArrowRight");
  kit.key("Enter");
  expect(opened).toEqual(["Low fuel"]);
});

it("selects crew, adds crew and runs the footer at every width", () => {
  const used: string[] = [];
  const say = (id: string) => () => used.push(id);
  let w = 1200,
    height = 0;
  show(() => {
    const { ui } = kit;
    drawCrewSlot(
      ui,
      "s1",
      { x: 20, y: 20, w: 356, h: 84 },
      { number: 1, name: "Nova", role: "Engineer", level: "Lv. 8" },
      true,
      say("s1"),
    );
    drawAddSlot(
      ui,
      "new",
      { x: 20, y: 120, w: 356, h: 78 },
      { label: "Create", action: say("new") },
    );
    height = drawActionFooter(
      ui,
      { x: 0, w, bottom: 640 },
      ["play", "back", "edit"].map((id) => ({
        id,
        label: id,
        icon: "play",
        action: say(id),
      })),
      { prompt: ["Select"] },
    );
  });
  for (const id of ["s1", "new", "play"]) kit.click(id);
  const wide = height;
  w = 320;
  kit.paint();
  expect(height).toBeGreaterThan(wide);
  for (const hit of kit.ui.hits.filter((h) =>
    ["play", "back", "edit"].includes(h.id),
  ))
    expect(hit.rect.x + hit.rect.w).toBeLessThanOrEqual(320);
  kit.click("edit");
  expect(used).toEqual(["s1", "new", "play", "edit"]);
  expect(kit.find("s1").a11y).toMatchObject({ role: "card", selected: true });
});

it("reports the height crew details need and shows unknown vitals", () => {
  const seen: string[] = [];
  let height = 0;
  show(() => {
    height = drawCrewDetails(
      kit.ui,
      "d",
      { x: 0, y: 0, w: 372, h: 600 },
      {
        name: "Nova",
        facts: [{ icon: "helm", label: "Role", value: "Engineer" }],
        vitals: [
          {
            label: "Shield",
            icon: "shield",
            value: NaN,
            maximum: 0,
            color: "#ffffff",
          },
        ],
        loadout: [],
        equipment: [{ id: "scanner", name: "Scanner", icon: "scan" }],
      },
      (id) => seen.push(id),
    );
  });
  expect(height).toBeGreaterThan(200);
  kit.click("d-scanner");
  expect(seen).toEqual(["scanner"]);
});

it("measures stacks, rows, wraps and grids", () => {
  const stack = createStack({ x: 0, y: 10, w: 100, h: 100 }, 5);
  stack.next(20);
  expect(stack.next(20).y).toBe(35);
  expect(stack.rest().h).toBe(50);
  expect(
    row({ x: 0, y: 0, w: 100, h: 1 }, [20, { grow: 1 }, { grow: 3 }], 0).map(
      (c) => c.w,
    ),
  ).toEqual([20, 20, 60]);
  expect(row({ x: 0, y: 0, w: 50, h: 1 }, [60, 40], 0).map((c) => c.w)).toEqual(
    [30, 20],
  );
  const wrap = wrapRow({ x: 0, y: 0, w: 100, h: 0 }, [60, 60, 200], 20, 10);
  expect(wrap.height).toBe(80);
  expect(wrap.rects[2].w).toBe(100);
  const grid = autoGrid({ x: 0, y: 0, w: 100, h: 0 }, 3, {
    minimum: 40,
    height: 10,
    gap: 10,
  });
  expect([grid.columns, grid.height]).toEqual([2, 30]);
  expect([initials("Ilse van Marr"), initials("nova"), initials(" ")]).toEqual([
    "IM",
    "N",
    "?",
  ]);
});

it("keeps crew slots usable on phones and in low windows", () => {
  const used: string[] = [];
  const keys: string[] = [];
  const grid = {
    hint: "Arrow keys move",
    enter: () => {},
    key: (code: string) => !!keys.push(code),
  };
  for (const [w, h] of [
    [87, 86],
    [224, 62],
    [280, 84],
  ]) {
    show(() => {
      drawCrewSlot(
        kit.ui,
        "s1",
        { x: 20, y: 20, w, h },
        { number: 1, name: "Nova", role: "Engineer" },
        false,
        () => used.push("s1"),
        { grid },
      );
      drawAddSlot(
        kit.ui,
        "new",
        { x: 20, y: 130, w, h },
        {
          label: "Create new crew",
          short: "Create",
          grid,
          action: () => used.push("new"),
        },
      );
    });
    kit.click("s1");
    kit.click("new");
    expect(kit.find("s1").label).toBe("Slot 1, Nova, Engineer");
    expect(kit.find("new").label).toBe("Create new crew");
  }
  expect(used).toHaveLength(6);
  kit.ui.focus = "s1";
  kit.key("ArrowRight");
  expect(keys).toContain("ArrowRight");
});

it("draws stage marks without taking the pointer from the character", () => {
  show(() => {
    drawHoloFrame(kit.ui, { x: 20, y: 20, w: 200, h: 300 });
    drawHoloFrame(kit.ui, { x: 20, y: 20, w: 0, h: 0 });
    drawNamePlate(kit.ui, { x: 20, y: 330, w: 200, h: 50 }, { name: "Nova" });
    drawPortrait(kit.ui, { x: 240, y: 20, w: 74, h: 80 });
    drawPortrait(kit.ui, { x: 240, y: 20, w: 0, h: 0 });
  });
  expect(kit.ui.hits).toHaveLength(0);
});

it("text tries smaller sizes before it is cut", () => {
  const { ui } = kitFixture();
  const shown = vi.spyOn(ui, "text");
  // Every size measures the same here, so a wide font stands for size 15.
  vi.spyOn(ui, "measureWidth").mockImplementation(
    (font: string, text: string) =>
      text.length * (/\b1[45]px/.test(font) ? 10 : 6),
  );
  drawText(ui, "Rare earth concentrate", 0, 0, {
    size: 15,
    least: 13,
    width: 150,
  });
  expect(shown.mock.lastCall?.[0]).toBe("Rare earth concentrate");
  expect(shown.mock.lastCall?.[3]).toBe(13);
  drawText(ui, "Rare earth concentrate", 0, 0, { size: 15, width: 150 });
  expect(shown.mock.lastCall?.[0]).toMatch(/…$/);
});
