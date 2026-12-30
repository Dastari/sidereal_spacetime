import { afterEach, expect, it, vi } from "vitest";
import { kitFixture, touchScreen } from "./kit/test-fixture";
import {
  createTacticalMap,
  routeLabel,
  type ChartView,
  type Survey,
} from "./tactical-map";
import type { CanvasUI } from "./toolkit";
import type { GameUIState, GameUIActions } from "./index";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("scopes and releases survey subscriptions, leaving the helm unblocked before engaging", () => {
  const ui = {
    invalidate: vi.fn(),
    modal: false,
    keyboard: false,
  } as unknown as CanvasUI;
  const dispose = vi.fn(),
    autopilot = vi.fn(() => expect(ui.modal).toBe(false));
  const map = createTacticalMap(ui, {
    chart: () => ({ dispose }),
    autopilot,
  } as unknown as GameUIActions);
  const tactical = {
    scope: "wren",
    characterId: "a",
    systemId: "sys",
    canPilot: true,
    active: false,
  };
  const state = {
    x: 0,
    y: 0,
    tactical,
    connected: true,
    status: "ready",
  } as GameUIState;
  map.show(state);
  expect(ui.modal).toBe(true);
  map.draw({ ...state, connected: false });
  expect(map.open).toBe(false);
  map.show(state);
  map.togglePilot();
  map.close();
  expect(dispose).toHaveBeenCalledTimes(2);
  expect(autopilot).toHaveBeenCalledOnce();
  expect(
    routeLabel({ ...tactical, waypoint: { x: 100, y: 0 } }, { x: 0, y: 0 }),
  ).toContain("090°");
  expect(
    routeLabel({ ...tactical, waypoint: { x: -100, y: 0 } }, { x: 0, y: 0 }),
  ).toContain("270°");
});

const tactical = {
  scope: "a",
  characterId: "a",
  systemId: "sys",
  canPilot: true,
  active: false,
};
const fed = {
  id: "fed",
  name: "Orion Crest",
  yourWar: false,
  theirWar: false,
  yours: 0,
  theirs: 0,
};
const base = {
  x: 0,
  y: 0,
  shipName: "Bastion",
  reducedMotion: true,
  connected: true,
  status: "ready",
  destinations: [],
  tactical,
} as unknown as GameUIState;
/** The chart on a real interface, with every text it paints. */
function open(
  actions: Partial<GameUIActions>,
  first: Partial<GameUIState>,
  size = [1000, 640],
) {
  const f = kitFixture(...(size as [number, number]));
  const words: string[] = [],
    heights = new Map<string, number[]>(),
    lefts = new Map<string, number>(),
    boxes: { text: string; x: number; y: number; w: number }[] = [],
    circles: number[][] = [];
  const text = f.ui.text.bind(f.ui);
  vi.spyOn(f.ui, "text").mockImplementation((...a) => {
    words.push(a[0]);
    lefts.set(a[0], a[1]);
    // The fixture gives every letter seven pixels.
    boxes.push({ text: a[0], x: a[1], y: a[2], w: a[0].length * 7 });
    heights.set(a[0], [...(heights.get(a[0]) ?? []), a[2]]);
    return text(...a);
  });
  Object.assign(f.ui.ctx, {
    arc: (x: number, y: number, r: number) => circles.push([x, y, r]),
  });
  const chart = createTacticalMap(f.ui, actions as GameUIActions);
  let state = { ...base, ...first } as GameUIState;
  f.ui.draw = () => {
    // One picture only.
    boxes.length = 0;
    chart.draw(state);
  };
  const show = (patch: Partial<GameUIState> = {}) => {
    state = { ...state, ...patch };
    words.length = circles.length = 0;
    heights.clear();
    f.paint();
    return words;
  };
  chart.show(state);
  show();
  const menu = (x: number, y: number) => {
    f.pointer("pointermove", x, y);
    f.pointer("pointerdown", x, y, { button: 2 });
    f.pointer("pointerup", x, y, { button: 2 });
    show();
  };
  return {
    ...f,
    click: (id: string) => f.click(id),
    chart,
    show,
    words,
    heights,
    lefts,
    circles,
    boxes,
    menu,
  };
}

it("keeps the 500 m grid out of Scan and Close at 960 by 540", () => {
  const { boxes, find } = open(
    {
      chart: () => ({
        detail: new Map(),
        overview: new Map(),
        ready: true,
        focus: vi.fn(),
        dispose: vi.fn(),
        scanner: {
          arcs: [
            {
              x: 100000,
              y: 100000,
              arcDeg: 120,
              boresightRad: 0,
              rangeM: 3000,
            },
          ],
          gravity: [],
          echoes: [],
        },
      }),
    },
    { x: 100000, y: 100000 },
    [960, 540],
  );
  const scan = find("chart-scan").rect,
    close = find("chart-exit").rect;
  const top = boxes.filter((b) => b.y < 18 && b.text.endsWith(" km"));
  expect(top.some((b) => b.text === "100 km")).toBe(true);
  for (const label of top) {
    expect(label.x).toBeGreaterThan(scan.x + scan.w);
    expect(label.x + label.w).toBeLessThan(close.x);
  }
});

it("polls the contacts without repainting until one of them is new or moved a pixel", () => {
  let now = 1000;
  const chartContacts = vi.fn<NonNullable<GameUIActions["chartContacts"]>>(
    () => [],
  );
  const { chart } = open({ chartContacts }, {});
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const empty = chart.revision();
  now += 100;
  expect(chart.revision()).toBe(empty);
  const contact = {
    ...{ shipId: "s", x: 2, y: 3, heading: 0, name: "ship" },
    ...{ faction: "", hostile: false, atWar: false },
  };
  const next = (x: number) => {
    chartContacts.mockReturnValue([{ ...contact, x }]);
    now += 100;
    return chart.revision();
  };
  const seen = next(2);
  expect(seen).not.toBe(empty);
  expect(next(2.001)).toBe(seen);
  expect(next(900)).not.toBe(seen);
});

it("a flying ship moves the chart in whole pixels, and its distances by themselves", () => {
  const { chart } = open({}, {}),
    at = (x: number, more = {}) =>
      ({
        ...base,
        ...more,
        x,
        y: 0,
        tactical: { ...base.tactical!, waypoint: { x: 900, y: 0 } },
      }) as GameUIState;
  expect(chart.differs(at(0), at(0.1, { speed: 20 }))).toBeUndefined();
  expect(chart.differs(at(0), at(0.6))).toBe("words");
  expect(chart.differs(at(0), at(40))).toBe("chart");
  expect(chart.differs(at(0), at(0, { heading: 90 }))).toBe("chart");
});

it("moves with every picture only while a sensor ping runs over it", () => {
  let now = 1000;
  const chartPings = vi.fn<NonNullable<GameUIActions["chartPings"]>>(() => []);
  const { chart } = open({ chartPings }, {});
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const still = chart.revision();
  now += 16;
  expect(chart.revision()).toBe(still);
  chartPings.mockReturnValue([{ x: 0, y: 0, front: 900, light: 0.8 }]);
  const runs = chart.revision();
  now += 16;
  expect(chart.revision()).not.toBe(runs);
  chartPings.mockReturnValue([]);
  const over = chart.revision();
  now += 16;
  expect(chart.revision()).toBe(over);
});

it("tracks the broadcast station and the saved bilateral verdict through Show all, war and withdrawal", () => {
  const sentinel = { factionId: "fed", distanceM: 6000, x: 6000, y: 0 };
  const { show, click, circles } = open({}, {
    factions: { rows: [fed], sentinel },
  } as Partial<GameUIState>);
  expect(show()).not.toContain("NORE  ·  6 km");
  click("chart-fit");
  expect(show()).toEqual(
    expect.arrayContaining(["NORE  ·  6 km", "ORION CREST  ·  At peace"]),
  );
  const verdict = (update: Partial<typeof fed> & { hostile?: boolean }) =>
    show({ factions: { rows: [{ ...fed, ...update }], sentinel } });
  expect(verdict({ hostile: true })).toContain("ORION CREST  ·  Hostile");
  // The reach of a hostile station, 400 m at the fitted scale.
  expect(
    circles.some(
      ([x, , r]) => x > 500 && Math.abs(r - (400 * (1000 - 144)) / 6000) < 0.01,
    ),
  ).toBe(true);
  for (const war of [{ theirWar: true }, { yourWar: true }])
    expect(verdict(war)).toContain("ORION CREST  ·  AT WAR");
  expect(verdict({ theirs: -75 })).toContain("ORION CREST  ·  Hostile");
  expect(verdict({ theirs: -74 })).toContain("ORION CREST  ·  At peace");
  expect(show({ factions: undefined })).not.toContain("NORE  ·  6 km");
});

it("sets waypoints from the menu of a place, a contact, an echo or the station", () => {
  const waypoint = vi.fn(),
    sentinelWaypoint = vi.fn();
  const contact = {
    shipId: "other",
    heading: 0,
    name: "High Pad",
    x: -320,
    y: 240,
    faction: "Independent",
    hostile: true,
    atWar: false,
  };
  const echo = {
    ...contact,
    contactId: "far",
    x: 0,
    y: 4500,
    channel: "EM",
    platform: false,
    station: false,
  };
  const survey = {
    detail: new Map(),
    overview: new Map(),
    focus: vi.fn(),
    dispose: vi.fn(),
    ready: true,
    scanner: {
      arcs: [{ x: 0, y: 0, arcDeg: 120, boresightRad: 0, rangeM: 6000 }],
      gravity: [],
      echoes: [echo],
    },
  } satisfies Survey;
  const chartContacts = vi.fn(() => [contact]);
  const { show, click, clickAt, find, has, menu, words } = open(
    { waypoint, sentinelWaypoint, chartContacts, chart: () => survey },
    {
      destinations: [
        { id: "planet", name: "Cers", x: 1e6, y: 0, kind: "planet" },
      ],
      factions: {
        rows: [fed],
        sentinel: { factionId: "fed", distanceM: 850, x: 850, y: 0 },
      },
    } as Partial<GameUIState>,
  );
  expect(find("chart-plot").rect).toEqual({ x: 0, y: 0, w: 1000, h: 640 });
  menu(300, 250);
  expect(waypoint).not.toHaveBeenCalled();
  click("Set waypoint");
  expect(waypoint).toHaveBeenCalledWith({ x: -800, y: 280 });
  // The station is 850 m to starboard at four metres per pixel.
  clickAt(712.5, 320);
  click("Set approach waypoint");
  expect(sentinelWaypoint).toHaveBeenCalledOnce();
  clickAt(420, 260);
  expect(show()).toContain("Independent  ·  Hostile");
  click("Set waypoint");
  expect(waypoint).toHaveBeenLastCalledWith({ x: -320, y: 240 });
  // A contact that leaves takes its menu with it.
  menu(420, 260);
  expect(has("chart-menu-waypoint")).toBe(true);
  chartContacts.mockReturnValue([]);
  expect(show()).not.toContain("High Pad");
  show();
  expect(has("chart-menu-waypoint")).toBe(false);
  click("chart-scan");
  expect(show()).toContain("EM · ~4.5 km");
  const range = (2 * 6032) / (640 - 132);
  menu(500, 320 - 4500 / range);
  click("Set waypoint");
  expect(waypoint).toHaveBeenLastCalledWith({ x: 0, y: 4500 });
  // Nobody knows whose it is, and a rock is nobody's.
  Object.assign(echo, { faction: "Unknown", hostile: false });
  expect(show()).toContain("Unknown");
  Object.assign(echo, { channel: "Rock" });
  expect(show()).toContain("ROCK · ~4.5 km");
  expect(words).not.toContain("Unknown");
  survey.scanner.echoes = [];
  expect(show()).not.toContain("EM · ~4.5 km");
  click("chart-fit");
  show();
  expect(words).toContain("CERS");
});
it("offers the autopilot and clears the waypoint from the panel of the way", () => {
  const waypoint = vi.fn(),
    autopilot = vi.fn();
  for (const size of [
    [1000, 640],
    [390, 844],
  ]) {
    const { click, chart, find, show } = open(
      { waypoint, autopilot },
      { tactical: { ...tactical, waypoint: { x: 1000, y: 0 } } },
      size,
    );
    expect(show()).toContain("1 km  ·  090°");
    for (const id of ["chart-pilot", "chart-clear", "chart-exit", "chart-in"]) {
      const { x, w } = find(id).rect;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + w).toBeLessThanOrEqual(size[0]);
    }
    click("chart-clear");
    expect(waypoint).toHaveBeenLastCalledWith();
    click("chart-pilot");
    expect(chart.open).toBe(false);
  }
  expect(autopilot).toHaveBeenCalledTimes(2);
});

it("opens the place menu on a phone, by the right button and by a tap", () => {
  for (const kind of ["mouse", "touch"]) {
    const { show, has, pointer } = open({}, {}, [390, 844]);
    const at = { button: kind === "mouse" ? 2 : 0, pointerType: kind };
    pointer("pointermove", 234, 500, at);
    pointer("pointerdown", 234, 500, at);
    pointer("pointerup", 234, 500, at);
    show();
    expect(has("chart-menu-waypoint")).toBe(true);
  }
});

it("shows public stations without scanning and marks you and your docked ship while inside a station", () => {
  const space = open(
    {},
    {
      shipName: "TEAL",
      tactical: {
        ...tactical,
        stations: [
          {
            id: "station-keystone",
            kind: "station",
            name: "Keystone",
            x: 240,
            y: 0,
          },
        ],
      },
    },
  );
  expect(space.show()).toContain("KEYSTONE");

  const inside = open(
    {},
    {
      shipName: "Keystone",
      tactical: {
        ...tactical,
        stations: [
          {
            id: "station-keystone",
            kind: "station",
            name: "Keystone",
            x: 0,
            y: 0,
          },
        ],
        onStation: {
          stationId: "station-keystone",
          stationName: "Keystone",
          playerName: "Mira Vance",
          dockedShip: {
            id: "ship-teal",
            name: "TEAL",
            x: 12,
            y: 40,
            heading: Math.PI / 2,
          },
        },
      },
    },
  );
  const shown = inside.show();
  expect(shown).toContain("You");
  expect(shown).toContain("TEAL");
  expect(shown).toContain("KEYSTONE");
});

it("shows a station a whole star system away with its distance, and sets a course to it", () => {
  const courseTo = vi.fn();
  const { show, click, clickAt } = open(
    { courseTo },
    {
      tactical: {
        ...tactical,
        stations: [
          { id: "k", kind: "station", name: "Keystone", x: 24.8e6, y: 0 },
        ],
      },
    },
  );
  click("chart-fit");
  expect(show()).toEqual(expect.arrayContaining(["KEYSTONE", "24,800 km"]));
  // Everything known fits between margins of 72 pixels.
  clickAt(1000 - 72, 320);
  click("Set course");
  expect(courseTo).toHaveBeenCalledWith("k");
});

it("keeps the names of two places on one spot apart, and calls neither a waypoint", () => {
  const gate = { x: 6e5, y: 5.5e5 };
  const { show, click, words, heights, lefts } = open(
    {},
    {
      x: -3e8,
      tactical: {
        ...tactical,
        // The bar with range and bearing says this one, so any "Waypoint" is on the chart.
        ...{ waypoint: gate, stage: "Cruising" },
        stations: [
          { id: "k", kind: "station", name: "Keystone", x: 0, y: 0 },
          { id: "g", kind: "gate", name: "Far Gate", ...gate },
          { id: "s", kind: "station", name: "Edge", x: 6e8, y: 0 },
        ],
      },
    },
  );
  click("chart-fit");
  show();
  // Only the bar with the autopilot, at the bottom, may say it.
  for (const y of heights.get("Waypoint") ?? []) expect(y).toBeGreaterThan(500);
  // On both sides of the one spot.
  expect(lefts.get("KEYSTONE")! - lefts.get("FAR GATE")!).toBeGreaterThan(80);
  expect(words).toContain("EDGE");
});

it("keeps the rocks of a ping in their place, names only a few, and leaves nothing when its light is out", () => {
  const rock = (i: number, x: number, y: number, pingS = 3) => ({
      ...{ contactId: "rock" + i, x, y, pingS, channel: "Rock" },
      ...{ faction: "Unknown", hostile: false, atWar: false },
      ...{ platform: false, station: false },
    }),
    survey = {
      ...{ detail: new Map(), overview: new Map(), ready: true },
      ...{ focus: vi.fn(), dispose: vi.fn() },
      scanner: { arcs: [], gravity: [], echoes: [rock(1, 400, 400)] },
    } satisfies Survey,
    { show, words, menu, has } = open({ chart: () => survey }, {}),
    rocks = () => [...new Set(words.filter((w) => w.includes("ROCK")))];
  expect(rocks()).toEqual(["ROCK · ~600 m"]);
  // Four metres to a pixel: the second one is in the same spot.
  survey.scanner.echoes = [rock(1, 400, 400), rock(2, 440, 400)];
  show();
  expect(rocks()).toEqual(["2 ROCKS · ~600 m"]);
  survey.scanner.echoes = [0, 1, 2, 3, 4, 5].map((i) =>
    rock(i, 300 * (i % 3) - 900, i < 3 ? 400 : 700),
  );
  show();
  expect(rocks()).toEqual([]);
  // Each can still be pointed at, where it really is.
  menu(500 - 900 / 4, 320 - 400 / 4);
  expect(show()).toContain("ROCK · ~1 km");
  expect(has("chart-menu-waypoint")).toBe(true);
  // The server takes them away a moment after their light is gone.
  survey.scanner.echoes = [rock(1, 400, 400, 0)];
  show();
  show();
  expect(rocks()).toEqual([]);
});

it("moves the name of a station aside for the marks of a ping once, and not back when they are gone", () => {
  const survey = {
      ...{ detail: new Map(), overview: new Map(), ready: true },
      ...{ focus: vi.fn(), dispose: vi.fn() },
      scanner: { arcs: [], gravity: [], echoes: [] as object[] },
    },
    stations = [{ id: "k", kind: "station", name: "Keystone", x: 0, y: 800 }],
    { show, boxes } = open(
      { chart: () => survey as unknown as Survey },
      { tactical: { ...tactical, stations } as GameUIState["tactical"] },
    ),
    name = () => {
      const { x, y } = boxes.find((b) => b.text === "KEYSTONE")!;
      return { x, y };
    },
    first = name();
  // A wreck in the middle of that name, four metres to a pixel.
  survey.scanner.echoes = [
    {
      ...{ contactId: "w", channel: "Wreck", pingS: 3, faction: "Unknown" },
      ...{ x: (first.x - 465) * 4, y: (320 - first.y - 6) * 4 },
      ...{ hostile: false, atWar: false, platform: false, station: false },
    },
  ];
  show();
  const aside = name();
  expect(aside).not.toEqual(first);
  survey.scanner.echoes = [];
  show();
  expect(name()).toEqual(aside);
});

it("writes no name over another on a phone, and always that of the own ship and of the task (#1868)", () => {
  // A dozen things within a few hundred metres, with 25 metres to a pixel.
  const at = (i: number) => ({
      x: Math.round(Math.cos(i * 2.4) * i * 160),
      y: Math.round(Math.sin(i * 2.4) * i * 160),
    }),
    contacts = [1, 2, 3, 4].map((i) => ({
      ...{ shipId: "s" + i, name: "Hauler " + i, faction: "Orion Crest" },
      ...{ hostile: false, atWar: false, heading: 0, ...at(i) },
    })),
    stations = [
      { id: "k", kind: "station" as const, name: "Keystone", ...at(5) },
      { id: "g", kind: "gate" as const, name: "Far Gate", ...at(6) },
      { id: "o", kind: "station" as const, name: "Outpost", ...at(7) },
    ],
    crowd = {
      ...tactical,
      waypoint: at(8),
      stations,
      finds: [
        { id: "w", name: "Wake", note: "Just now", heading: 0, ...at(9) },
      ],
      leads: [
        {
          ...{ id: "ice", name: "Pirates in the ice", ...at(10) },
          ...{ radiusM: 900, note: "2 facts", ageS: 7200 },
        },
      ],
    },
    task = { x: -900, y: 100, lines: ["Hand over the parcel"] },
    { chart, show, words, boxes } = open(
      { chartContacts: () => contacts },
      { objective: task, tactical: crowd },
      [390, 844],
    ),
    check = () => {
      const seen = boxes.filter((b) => b.text && b.y > 56 && b.y < 844 - 56);
      for (const [i, a] of seen.entries())
        for (const b of seen.slice(i + 1))
          expect(
            a.x + a.w <= b.x ||
              b.x + b.w <= a.x ||
              a.y + 14 <= b.y ||
              b.y + 14 <= a.y,
            JSON.stringify([a, b]),
          ).toBe(true);
    };
  for (const across of [3000, 5000, 20000, 60000]) {
    chart.show(
      { ...base, objective: task, tactical: crowd },
      { x: 0, y: 0, across },
    );
    show();
    check();
    expect(words).toContain("BASTION");
    // From far away the task has the mark of the nearest place, and its name.
    expect(words).toContain(
      across < 9000 ? "Hand over the parcel" : "FAR GATE",
    );
  }
  // From far away there is no room for all of them.
  expect(words).not.toContain("PIRATES IN THE ICE");
  // A task at a station: its name is that of the station, which wins as well.
  show({ objective: { ...at(7), lines: ["Dock"] } });
  expect(words).toContain("OUTPOST");
  check();
});

it("names a wake at the own ship below the name of the ship, and one further off beside itself", () => {
  const wake = { heading: 0, name: "Wake of a size L ship", note: "Just now" },
    f = open(
      {},
      { tactical: { ...tactical, finds: [{ ...wake, id: "w", x: 0, y: 0 }] } },
    ),
    apart = () =>
      Math.abs(f.heights.get(wake.name)![0]! - f.heights.get("BASTION")![0]!);
  expect(apart()).toBeGreaterThan(20);
  f.show({
    tactical: { ...tactical, finds: [{ ...wake, id: "w", x: -200, y: 0 }] },
  });
  expect(apart()).toBeLessThan(20);
});

it("opens as it was left: with the ship, at a place moved to, and at the ship again in another system", () => {
  let saved: ChartView | undefined;
  const chartView = { read: () => saved, save: (v: ChartView) => (saved = v) };
  const f = open({ chartView }, {});
  /** Leaves the map, opens it again and leaves it once more, to see the view. */
  const again = (
    chart: ReturnType<typeof createTacticalMap>,
    state: Partial<GameUIState>,
  ) => {
    chart.show({ ...base, ...state } as GameUIState);
    chart.draw({ ...base, ...state } as GameUIState);
    chart.close();
    return saved!;
  };
  // Only the zoom was changed: the map still goes with the ship.
  f.chart.scroll(200, 100, 100);
  f.show();
  f.chart.close();
  const zoomed = saved!.scale;
  expect(again(f.chart, { x: 9000, y: 500 })).toMatchObject({
    on: "ship",
    // The middle of the pixel it is on.
    x: expect.closeTo(9000, -1),
    y: expect.closeTo(500, -1),
    scale: zoomed,
  });
  // Zoomed in on another place: that place, wherever the ship is now.
  f.chart.show(base);
  f.show();
  f.chart.scroll(-200, 100, 100);
  f.show();
  f.chart.close();
  const place = saved!;
  expect(place.on).toBe("place");
  expect(again(f.chart, { x: 70, y: 70 })).toEqual(place);
  // After a reload a new map reads what the browser kept.
  const other = open({ chartView }, {});
  other.chart.close();
  expect(saved).toEqual(place);
  expect(
    again(other.chart, {
      x: 30,
      y: 40,
      tactical: { ...tactical, systemId: "two" },
    }),
  ).toMatchObject({ on: "ship", x: 32, y: 40, systemId: "two" });
});

it("shows an asteroid field by name, and not as a speck when the whole system is in view", () => {
  const square = [
    [400, -400],
    [1200, -400],
    [1200, 400],
    [400, 400],
  ] as [number, number][];
  const chart = open(
    {},
    {
      tactical: {
        ...tactical,
        fields: [
          { id: "rocks", name: "Ice field", at: [800, 0], loops: [square] },
        ],
      },
    },
  );
  chart.click("chart-fit");
  expect(chart.show()).toContain("ICE FIELD");
  chart.show({
    destinations: [
      { id: "far", name: "Far", kind: "planet", x: 9e6, y: 0, radius: 10 },
    ] as unknown as GameUIState["destinations"],
  });
  chart.click("chart-fit");
  expect(chart.show()).not.toContain("ICE FIELD");
});

it("takes the gate before the planet it stands at, and the planet with another click", () => {
  const select = vi.fn(() => true),
    at = { x: 24.8e6, y: 0 };
  const { show, click, clickAt } = open(
    { target: { select } as unknown as GameUIActions["target"] },
    {
      destinations: [
        { ...at, id: "p", name: "Planet", kind: "planet", radius: 60 },
      ],
      tactical: {
        ...tactical,
        stations: [{ ...at, id: "g", kind: "gate", name: "Gate" }],
      },
    } as unknown as Partial<GameUIState>,
  );
  click("chart-fit");
  show();
  clickAt(1000 - 72, 320);
  expect(select).toHaveBeenLastCalledWith("space:gate:g");
  show({
    objectDetails: { target: true, placementId: "space:gate:g" },
  } as unknown as Partial<GameUIState>);
  clickAt(1000 - 72, 320);
  expect(select).toHaveBeenLastCalledWith("space:body:p");
});

it("shows the point of the task by its name, and sets the way to it", () => {
  const courseTo = vi.fn();
  const point = {
      x: 15_000,
      y: 0,
      lines: ["Patrol point 1 of 4", "Slow down"],
    },
    { show, click, clickAt } = open({ courseTo }, { objective: point });
  // Everything known fits between margins of 72 pixels.
  click("chart-fit");
  expect(show()).toEqual(
    expect.arrayContaining(["Patrol point 1 of 4", "15 km"]),
  );
  clickAt(1000 - 72, 320);
  click("Set course");
  expect(courseTo).toHaveBeenCalledWith({ x: 15_000, y: 0 });
  // One that leads to a station has the mark of that station.
  const stations = [
    { id: "k", kind: "station" as const, name: "Keystone", x: 15_100, y: 0 },
  ];
  expect(show({ tactical: { ...tactical, stations } })).not.toContain(
    "Patrol point 1 of 4",
  );
});

it("shows a lead as an area whose sign is not at its middle, and opens what is known", () => {
  const openLead = vi.fn(),
    leads = [
      {
        ...{ id: "ice", name: "Pirates in the ice", x: 0, y: 0 },
        ...{ radiusM: 800, note: "2 facts", ageS: 7200 },
      },
    ];
  const { chart, circles, words, menu, click, show } = open(
    { openLead },
    { x: 9000, y: 9000, tactical: { ...tactical, leads } },
  );
  chart.show(
    { ...base, x: 9000, y: 9000, tactical: { ...tactical, leads } },
    { x: 0, y: 0 },
  );
  show();
  // Four metres to a pixel: 200 pixels round the middle, with the sign on the upper edge.
  expect(circles).toContainEqual([500, 320, 200]);
  expect(circles).toContainEqual([500, 120, 13]);
  expect(words).toContain("2 facts · 2 h ago");
  menu(500, 120);
  expect(words).toContain("Somewhere within 800 m");
  click("chart-menu-lead");
  expect(openLead).toHaveBeenCalledWith("ice");
  expect(chart.open).toBe(false);
});

it("lets the name of an area give way to every other name, and leaves its sign alone where nothing is free", () => {
  const leads = [
      {
        ...{ id: "ice", name: "Pirates in the ice", x: 0, y: 0 },
        ...{ radiusM: 800, note: "2 facts", ageS: 7200 },
      },
    ],
    far = { x: 9000, y: 9000 },
    // Four metres to a pixel; the sign stands at 500, 120.
    station = (id: string, px: number, py: number) => ({
      ...{ id, kind: "station" as const, name: "Station " + id },
      ...{ x: (px - 500) * 4, y: (320 - py) * 4 },
    }),
    { chart, words, lefts, show, menu } = open(
      {},
      { ...far, tactical: { ...tactical, leads } },
    ),
    look = (stations: ReturnType<typeof station>[]) => {
      const tacticalNow = { ...tactical, leads, stations };
      chart.show({ ...base, ...far, tactical: tacticalNow }, { x: 0, y: 0 });
      return show({ tactical: tacticalNow });
    },
    note = "2 facts · 2 h ago";
  look([]);
  expect(lefts.get(note)).toBe(520);
  look([station("a", 545, 120)]);
  expect(words).toContain(note);
  expect(lefts.get(note)).toBeLessThan(480);
  look(
    [80, 120, 160, 300, 340, 520, 550].flatMap((py) =>
      [200, 330, 460, 590, 720].map((px) => station(`${px}-${py}`, px, py)),
    ),
  );
  expect(words).not.toContain(note);
  menu(500, 120);
  expect(words).toContain("PIRATES IN THE ICE");
});

it("shows distance and ETA on the visible waypoint line and lower panel without covering names", () => {
  const waypoint = { x: 24_800_000, y: 0 },
    stations = [
      { id: "mid", kind: "station" as const, name: "Midway", x: 1000, y: 0 },
    ];
  // Zoomed in on the ship while the waypoint is 24,800 km off-screen: label stays on the visible part.
  const desktop = open(
    {},
    {
      tactical: {
        ...tactical,
        waypoint,
        eta: "2 min",
        active: true,
        stage: "Cruising",
        stations,
      },
    },
  );
  const shown = desktop.show();
  expect(shown).toContain("24,800 km · 2 min");
  expect(shown).toContain("24,800 km  ·  090°  ·  2 min");
  const lineBox = desktop.boxes.find((b) => b.text === "24,800 km · 2 min")!;
  expect(lineBox.x).toBeGreaterThan(0);
  expect(lineBox.x + lineBox.w).toBeLessThan(1000);
  // Never overlaps ship name or midway station name.
  for (const name of ["BASTION", "MIDWAY"]) {
    const other = desktop.boxes.find((b) => b.text === name)!;
    expect(
      lineBox.x + lineBox.w <= other.x ||
        other.x + other.w <= lineBox.x ||
        lineBox.y + 14 <= other.y ||
        other.y + 14 <= lineBox.y,
      JSON.stringify([lineBox, other]),
    ).toBe(true);
  }
  // Changing ETA alone only triggers a "words" update, not a full chart repaint.
  const s1 = {
      ...base,
      tactical: { ...tactical, waypoint, eta: "2 min" },
    } as GameUIState,
    s2 = {
      ...base,
      tactical: { ...tactical, waypoint, eta: "1 min" },
    } as GameUIState;
  expect(desktop.chart.differs(s1, s2)).toBe("words");

  // Short line on screen: line label hides, lower panel still shows distance and ETA.
  const short = desktop.show({
    tactical: {
      ...tactical,
      waypoint: { x: 120, y: 0 },
      eta: "5 s",
      active: true,
      stage: "Approach",
    },
  });
  expect(short).not.toContain("120 m · 5 s");
  expect(short).toContain("120 m  ·  090°  ·  5 s");

  // Multi-leg route: total at the end, each leg its own when there is room.
  const multi = desktop.show({
    tactical: {
      ...tactical,
      legs: [{ x: 0, y: 800 }],
      waypoint: { x: 1200, y: 800 },
      eta: "30 s",
      legEtas: ["10 s", "20 s"],
      active: true,
      stage: "Cruising",
    },
  });
  expect(multi).toContain("2 km · 30 s");
  expect(multi).toContain("800 m · 10 s");

  // Phone layout: readable waypoint bar with ETA and non-overlapping line label.
  const phone = open(
    {},
    {
      tactical: {
        ...tactical,
        waypoint: { x: 6_400_000, y: 0 },
        eta: "4 min",
        active: true,
        stage: "Cruising",
      },
    },
    [390, 844],
  );
  const phoneWords = phone.show();
  expect(phoneWords).toContain("6,400 km · 4 min");
  const phoneLine = phone.boxes.find((b) => b.text === "6,400 km · 4 min")!;
  const phoneShip = phone.boxes.find((b) => b.text === "BASTION")!;
  expect(
    phoneLine.x + phoneLine.w <= phoneShip.x ||
      phoneShip.x + phoneShip.w <= phoneLine.x ||
      phoneLine.y + 14 <= phoneShip.y ||
      phoneShip.y + 14 <= phoneLine.y,
  ).toBe(true);
});

it("fits the known transit network on the first tap and keeps the selected fare visible", async () => {
  touchScreen();
  const phone = await import("./phone");
  const stars = {
    here: "sys",
    systems: [
      {
        id: "sys",
        name: "System 01",
        x: 0,
        y: 0,
        radiusM: 76e6,
        law: "watch" as const,
      },
      {
        id: "far",
        name: "System 02",
        x: 670e6,
        y: -380e6,
        radiusM: 76e6,
        law: "wild" as const,
      },
    ],
    lanes: [
      {
        id: "one",
        from: "sys",
        to: "far",
        law: "wild" as const,
        seconds: 19,
        fare: 42,
      },
    ],
  };
  const starCourse = vi.fn();
  const f = open(
    { starCourse },
    { tactical: { ...tactical, stars } },
    [390, 844],
  );
  f.ui.phone = phone;
  f.show();
  expect(f.find("chart-stars").rect.h).toBeGreaterThanOrEqual(44);
  f.click("chart-stars");
  f.show();
  const r = f.find("star-at-far").rect;
  expect(f.circles.map(([, , radius]) => radius)).toContain(17);
  expect(r.x + r.w).toBeLessThan(390);
  f.clickAt(r.x + r.w / 2, r.y + r.h / 2);
  expect(f.show().join(" ")).toContain("Lawless Space");
  expect(f.words.join(" ")).toContain("42 cr");
  f.click("chart-order-course");
  expect(starCourse).toHaveBeenCalledWith("far");
  f.click("star-at-sys");
  expect(f.show().join(" ")).toContain("Watch Space");
  f.show({ tactical });
  expect(f.has("chart-stars")).toBe(false);
  expect(f.has("star-at-far")).toBe(false);
});

it("keeps the own name and hides neighbouring ship labels at orbital zoom", () => {
  const f = open(
    {
      chartContacts: () => [
        {
          shipId: "peer",
          name: "Crowded",
          x: 480,
          y: 150,
          heading: 0,
          faction: "",
          atWar: false,
          hostile: false,
        },
      ],
    },
    {},
  );
  expect(f.words).toContain("CROWDED");
  f.chart.show(base, { x: 0, y: 0, across: 1e7 });
  expect(f.show()).toContain("BASTION");
  expect(f.words).not.toContain("CROWDED");
});
