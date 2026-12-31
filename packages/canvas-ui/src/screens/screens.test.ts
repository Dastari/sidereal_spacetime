import {
  canvasPixels,
  type GlassSize,
  fitScreen,
  glassPixels,
  useView,
  LEAST_LETTER_PX,
} from "@sidereal/content/screen-fit";
import {
  briefingFaults,
  type BriefingReading,
} from "@sidereal/content/screen-briefings";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { signFontMetrics } from "@sidereal/content/station-sign-text";
import { stationWays } from "@sidereal/content/station-wayfinding";
import type { ScreenTheme, WorldScreen } from "@sidereal/content/world-screens";
import { wornSkin } from "@sidereal/ui/theme";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { PadCommand } from "../gamepad";
import { createScreenPage, type ScreenKey, type ScreenView } from "./glass";
import { createBriefingSource } from "./pages/briefing";
import { createMapSource } from "./pages/map";
import { createPowerSource } from "./pages/power";
import type { ShipSystemsState } from "../ship-systems";
import {
  SAMPLE_BRIEFINGS,
  SAMPLE_PAGES,
  SAMPLE_SIZES,
  sampleScreen,
  sampleSource,
} from "./samples";
import { drawSheet, type ScreenSheet } from "./sheet";
import { createSheetView } from "./sheet-view";

/** A canvas that draws nothing, with the letter widths of the real fonts. */
function paper() {
  const said: string[] = [];
  const width = (font: string, text: string) => {
    const size = Number.parseFloat(/([\d.]+)px/.exec(font)![1]!);
    if (font.includes("Geist")) return text.length * 0.6 * size;
    // The wide face of the titles.
    if (font.includes("Orbitron")) return text.length * 0.88 * size;
    const { advance } = font.includes("Fira")
      ? signFontMetrics.body
      : signFontMetrics.label;
    let em = 0;
    for (const char of text)
      em += (advance as Record<string, number>)[char] ?? 0.6;
    return em * size;
  };
  const own: Record<string, unknown> = {
    font: "10px x",
    measureText: (text: string) => ({ width: width(own.font as string, text) }),
    fillText: (text: string) => void said.push(text),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  const g = new Proxy(own, {
    get: (o, key) => (key in o ? o[key as string] : () => {}),
    set: (o, key, value) => ((o[key as string] = value), true),
  });
  return { g: g as unknown as CanvasRenderingContext2D, said };
}

beforeEach(() => {
  let now = 0;
  // The kit paints at most thirty times a second.
  vi.spyOn(performance, "now").mockImplementation(() => (now += 50));
  vi.stubGlobal("window", {
    ...{ innerWidth: 900, innerHeight: 600 },
    ...{ addEventListener() {}, removeEventListener() {} },
  });
  vi.stubGlobal("document", {
    fonts: { ready: Promise.resolve() },
    createElement: () => ({ getContext: () => paper().g }),
  });
  vi.stubGlobal(
    "Path2D",
    class {
      addPath() {}
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(
  page: string,
  size: GlassSize,
  theme: ScreenTheme,
  viewer: WorldScreen["viewer"] = "own",
  view?: () => ScreenView,
  still = true,
) {
  const { g, said } = paper(),
    faults: string[] = [],
    leave = vi.fn(),
    source = sampleSource(page, () => host.ui?.invalidate()),
    makeView = vi.fn(view ?? (() => createSheetView(source, leave))),
    screen = sampleScreen(size, theme, page, viewer);
  const host = createScreenPage({
    ...{ view: makeView, leave, reducedMotion: () => still },
    room: () => source.room(),
    watch: {
      small: (text, px) => faults.push(`"${text}" at ${px}`),
      cut: (text) => faults.push(`"${text}" is cut`),
    },
  });
  const paint = () => {
    said.length = 0;
    host.ui?.invalidate();
    host.paint(
      g,
      canvasPixels(size, viewer === "own" ? "use" : "room"),
      screen,
      0,
    );
  };
  paint();
  const press = (id: string) => {
    const ui = host.ui!,
      { rect } = [...ui.hits].reverse().find((h) => h.id === id)!,
      at = {
        x: (rect.x + rect.w / 2) * ui.scale,
        y: (rect.y + rect.h / 2) * ui.scale,
      };
    host.input!({ kind: "move", ...at, button: 0 } as never);
    host.input!({ kind: "down", ...at, button: 0 } as never);
    host.input!({ kind: "up", ...at, button: 0 } as never);
    paint();
  };
  const keys = () =>
    host.ui!.hits.filter((h) => !h.surface && !h.disabled).map((h) => h.id);
  return { screen, host, said, faults, leave, makeView, press, keys, paint };
}

test("letters keep 14 real pixels on every glass and monitor, or are left out", () => {
  for (const size of SAMPLE_SIZES) {
    for (const height of [1080, 720]) {
      const real = glassPixels(size, "use", {
          width: (height * 16) / 9,
          height,
        }),
        fit = fitScreen(size, "use");
      expect((fit.least * real.height) / fit.height).toBeGreaterThanOrEqual(
        LEAST_LETTER_PX,
      );
    }
    const real = glassPixels(size, "room", { width: 1920, height: 1080 }),
      room = fitScreen(size, "room");
    if (room.least < Infinity)
      expect((room.least * real.height) / room.height).toBeGreaterThanOrEqual(
        LEAST_LETTER_PX,
      );
  }
});

test("a glass in use stays whole over the key for leaving, in every window", () => {
  for (const size of SAMPLE_SIZES)
    for (const [aspect, foot] of [
      [16 / 9, 0],
      [16 / 9, 60 / 1080],
      [16 / 9, 60 / 640],
      [2.1, 60 / 360],
      [9 / 19, 60 / 800],
    ] as const) {
      const { highM, downM } = useView(size, aspect, foot),
        high = size.heightM / highM,
        middle = 0.5 - downM / highM;
      // From the upper edge of the view to the free part, and from side to side.
      expect(middle - high / 2, size.id).toBeGreaterThan(0.019);
      expect(middle + high / 2).toBeLessThan(1 - foot + 1e-9);
      expect(size.widthM / (highM * aspect)).toBeLessThan(0.941);
    }
});

test("the letters of a flat glass are about as large as those of the others", () => {
  const letter = (id: string) => {
    const size = SAMPLE_SIZES.find((s) => s.id === id)!,
      real = glassPixels(size, "use", { width: 1920, height: 1080 }),
      fit = fitScreen(size, "use");
    return (fit.least * real.height) / fit.height;
  };
  expect(letter("machine")).toBeGreaterThan(letter("centre") * 0.95);
  // Every lane, how it stands and the keys all are on its first page.
  const { said } = open(
    "machine-lanes",
    SAMPLE_SIZES.find(({ id }) => id === "machine")!,
    "plain",
  );
  expect(said).toEqual(
    expect.arrayContaining(["1 IRON INGOT", "3 GLASS PANES", "Full window"]),
  );
  expect(said).not.toContain("1/2");
});

test("wall actions keep their words on every glass, including beside page keys (#2142)", () => {
  for (const size of SAMPLE_SIZES)
    for (const pages of [false, true]) {
      const run = vi.fn();
      const page = open("shop", size, "plain", "own", () =>
        createSheetView(
          {
            room: () => ({ title: "Shop", icon: "store" }),
            sheet: () => ({
              id: "parts",
              title: "Shop",
              back: run,
              text: pages ? "Parts ".repeat(400) : "Parts",
              keys: [
                {
                  id: "destination",
                  label: "Change ship",
                  icon: "chevron-right",
                  run,
                },
                { id: "buy", label: "Buy 1", icon: "cart", run },
              ],
            }),
          },
          run,
        ),
      );
      expect(page.said, size.id).toEqual(
        expect.arrayContaining(["Change ship", "Buy 1"]),
      );
      page.press("key-destination");
      expect(run).toHaveBeenCalledTimes(1);
    }
});

// Three kinds of letters: usual, a wider face for titles on controls with slanted ends,
// and one width for all.
for (const theme of ["plain", "federation", "amber"] as const)
  test(`no page in the ${theme} look has small or cut text`, () => {
    const wrong: string[] = [];
    for (const { id: page } of SAMPLE_PAGES)
      for (const size of SAMPLE_SIZES) {
        const where = `${page} ${size.id}`;
        for (const viewer of ["nobody", "busy"] as const)
          wrong.push(
            ...open(page, size, theme, viewer).faults.map(
              (f) => `${where} ${viewer}: ${f}`,
            ),
          );
        // Every page one step away, then every one behind the first tiles.
        const first = open(page, size, theme);
        let roomDone = false;
        wrong.push(...first.faults.map((f) => `${where}: ${f}`));
        for (const id of first.keys()) {
          // One room of a map is like the others.
          if (id === "screen-close" || (id.startsWith("map-room-") && roomDone))
            continue;
          roomDone ||= id.startsWith("map-room-");
          const next = open(page, size, theme);
          next.press(id);
          const deeper = next.keys().find((key) => key.startsWith("tile-"));
          if (id.startsWith("tile-") && deeper) next.press(deeper);
          wrong.push(...next.faults.map((f) => `${where} ${id}: ${f}`));
        }
      }
    expect([...new Set(wrong)]).toEqual([]);
  });

test("private instrument pages fit every glass and disappear with the visible part or grant", () => {
  for (const size of SAMPLE_SIZES)
    for (const theme of ["plain", "federation", "amber"] as const) {
      const state: ShipSystemsState = {
        ready: true,
        name: "Ship",
        status: "",
        error: "",
        pending: "",
        budget: [],
        issues: [],
        engines: Array.from({ length: 7 }, (_, i) => ({
          id: "engine-" + i,
          label: "Bow starboard thruster " + (i + 1),
          connected: true,
          enabled: true,
        })),
        canInspect: false,
        readings: [
          { label: "Hottest drive", value: "100% of limit", short: "100%" },
          { label: "Oxygen stored", value: "144.25 crew-h" },
        ],
        instruments: [
          {
            id: "plant",
            mountId: "mount:plant",
            name: "Air unit 1",
            figures: [
              { label: "Air delivered", value: "172.5 L/s" },
              {
                label: "Filter wear",
                value: "75% · Patch kit to service",
                short: "75%",
              },
              { label: "Regulator", value: "4.25 crew-h/h" },
              { label: "Water", value: "1.23 L" },
              { label: "Motor", value: "82.2 °C" },
              { label: "Oxygen maker", value: "12.25 crew-h/h" },
            ],
          },
          {
            id: "oxygen",
            mountId: "mount:oxygen-0",
            name: "Oxygen 1",
            figures: [
              { label: "Oxygen", value: "12.65 crew-h", meter: 0.65 },
              { label: "Regulator", value: "0.35 crew-h/h" },
            ],
          },
          {
            id: "jet",
            mountId: "mount:engine-0",
            name: "RCS 1",
            figures: [
              { label: "Engine heat", value: "80%", meter: 0.8 },
              { label: "Thrust", value: "50%", meter: 0.5 },
            ],
          },
        ],
      };
      const source = createPowerSource(
        () => state,
        () => undefined,
        { power: vi.fn() },
        { change: vi.fn(), window: vi.fn() },
      );
      const page = open("power", size, theme, "own", () =>
        createSheetView(source, vi.fn()),
      );
      expect(source.room()).toEqual({
        title: "Power",
        icon: "bolt",
        tone: "good",
      });
      expect(source.sheet().figure?.value).toBe("No data");
      expect(source.sheet().tiles?.[1]).toMatchObject({
        label: "RCS 1",
        description: "Bow starboard thruster 1, On",
      });
      if (!page.keys().includes("tile-readings")) page.press("key-next");
      page.press("tile-readings");
      const inline = source.sheet().tiles!.slice(-2);
      expect(
        inline.map(({ label, value, share, run }) => [
          label,
          value,
          share,
          !!run,
        ]),
      ).toEqual([
        ["RCS 1 heat", "80%", 0.8, false],
        ["RCS 1 thrust", "50%", 0.5, false],
      ]);
      for (let i = 0; i < 2 && !page.keys().includes("tile-meter-plant"); i++)
        page.press("key-next");
      page.press("tile-meter-plant");
      const words = [...page.said];
      for (let i = 1; i < 6 && page.keys().includes("key-next"); i++) {
        page.press("key-next");
        words.push(...page.said);
      }
      expect(words).toContain("82.2 °C");
      expect(page.faults, size.id + " " + theme).toEqual([]);
      state.instruments![0]!.figures = [
        { label: "Air delivered", value: "50 L/s" },
      ];
      expect(source.sheet().id).toBe("readings");
      expect(source.sheet().tiles?.some((t) => t.run)).toBe(false);
      page.paint();
      for (let i = 0; i < 5 && page.keys().includes("key-next"); i++)
        page.press("key-next");
      expect(page.faults, size.id + " " + theme).toEqual([]);
      state.instruments = [];
      expect(source.sheet().id).toBe("readings");
      state.readings = [];
      state.engines = [];
      expect(source.sheet().id).toBe("power");
      expect(source.sheet().tiles).toEqual([]);
    }
});

test("the last gauge keeps company without repeating or dropping a reading", () => {
  const tiles = Array.from({ length: 13 }, (_, i) => ({
    id: String(i),
    label: "Drive " + (i + 1),
    value: 31 + i + "%",
    share: (31 + i) / 100,
  }));
  const page = open(
    "power",
    SAMPLE_SIZES.find((s) => s.id === "systems")!,
    "plain",
    "own",
    () =>
      createSheetView(
        {
          sheet: () => ({
            id: "readings",
            title: "Readings",
            icon: "bolt",
            tiles,
          }),
          room: () => ({ title: "Power", icon: "bolt" }),
        },
        vi.fn(),
      ),
  );
  const seen: string[] = [];
  for (let i = 0; i < tiles.length; i++) {
    const values = page.said.filter((word) => word.endsWith("%"));
    expect(values.length).toBeGreaterThan(1);
    seen.push(...values);
    if (!page.keys().includes("key-next")) break;
    page.press("key-next");
  }
  expect(seen).toEqual(tiles.map((t) => t.value));
});

test("touch keeps its identity and the wheel turns a long sheet on the glass", () => {
  const page = open("shop", SAMPLE_SIZES[4], "plain", "own", () =>
    createSheetView(
      {
        room: () => ({ title: "Shop", icon: "store" }),
        sheet: () => ({
          id: "list",
          title: "Shop",
          icon: "store",
          tiles: Array.from({ length: 32 }, (_, i) => ({
            id: String(i),
            label: String(i),
            run() {},
          })),
        }),
      },
      () => {},
    ),
  );
  const { host } = page;
  host.input!({
    kind: "down",
    button: 0,
    x: 1,
    y: 1,
    pointerType: "touch",
    pointerId: 42,
  });
  expect(host.ui!.pointerType).toBe("touch");
  host.input!({
    kind: "up",
    button: 0,
    x: 1,
    y: 1,
    pointerType: "touch",
    pointerId: 42,
  });
  const before = page.keys();
  host.input!({ kind: "wheel", x: 20, y: 25, by: 100 });
  page.paint();
  expect(page.keys()).not.toEqual(before);
});

test("another player's screen shows that it is in use and nothing of theirs", () => {
  const { said, makeView } = open("shop", SAMPLE_SIZES[4], "plain", "busy");
  expect(makeView).not.toHaveBeenCalled();
  expect(said).toEqual(["SHOP", "In use"]);
});

test("a glass that gets a larger canvas in use is painted on that one", () => {
  const { host, said } = open("shop", SAMPLE_SIZES[4], "plain", "nobody"),
    larger = paper(),
    size = SAMPLE_SIZES[4];
  said.length = 0;
  host.paint(
    larger.g,
    canvasPixels(size, "use"),
    sampleScreen(size, "plain", "shop"),
    0,
  );
  expect(larger.said).toContain("Rifles");
  expect(said).toEqual([]);
});

test("a drill leaves the open shop on the same selection with its controls and way out", () => {
  const page = open("shop", SAMPLE_SIZES[4], "plain");
  page.press("tile-kind-Rifles");
  const keys = page.keys();
  page.screen.alert = true;
  page.screen.warning = { drill: true, evacuation: true, arrow: 6 };
  page.paint();
  expect(page.said).toContain("DRILL · WAY OUT");
  expect(page.keys()).toEqual(keys);
  expect(page.faults).toEqual([]);
  page.screen.alert = false;
  page.screen.warning = undefined;
  page.paint();
  expect(page.said).toContain("RIFLES");
  expect(page.said).not.toContain("DRILL · WAY OUT");
  expect(page.makeView).toHaveBeenCalledOnce();
  page.press("screen-close");
  expect(page.leave).toHaveBeenCalledOnce();
});

test("press a tile, go back, and leave with Escape", () => {
  const page = open("shop", SAMPLE_SIZES[4], "corsair");
  page.press("tile-kind-Rifles");
  expect(page.said).toContain("RIFLES");
  // Like the browser's event, whose values are not its own: a copy is empty.
  const pressed = (key: string, code: string): ScreenKey =>
      Object.create({
        ...{ key, code, repeat: false },
        ...{ shiftKey: false, ctrlKey: false, metaKey: false, altKey: false },
      }),
    escape = pressed("Escape", "Escape");
  // Who walks away leaves: the page does not keep the keys for walking.
  for (const key of ["w", "a", "s", "d"])
    expect(page.host.key(pressed(key, `Key${key.toUpperCase()}`))).toBe(false);
  page.host.key(escape);
  page.paint();
  expect(page.said).not.toContain("RIFLES");
  expect(page.leave).not.toHaveBeenCalled();
  page.host.key(escape);
  expect(page.leave).toHaveBeenCalledOnce();
  // The player's own interface keeps its look.
  expect(wornSkin()).toBeUndefined();
});

test("a controller chooses a tile, presses it, goes back and leaves", () => {
  vi.stubGlobal(
    "KeyboardEvent",
    class {
      constructor(type: string, of: object) {
        Object.assign(this, of, { type, preventDefault() {} });
        Object.assign(this, { stopImmediatePropagation() {} });
      }
    },
  );
  const page = open("shop", SAMPLE_SIZES[4], "corsair"),
    pad = (...commands: PadCommand[]) =>
      commands.forEach((command) => {
        page.host.pad(command);
        page.paint();
      });
  pad("right");
  const first = page.host.ui!.focus;
  expect(page.keys()).toContain(first);
  pad("right");
  expect(page.host.ui!.focus).not.toBe(first);
  page.host.ui!.focus = "tile-kind-Rifles";
  pad("confirm");
  expect(page.said).toContain("RIFLES");
  pad("back");
  expect(page.said).not.toContain("RIFLES");
  expect(page.leave).not.toHaveBeenCalled();
  pad("back");
  expect(page.leave).toHaveBeenCalledOnce();
});

test("a briefing says nothing before it was read, and fits when it was", () => {
  const briefing = SAMPLE_BRIEFINGS.pirates;
  let now: BriefingReading = { state: "unread" };
  const read = vi.fn(),
    source = createBriefingSource(briefing, {
      ...{ reading: () => now, read, change() {} },
    }),
    page = open("unread", SAMPLE_SIZES[4], "plain", "own", () =>
      createSheetView(source, () => {}),
    );
  expect(page.said.join(" ")).not.toContain(briefing.headline);
  expect(source.room()).toEqual({ title: "Pirates", icon: "warning" });
  page.press("key-read");
  expect(read).toHaveBeenCalledOnce();
  now = { state: "read", briefing };
  page.paint();
  expect(page.said).toContain(briefing.headline);
  for (const each of Object.values(SAMPLE_BRIEFINGS))
    expect(briefingFaults(each)).toEqual([]);
});

test("an old terminal tells each line of its list once, and others tell none", () => {
  for (const [theme, still, told] of [
    ["riftjack", false, 3],
    ["riftjack", true, 0],
    ["plain", false, 0],
  ] as const) {
    const line = vi.fn(),
      source = {
        sheet: () => ({
          ...{ id: "list", title: "List", icon: "dash" as const },
          tiles: ["One", "Two", "Three"].map((label) => ({ id: label, label })),
        }),
        room: () => ({ title: "List", icon: "dash" as const }),
      },
      page = open(
        ...(["shop", SAMPLE_SIZES[4], theme, "own"] as const),
        () => createSheetView(source, () => {}, line),
        still,
      );
    for (let i = 0; i < 12; i++) page.paint();
    expect(line).toHaveBeenCalledTimes(told);
  }
});

test("what one gets and what one can do stay together on a glass of any shape", () => {
  for (const [widthM, heightM] of [
    [3.76, 1.78],
    [2.16, 1.215],
    [1.04, 0.68],
    [0.352, 0.362],
    [0.62, 1.04],
    [0.4, 1.1],
  ] as const) {
    const page = open("jobs", { widthM, heightM }, "federation");
    expect(page.said, `${widthM} x ${heightM}`).toContain("600 cr");
    expect(page.said).toContain("Take it");
    expect(page.faults).toEqual([]);
  }
});

test("the panel of a larger machine works for the lane that is chosen", () => {
  const { said, press, keys, paint } = open(
    "machine-lanes",
    SAMPLE_SIZES[2],
    "plain",
  );
  // Straight on its card, and the others go on.
  press("act-lane-2");
  expect(said).toEqual(
    expect.arrayContaining(["Working", "Paused", "Done", "Go on", "New order"]),
  );
  press("card-lane-3");
  expect(said).toEqual(expect.arrayContaining(["LANE 3", "Done", "Start"]));
  press("key-back");
  paint();
  expect(keys()).toContain("card-lane-1");
});

test("the range and switchboard share their window actions and keep their settings private", () => {
  const switches = sampleSource("switches", () => {});
  switches.sheet().tiles![0]!.run!();
  expect(switches.sheet().keys![0]!.label).toBe("Switch off");
  switches.sheet().keys![0]!.run();
  expect(switches.sheet().keys![0]!.label).toBe("Switch on");
  expect(switches.room()).toEqual({ title: "Power", icon: "bolt" });
  const arena = sampleSource("drones", () => {});
  arena.sheet().tiles!.find((t) => t.id === "count")!.run!();
  arena.sheet().tiles![1]!.run!();
  arena.sheet().keys![0]!.run();
  expect(arena.sheet().headline).toContain("2 in the arena");
  expect(arena.room()).toEqual({ title: "Arena", icon: "drone" });
});

test("the bedside page never puts readings on the room or busy picture", () => {
  const size = SAMPLE_SIZES.find((s) => s.id === "monitor.medical")!;
  const personal = open("vitals", size, "medical");
  expect(personal.said).toContain("78 / 100");
  for (const viewer of ["busy", "nobody"] as const) {
    const other = open("vitals", size, "medical", viewer);
    expect(other.makeView).not.toHaveBeenCalled();
    expect(other.said.join(" ")).not.toMatch(/78|16%/);
  }
});

test("a map looks for the ways to all rooms only once somebody uses it", () => {
  const ways = stationWays(KEYSTONE_PLAN),
    next = vi.fn(ways.next),
    map = createMapSource(
      { ...ways, next },
      { wing: "main", deck: 2, room: "arrivals", at: [130, 123] },
      () => {},
      { change() {} },
    );
  map.room();
  expect(next).not.toHaveBeenCalled();
  const { extra } = map.sheet();
  expect(extra).toHaveLength(3);
  const asked = next.mock.calls.length;
  expect(asked).toBeGreaterThan(3);
  map.sheet();
  expect(next).toHaveBeenCalledTimes(asked);
});

test("a room pressed on the map leads back to the map, by its key and by Escape", () => {
  const { host, leave, press, keys, paint } = open(
      "map",
      { widthM: 0.65, heightM: 0.36 },
      "plain",
    ),
    room = () => keys().find((id) => id.startsWith("map-room-"));
  press(room()!);
  expect(keys()).toContain("key-stop");
  press("key-back");
  expect(room()).toBeDefined();
  press(room()!);
  host.key(Object.create({ key: "Escape", code: "Escape", repeat: false }));
  paint();
  expect(room()).toBeDefined();
  expect(leave).not.toHaveBeenCalled();
});

test("a map is as high as the glass where its keys have room beside it", () => {
  const ui = open("map", { widthM: 0.81, heightM: 0.29 }, "plain").host.ui!,
    r = { x: 14, y: 50, w: 776, h: 226 },
    heightOf = (more: Partial<ScreenSheet>) => {
      let h = 0;
      drawSheet(
        ui,
        r,
        {
          ...{ id: "map", title: "Map", headline: "Hangar 2" },
          ...{ picture: (_, part) => (h = part.h), pictureShape: 1.4 },
          keys: [{ id: "find", label: "Find a place", run: () => {} }],
          ...more,
        },
        { page: 0, turn: () => {} },
      );
      return h;
    };
  expect(heightOf({})).toBe(r.h);
  // The way back stands below the map, and a picture of goods keeps its place.
  expect(heightOf({ back: () => {} })).toBeLessThan(r.h - 40);
  expect(heightOf({ pictureShape: undefined })).toBeLessThan(r.h - 40);
});

test("the wide berth board shows all nine locations and keeps the player's ship controls private", () => {
  const size = { widthM: 3.76, heightM: 1.78 };
  const board = open("ships", size, "federation");
  board.press("tab-berths");
  expect(board.keys()).not.toContain("key-next");
  for (const id of ["1A", "2A", "3A", "4A", "5A", "1B", "2B", "3B", "4B"])
    expect(board.said).toContain(id);
  expect(board.said).toContain("3 of 9 free");
  board.screen.highPx = 186;
  board.paint();
  expect(board.keys()).not.toContain("key-next");
  expect(board.said).toContain("4B");
  expect(board.faults).toEqual([]);
  board.press("tab-ships");
  expect(board.said).toContain("WAYFARER");
  const busy = open("ships", size, "federation", "busy");
  expect(busy.keys()).toEqual([]);
  expect(busy.said).not.toContain("WAYFARER");
});
