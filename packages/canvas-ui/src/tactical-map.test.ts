import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { createTacticalMap, routeLabel, type Survey } from "./tactical-map";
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
    circles: number[][] = [];
  const text = f.ui.text.bind(f.ui);
  vi.spyOn(f.ui, "text").mockImplementation((...a) => {
    words.push(a[0]);
    return text(...a);
  });
  Object.assign(f.ui.ctx, {
    arc: (x: number, y: number, r: number) => circles.push([x, y, r]),
  });
  const chart = createTacticalMap(f.ui, actions as GameUIActions);
  let state = { ...base, ...first } as GameUIState;
  f.ui.draw = () => void chart.draw(state);
  const show = (patch: Partial<GameUIState> = {}) => {
    state = { ...state, ...patch };
    words.length = circles.length = 0;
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
    circles,
    menu,
  };
}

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
  survey.scanner.echoes = [];
  expect(show()).not.toContain("EM · ~4.5 km");
  click("chart-fit");
  show();
  expect(words).toContain("Cers");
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
        stations: [{ id: "station-keystone", name: "Keystone", x: 240, y: 0 }],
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
        stations: [{ id: "station-keystone", name: "Keystone", x: 0, y: 0 }],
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
