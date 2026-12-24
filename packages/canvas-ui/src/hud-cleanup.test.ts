import { afterEach, expect, test, vi } from "vitest";
import * as skillsWindow from "./skills-window";
import * as meters from "./kit/charts/meters";
import * as shipHud from "./ship-hud";
import * as fireControl from "./fire-control";
import * as hudKit from "./kit/display/hud";
import type { DockingPanelState } from "./docking-panel";
import type { CanvasServiceView } from "./ship-systems";
import type { SpeechBubble } from "./speech-bubble";
import type { WarningView } from "./talk";
import { shipActionRects } from "./ship-hud";
import { actionBarRect, playerStatusRect } from "./action-bar";
import type { Rect } from "./layout";

// createGameUI builds a CanvasUI over a Babylon layer; the HUD tests only need
// its drawing and hit list, so the constructor returns a canvas-free fixture.
const fake = vi.hoisted(() => ({
  ui: undefined as unknown,
  proto: undefined as unknown as object,
}));
vi.mock("./toolkit", async (original) => {
  const actual = await original<typeof import("./toolkit")>();
  fake.proto = actual.CanvasUI.prototype;
  return {
    ...actual,
    CanvasUI: class {
      constructor() {
        return fake.ui as never;
      }
    },
  };
});
import { buttonWidth } from "./kit/display/button";
import type { CanvasUI } from "./toolkit";
import {
  MENU_TABS,
  createGameUI,
  type GameUIActions,
  type GameUIState,
  type ObjectTipState,
} from "./index";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const overlaps = (a: Rect, b: Rect) =>
  !(
    a.x + a.w <= b.x ||
    b.x + b.w <= a.x ||
    a.y + a.h <= b.y ||
    b.y + b.h <= a.y
  );

// The HUD draws at 1.35× from 1100 px wide, so these are the logical sizes.
const logical = (width: number, height: number) =>
  width >= 1100 ? [width / 1.35, height / 1.35] : [width, height];
for (const [pw, ph] of [
  [1280, 720],
  [1920, 1080],
  [2560, 1440],
  [1024, 768],
] as const)
  test(`player status sits bottom-left beside the action bar at ${pw}×${ph}`, () => {
    const [w, h] = logical(pw, ph);
    const status = playerStatusRect(w, h),
      bar = actionBarRect(w, h);
    expect(status.x).toBe(16);
    // Shares the action bar's bottom edge, inside the viewport.
    expect(status.y + status.h).toBe(bar.y + bar.h);
    expect(status.y).toBeGreaterThan(h / 2);
    expect(overlaps(status, bar)).toBe(false);
    expect(status.x + status.w + 12).toBeLessThanOrEqual(bar.x);
    expect(bar.x + bar.w).toBeLessThanOrEqual(w - 12);
    // The bar keeps usable slots ((w − 86) / 10 px).
    expect((bar.w - 86) / 10).toBeGreaterThanOrEqual(47);
    // The E interaction button stays at the bottom right.
    const interact = {
      x: Math.max(16, w - 200),
      y: w < 1150 ? h - 146 : h - 63,
      w: 184,
      h: 39,
    };
    expect(overlaps(status, interact)).toBe(false);
    expect(overlaps(bar, interact)).toBe(false);
  });

test("narrow screens stack the player status above the centred action bar", () => {
  for (const [w, h] of [
    [800, 600],
    [640, 480],
  ]) {
    const status = playerStatusRect(w, h),
      bar = actionBarRect(w, h);
    expect(overlaps(status, bar)).toBe(false);
    expect(status.y + status.h).toBeLessThanOrEqual(bar.y);
    expect(bar.x).toBeCloseTo((w - bar.w) / 2);
  }
});

/** The own seat or the helm, which has its place in the corner. */
const helmTip = (): ObjectTipState => ({
  name: "Helm",
  brief: true,
  rows: [{ id: "helm", label: "Take the helm", key: "E", allowed: true }],
});
function hud(
  overrides: Partial<GameUIState> = {},
  more: Partial<GameUIActions> = {},
) {
  vi.stubGlobal(
    "Image",
    class {
      complete = false;
      decoding = "";
      src = "";
    },
  );
  const noop = () => {};
  const ctx = new Proxy(
    {
      measureText: (text: string) => ({ width: text.length * 7 }),
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
    },
    {
      get: (o, k) => Reflect.get(o, k) ?? noop,
      set: (o, k, v) => Reflect.set(o, k, v),
    },
  );
  const ui = Object.assign(Object.create(fake.proto), {
    ctx,
    hits: [],
    panels: [],
    width: 1920,
    height: 1080,
    scale: 1,
    focus: "",
    hover: "",
    opacity: 0.94,
    keyboard: false,
    setWorldCursor: noop,
    invalidate: noop,
  }) as CanvasUI;
  fake.ui = ui;
  const actions = {
    view: vi.fn(),
    objectAction: vi.fn(),
    enter: vi.fn(),
    rename: vi.fn(),
    vista: vi.fn(),
    motion: vi.fn(),
    flash: vi.fn(),
    chatter: vi.fn(),
    speech: vi.fn((): SpeechBubble[] => []),
    warning: vi.fn((): WarningView | undefined => undefined),
    readService: vi.fn((): CanvasServiceView | undefined => undefined),
    camera: vi.fn(),
    focusDestination: vi.fn(),
    crew: vi.fn(),
    dismiss: vi.fn(),
    retry: vi.fn(),
    combat: vi.fn(),
    openService: vi.fn(),
    closeService: vi.fn(() => false),
    signOut: vi.fn(),
    sharedEntry: { join: vi.fn(), review: vi.fn() },
    inventory: overrides.inventory
      ? {
          claimKit: noop,
          moveItem: noop,
          equipItem: noop,
          assignHotbar: noop,
          activateHotbar: noop,
        }
      : undefined,
    // As plain functions they would hide what the mocks can do.
    ...(more as object),
  } satisfies GameUIActions;
  const state: GameUIState = {
    status: "ready",
    error: "",
    modelStatus: "",
    hasActor: true,
    connected: true,
    actorName: "Dastari",
    shipName: "Wren",
    seated: false,
    interior: true,
    receipts: 0,
    pending: false,
    vistaId: "",
    reducedMotion: false,
    reducedFlash: false,
    destinations: [],
    accountKind: "oidc",
    account: { name: "Dastari", note: "Saved.", transfer: false },
    vesselServices: [{ id: "ship-systems", label: "Ship systems" }],
    ...overrides,
  };
  const canvas = { setAttribute: noop } as unknown as HTMLCanvasElement;
  const game = createGameUI(canvas, {} as never, state, actions, []);
  const draw = () => {
    ui.hits = [];
    ui.panels = [];
    ui.draw();
    return ui.hits.map((hit) => hit.id);
  };
  return { ui, game, actions, draw, state };
}

test("the top HUD keeps only Menu; windows open from keys", () => {
  const { ui, draw } = hud();
  const ids = draw();
  expect(ids).toContain("menu");
  for (const gone of [
    "combat-toggle",
    "navigation",
    "character-open",
    "inventory-open",
    "view",
  ])
    expect(ids).not.toContain(gone);
  // N toggles the map without a button (no destinations: nothing to list).
  expect(ui.shortcut("KeyN")).toBe(true);
});

test("the system menu opens on Controls with key hints and window buttons", () => {
  const { ui, draw, actions } = hud();
  ui.escape();
  const ids = draw();
  for (const tab of MENU_TABS) expect(ids).toContain("tab-" + tab);
  expect(MENU_TABS[0]).toBe("Controls");
  expect(ids).toEqual(
    expect.arrayContaining([
      "open-character",
      "open-inventory",
      "open-map",
      "open-combat",
      "open-view",
    ]),
  );
  // A menu button leaves the menu and runs the mode.
  ui.hits.find((hit) => hit.id === "open-combat")!.action!();
  expect(actions.combat).toHaveBeenCalledOnce();
  expect(draw()).not.toContain("tab-Controls");
});

test("Display has a Reduced flashing switch of its own", () => {
  const { ui, game, draw, actions, state } = hud();
  ui.escape();
  draw();
  ui.hits.find((hit) => hit.id === "tab-Display")!.action!();
  expect(draw()).toEqual(expect.arrayContaining(["motion", "flash"]));
  ui.hits.find((hit) => hit.id === "flash")!.action!();
  expect(actions.flash).toHaveBeenCalledWith(true);
  expect(actions.motion).not.toHaveBeenCalled();
  game.update({ ...state, reducedFlash: true });
  draw();
  ui.hits.find((hit) => hit.id === "flash")!.action!();
  expect(actions.flash).toHaveBeenLastCalledWith(false);
});

test("Display lets the player silence the people on stations", () => {
  const { ui, game, draw, actions, state } = hud();
  ui.escape();
  draw();
  ui.hits.find((hit) => hit.id === "tab-Display")!.action!();
  draw();
  ui.hits.find((hit) => hit.id === "chatter")!.action!();
  expect(actions.chatter).toHaveBeenCalledWith(false);
  game.update({ ...state, chatter: false });
  draw();
  ui.hits.find((hit) => hit.id === "chatter")!.action!();
  expect(actions.chatter).toHaveBeenLastCalledWith(true);
});

test("nobody chats while a guard warns the player", () => {
  const { ui, actions, draw } = hud();
  actions.speech.mockReturnValue([
    { id: "a", text: "Fly safe!", shown: 99, x: 480, y: 300 },
  ]);
  const words = vi.spyOn(ui, "text");
  const said = (line: string) => words.mock.calls.some(([t]) => t === line);
  draw();
  expect(said("Fly safe!")).toBe(true);
  words.mockClear();
  actions.warning.mockReturnValue({
    who: "Common Watch",
    text: "Put it away, please.",
    tone: "warning",
    leftMs: 5000,
    ofMs: 8000,
  });
  draw();
  expect(said("Put it away, please.")).toBe(true);
  expect(said("Fly safe!")).toBe(false);
});

test("remarks stay above the head at every size of the interface", () => {
  const { ui, actions, draw } = hud();
  actions.speech.mockReturnValue([
    { id: "a", text: "Hello there.", shown: 99, x: 480, y: 300 },
  ]);
  const words = vi.spyOn(ui, "text");
  const place = () => {
    words.mockClear();
    draw();
    const [, x, y] = words.mock.calls.find(([t]) => t === "Hello there.")!;
    return { x: x * ui.scale, y: y * ui.scale };
  };
  const plain = place();
  ui.scale = 1.25;
  const large = place();
  // The same head: larger letters, so they begin a little further out.
  expect(large.y).toBeLessThan(300);
  expect(Math.abs(large.x - plain.x)).toBeLessThan(30);
  expect(Math.abs(large.y - plain.y)).toBeLessThan(30);
});

test("remarks above heads take no clicks and hide behind a window", () => {
  const said = [{ id: "a", text: "Hello there.", shown: 99, x: 480, y: 300 }];
  const { ui, actions, draw } = hud();
  actions.speech.mockReturnValue(said);
  const words = vi.spyOn(ui, "text");
  const spoken = () => words.mock.calls.some(([t]) => t === "Hello there.");
  expect(draw()).not.toContain("a");
  expect(spoken()).toBe(true);
  words.mockClear();
  actions.readService.mockReturnValue({
    draw: vi.fn(),
  } as unknown as CanvasServiceView);
  draw();
  expect(spoken()).toBe(false);
});

test("Account lives in the menu: sign out and character transfer", () => {
  const { ui, draw, actions } = hud({
    account: { name: "Dastari", note: "Transfer", transfer: true },
  });
  ui.escape();
  draw();
  ui.hits.find((hit) => hit.id === "tab-Account")!.action!();
  const ids = draw();
  expect(ids).toContain("sign-out");
  expect(ids).toContain("account-transfer");
  ui.hits.find((hit) => hit.id === "account-transfer")!.action!();
  expect(actions.openService).toHaveBeenCalledWith("account");
  ui.escape();
  draw();
  ui.hits.find((hit) => hit.id === "tab-Account")!.action!();
  draw();
  ui.hits.find((hit) => hit.id === "sign-out")!.action!();
  expect(actions.signOut).toHaveBeenCalledOnce();
});

test("ship services open from the Vessel tab; Escape closes an open panel first", () => {
  const { ui, draw, actions } = hud();
  ui.escape();
  draw();
  ui.hits.find((hit) => hit.id === "tab-Vessel")!.action!();
  draw();
  ui.hits.find((hit) => hit.id === "service-ship-systems")!.action!();
  expect(actions.openService).toHaveBeenCalledWith("ship-systems");
  actions.closeService.mockReturnValueOnce(true);
  ui.escape();
  // The panel closed; the menu did not reopen.
  expect(draw()).not.toContain("tab-Controls");
});

const services = [
  { id: "ship-systems", label: "Ship systems" },
  { id: "eva-suit", label: "EVA suit" },
  { id: "test-ships", label: "Shipyard test ships (2)" },
  { id: "inventory-operations", label: "Inventory operations" },
  { id: "cargo", label: "Cargo manager" },
  { id: "atmosphere", label: "Atmosphere" },
  { id: "eva-links", label: "Docking & rescue" },
];
test.each([
  [320, 568],
  [390, 700],
  [568, 320],
  [667, 375],
  [1280, 720],
])("seven vessel services are visible together at %i × %i", (width, height) => {
  const { ui, draw, actions } = hud({ vesselServices: services });
  ui.width = width;
  ui.height = height;
  ui.escape();
  draw();
  ui.hits.find((h) => h.id === "tab-Vessel")!.action!();
  draw();
  const visible = ui.hits.filter((h) => h.id.startsWith("service-"));
  expect(visible.map((h) => h.label)).toEqual(services.map((s) => s.label));
  for (const [i, hit] of visible.entries()) {
    const box = hit.rect;
    expect(box.x + box.w).toBeLessThanOrEqual(width);
    expect(box.y + box.h).toBeLessThanOrEqual(height);
    expect(box.h).toBeGreaterThanOrEqual(24);
    expect(visible.slice(i + 1).some((h) => overlaps(h.rect, box))).toBe(false);
  }
  visible[3].action!();
  expect(actions.openService).toHaveBeenCalledExactlyOnceWith(
    "inventory-operations",
  );
  actions.openService.mockClear();
  visible[6].action!();
  expect(actions.openService).toHaveBeenCalledExactlyOnceWith("eva-links");
});

test("The vessel menu reflows to two columns on a short landscape phone", () => {
  const { ui, draw } = hud({ vesselServices: services });
  ui.width = 320;
  ui.height = 568;
  ui.escape();
  draw();
  ui.hits.find((h) => h.id === "tab-Vessel")!.action!();
  draw();
  ui.width = 568;
  ui.height = 320;
  draw();
  const last = ui.hits.find((h) => h.id === "service-inventory-operations")!;
  const cargo = ui.hits.find((h) => h.id === "service-cargo")!;
  const air = ui.hits.find((h) => h.id === "service-atmosphere")!;
  expect(last.rect.w).toBeGreaterThan(140);
  expect(air.rect.x).toBeGreaterThan(cargo.rect.x);
  expect(air.rect.y).toBe(cargo.rect.y);
  expect(air.rect.y + air.rect.h).toBeLessThanOrEqual(ui.height);
  expect(air.rect.w).toBe(last.rect.w);
});
test("the combat readout stays visible without control hints", () => {
  const { ui, draw } = hud({
    combat: {
      enabled: true,
      active: true,
      weaponName: "Tool",
      energy: 50,
      capacity: 60,
      shotCost: 1,
    },
  });
  ui.width = 1280;
  ui.height = 784;
  const text = vi.spyOn(ui, "text");
  const paragraphs = vi.spyOn(ui, "paragraph");
  draw();
  const labels = [...text.mock.calls, ...paragraphs.mock.calls]
    .map(([s]) => s)
    .join(" ");
  expect(labels).toContain("TOOL");
  expect(labels).not.toMatch(/Mouse aim|V leave combat|WASD walk/);
});

test.each([
  [1024, 720],
  [360, 640],
])("keyboard help stays clear of action keys at %ix%i", (width, height) => {
  const { ui, draw } = hud();
  ui.width = width;
  ui.height = height;
  ui.keyboard = true;
  const text = vi.spyOn(ui, "text");
  draw();
  const hint = text.mock.calls.find(([s]) => s.includes("Tab next"))!;
  expect(hint[2] + hint[3]!).toBeLessThan(actionBarRect(width, height).y);
  expect(hint[1] + hint[5]!).toBeLessThanOrEqual(width);
});

test("floating inventory owns keyboard help even when focus leaves the item grid", () => {
  const { ui, draw } = hud({
    inventory: {
      revision: "1",
      items: [],
      containers: [],
      hotbar: [],
      carriedMassKg: 0,
      carryLimitKg: 32,
    },
  });
  ui.width = 1024;
  ui.height = 720;
  ui.keyboard = true;
  const text = vi.spyOn(ui, "text");
  const hasHint = () => text.mock.calls.some(([s]) => s.includes("Tab next"));
  expect(ui.shortcut("KeyI")).toBe(true);
  draw();
  expect(ui.gridHint()).toBeFalsy();
  expect(hasHint()).toBe(false);
  expect(ui.shortcut("KeyI")).toBe(true);
  draw();
  expect(hasHint()).toBe(true);
});

const vitals = {
  health: 75,
  maxHealth: 120,
  state: "alive",
  downedUntilMicros: 0n,
  hitSequence: 0n,
  lastHitDamage: 0,
};

test("deck labels identify vessel motion and preserve zero readings", () => {
  const { ui, draw } = hud({ speed: 0, heading: 359.9, vitals });
  const text = vi.spyOn(ui, "text");
  const bars = vi.spyOn(ui, "bar");
  draw();
  const labels = text.mock.calls.map(([s]) => s);
  expect(labels).toEqual(
    expect.arrayContaining([
      "ON FOOT",
      "Ship speed",
      "0.0 m/s",
      "Heading",
      "0°",
      "75 / 120",
    ]),
  );
  expect(bars.mock.calls[0][1]).toBe(75 / 120);
});

test("a ground label moves out from behind the player's readings", () => {
  const { ui, draw, actions } = hud({ vitals });
  ui.width = 844;
  ui.height = 390;
  const readings = vi.spyOn(shipHud, "drawHudStatus");
  // The first paint finds out where the readings are.
  draw();
  const plate = readings.mock.results[0].value as Rect;
  (actions as GameUIActions).groundItems = () =>
    [
      {
        id: "scanner",
        definitionId: "scanner",
        x: plate.x + plate.w / 2,
        y: plate.y + plate.h / 2,
        localX: 0,
        localY: 0,
        reachable: true,
      },
    ] as never;
  draw();
  const label = ui.hits.find((hit) => hit.id === "ground-pickup-scanner")!;
  expect(overlaps(label.rect, plate)).toBe(false);
});

test("EVA shows suit velocity and four aligned reserve readings in a compact viewport", () => {
  const { ui, draw } = hud({
    interior: false,
    speed: 12.3,
    heading: 72,
    vitals,
    eva: {
      label: "EVA · Stabilised · 0.1 m/s",
      help: "",
      maglock: false,
      stranded: false,
      beacon: false,
      reserves: {
        oxygenLitres: { current: 0, max: 100 },
        batteryKJ: { current: 179.9, max: 180 },
        propellantKg: { current: 0.05, max: 10 },
      },
    },
  });
  ui.width = 320;
  ui.height = 568;
  const text = vi.spyOn(ui, "text");
  const bars = vi.spyOn(meters, "drawMeterBar");
  draw();
  const labels = text.mock.calls.map(([s]) => s);
  expect(labels).toEqual(
    expect.arrayContaining([
      "Stabilised · 0.1 m/s",
      "Oxygen !",
      "0.0 L",
      "179.9 kJ",
      "<0.1 kg",
    ]),
  );
  expect(labels.join(" ")).not.toContain("12.3");
  expect(labels).not.toContain("Heading");
  const status = playerStatusRect(ui.width, ui.height);
  expect(bars).toHaveBeenCalledTimes(4);
  for (const [i, [, r]] of bars.mock.calls.entries()) {
    expect(r.w).toBeGreaterThanOrEqual(60);
    expect(r.x).toBe(bars.mock.calls[0][1].x);
    expect(r.y + r.h).toBeLessThan(status.y + status.h);
    if (i) expect(overlaps(r, bars.mock.calls[i - 1][1])).toBe(false);
  }
});

test("flight HUD and destination view keep undisclosed readings empty", () => {
  const { ui, draw } = hud({
    seated: true,
    interior: false,
    shipHud: {
      flight: "Flight telemetry unavailable",
      cruiseAvailable: false,
      cruiseActive: false,
    },
    destinations: [{ id: "dock", name: "Dock", kind: "station", x: 0, y: 10 }],
  });
  const text = vi.spyOn(ui, "text");
  ui.shortcut("KeyN");
  const ids = draw();
  const labels = text.mock.calls.map(([s]) => s);
  expect(ids).toContain("look-destination");
  expect(labels).toEqual(
    expect.arrayContaining([
      "HELM",
      "Integrity",
      "Damaged",
      "Mass",
      "Ship position unavailable",
    ]),
  );
  expect(labels.filter((s) => s === "—")).toHaveLength(5);
  expect(labels).not.toContain("Aligned · W thrust");
  expect(labels).not.toContain("Health");
});

test.each([
  [320, 568],
  [390, 700],
  [640, 480],
  [960, 540],
])(
  "paging destinations leaves room for the station and status at %i×%i",
  (width, height) => {
    const { ui, draw, actions } = hud(
      {
        seated: true,
        interior: false,
        x: 0,
        y: 0,
        heading: 0,
        shipHud: {
          flight: "Core powered",
          cruiseAvailable: true,
          cruiseActive: false,
        },
        destinations: Array.from({ length: 11 }, (_, i) => ({
          id: String(i),
          name: "Dock " + i,
          kind: "station",
          x: 0,
          y: 10 + i,
        })),
      },
      { objectTip: helmTip },
    );
    ui.width = width;
    ui.height = height;
    ui.shortcut("KeyN");
    draw();
    const activate = (id: string) =>
      ui.hits.find((h) => h.id === id)!.action!();
    activate("destinations");
    draw();
    const station = ui.hits.find((h) => h.id === "object-tip-helm")!.rect;
    for (const hit of ui.hits.filter((h) => h.id.startsWith("destination"))) {
      for (const other of [
        station,
        shipActionRects(width, height).weapons,
        playerStatusRect(width, height, true),
      ])
        expect(overlaps(hit.rect, other)).toBe(false);
    }
    activate("destination-0");
    draw();
    activate("look-destination");
    expect(actions.focusDestination).toHaveBeenCalledWith("0");
  },
);

test.each([
  [390, 700],
  [390, 844],
  [667, 375],
  [844, 390],
  [960, 540],
  [1280, 720],
])(
  "the shared system offer keeps clear of the seat, actions and status at %i×%i",
  (width, height) => {
    for (const seated of [true, false])
      for (const interior of [true, false])
        for (const admitted of [true, false]) {
          const { ui, draw } = hud(
            {
              seated,
              interior,
              progress,
              x: 0,
              y: 0,
              heading: 0,
              shipHud: {
                flight: "Core powered",
                cruiseAvailable: true,
                cruiseActive: false,
              },
              destinations: [
                { id: "dock", name: "Dock", kind: "station", x: 0, y: 10 },
              ],
              sharedEntry: {
                admitted,
                ready: true,
                canJoin: false,
                pending: false,
                contactCount: 1,
                message: "Return from construction review first.",
                reviewRequired: false,
              },
            },
            { objectTip: helmTip },
          );
          ui.width = width;
          ui.height = height;
          ui.shortcut("KeyN");
          draw();
          const rects = (...ids: string[]) =>
            ui.hits.filter((h) => ids.includes(h.id)).map((h) => h.rect);
          const own = rects("shared-world-join", "look-destination");
          if (!admitted) expect(own.length).toBeGreaterThan(0);
          const panels = ui.panels.filter((p) =>
            own.some((r) => overlaps(p, r)),
          );
          for (const other of [
            ...rects("object-tip-helm"),
            playerStatusRect(width, height, !interior),
            interior
              ? actionBarRect(width, height)
              : shipActionRects(width, height).weapons,
          ])
            for (const r of [...own, ...panels])
              expect(
                overlaps(r, other),
                JSON.stringify({ seated, interior, admitted, r, other }),
              ).toBe(false);
        }
  },
);

const progress = {
  characterId: "me",
  experience: 0,
  skills: {},
  owned: [],
  dayBonusLeft: 1000,
};
test.each([
  [320, 568],
  [390, 844],
  [667, 375],
  [844, 390],
  [1280, 720],
])(
  "the level fits its button and a gain is told clear of the panels at %i × %i",
  (width, height) => {
    for (const experience of [0, 80_000])
      for (const flying of [false, true]) {
        const own = { ...progress, experience };
        const { ui, draw, game, actions, state } = hud({
          interior: !flying,
          seated: flying,
          shipHud: flying ? helm : undefined,
          progress: own,
        });
        ui.width = width;
        ui.height = height;
        draw();
        const level = ui.hits.find((h) => h.id === "skills")!;
        if (level.rect.w > 44)
          expect(level.rect.w).toBeGreaterThanOrEqual(
            buttonWidth(
              ui,
              `${width < 700 ? "Lv" : "Level"} ${level.label!.match(/\d+/)![0]}`,
              {
                icon: experience ? "star" : undefined,
                size: "lg",
              },
            ),
          );
        const gain = {
          sequence: 1,
          deed: "Ship destroyed",
          skill: "gunnery",
          amount: 340,
        };
        const told = vi.spyOn(skillsWindow, "drawGainMessage");
        const warned = {
          reason: "Helmet open",
          note: "",
          danger: false,
          due: 0n,
        } as unknown as GameUIState["suitWarning"];
        for (const [n, suitWarning] of [undefined, warned].entries()) {
          game.update(
            {
              ...state,
              suitWarning,
              progress: { ...own, gain: { ...gain, sequence: n + 1 } },
            },
            actions,
          );
          draw();
          const message = told.mock.lastCall && told.mock.results.at(-1)!.value;
          for (const other of [
            playerStatusRect(width, height, flying),
            ...ui.hits.map((h) => h.rect),
          ])
            expect(
              overlaps(message, other),
              JSON.stringify({ flying, message, other }),
            ).toBe(false);
        }
        told.mockRestore();
      }
  },
);
const magazines = {
  shipId: "wren",
  bank: "missiles" as const,
  left: 2,
  spares: 3,
  price: 400,
  credits: 800n,
  stationId: "depot",
  stationName: "Berth depot",
  canTest: true,
  unlimited: false,
};
const helm: NonNullable<GameUIState["shipHud"]> = {
  flight: "Core powered",
  cruiseActive: false,
  cruiseAvailable: true,
  weapons: { selected: "missiles", guns: { count: 1 }, missiles: { count: 1 } },
  rearm: magazines,
  defense: { enabled: true, status: "Scanning", shotsLeft: 70, lastDamage: 0 },
};
test.each([
  [320, 568],
  [390, 700],
  [480, 320],
  [568, 320],
  [667, 375],
  [800, 600],
  [884, 600],
  [1024, 768],
  [1280, 720],
  [1920, 1080],
])(
  "helm actions stay clear of the status and the world has no reload strip or flight hints at %i × %i",
  (width, height) => {
    const { ui, draw } = hud({
      interior: false,
      seated: true,
      shipHud: helm,
      progress,
    });
    ui.width = width;
    ui.height = height;
    const labels = vi.spyOn(ui, "text");
    const ids = draw();
    const text = labels.mock.calls.map(([label]) => label).join(" ");
    expect(text).not.toMatch(
      /salvos|spare missiles|Wallet|400 cr|70 shots|W.S thrust|LMB|Space fire/,
    );
    expect(ids.some((id) => /^ship-(reload|refill|ammo-test):/.test(id))).toBe(
      false,
    );
    const { navigation, weapons } = shipActionRects(width, height);
    expect(ui.panels).toContainEqual(navigation);
    expect(ui.panels).toContainEqual(weapons);
    expect(labels.mock.calls.filter(([s]) => s === "WREN")).toHaveLength(1);
    const level = ui.hits.find((h) => h.id === "skills")!.rect;
    expect(Math.min(level.w, level.h)).toBeGreaterThanOrEqual(44);
    expect(level.x + level.w).toBeLessThanOrEqual(width - 12);
    for (const r of [
      navigation,
      weapons,
      playerStatusRect(width, height, true),
    ])
      expect(overlaps(level, r)).toBe(false);
    for (const hit of ui.hits.filter((h) => /^(ship-|skills$)/.test(h.id))) {
      expect(overlaps(hit.rect, playerStatusRect(width, height, true))).toBe(
        false,
      );
      expect(
        ui.hits.some(
          (other) => other !== hit && overlaps(hit.rect, other.rect),
        ),
      ).toBe(false);
    }
  },
);
test("Y opens the same systems service as the helm control and respects menu and availability", () => {
  const { ui, draw, actions, game, state } = hud({
    interior: false,
    seated: true,
    shipHud: helm,
  });
  draw();
  expect(ui.shortcut("KeyY")).toBe(true);
  ui.hits.find((h) => h.id === "ship-systems")!.action!();
  expect(actions.openService.mock.calls).toEqual([
    ["ship-systems"],
    ["ship-systems"],
  ]);
  ui.escape();
  draw();
  expect(ui.shortcut("KeyY")).toBe(false);
  ui.escape();
  game.update({ ...state, vesselServices: [] }, actions);
  draw();
  expect(ui.shortcut("KeyY")).toBe(false);
  expect(ui.hits.find((h) => h.id === "ship-systems")!.disabled).toBe(true);
});
test("bank service controls follow available stores, wallet, proximity and tester access", () => {
  const {
    ui,
    game,
    draw,
    actions,
    state: initial,
  } = hud({
    seated: true,
    interior: false,
    shipHud: helm,
  });
  ui.escape();
  draw();
  ui.hits.find((h) => h.id === "tab-Vessel")!.action!();
  const state = (patch: Partial<typeof magazines>) => {
    const next: GameUIState = {
      ...initial,
      shipHud: { ...helm, rearm: { ...magazines, ...patch } },
    };
    game.update(next, { ...actions, rearmShip: vi.fn() });
    draw();
  };
  const hit = (key: string) =>
    ui.hits.find((h) => h.id.startsWith("ship-" + key + ":"));
  state({ canTest: false, credits: 300n });
  expect(hit("ammo-test")).toBeUndefined();
  expect(hit("refill")?.disabled).toBe(true);
  expect(hit("reload")?.disabled).toBe(false);
  state({ stationId: "", spares: 0 });
  expect(hit("refill")).toBeUndefined();
  expect(hit("reload")?.disabled).toBe(true);
  state({ price: 0 });
  expect(hit("refill")?.disabled).toBe(true);
  expect(hit("reload")?.disabled).toBe(true);
  state({ unlimited: true });
  expect(hit("ammo-test")?.disabled).toBe(false);
  expect(hit("refill")?.disabled).toBe(true);
  expect(hit("reload")?.disabled).toBe(true);
});

const bunk = (more: Partial<ObjectTipState> = {}): ObjectTipState => ({
  name: "Crew bunk",
  brief: true,
  rows: [
    { id: "lie", label: "Lie down in crew bunk", key: "E", allowed: true },
    { id: "sit", label: "Sit on crew bunk", key: "X", allowed: true },
    { id: "move", label: "Move", allowed: false, why: "Too far away" },
  ],
  ...more,
});
const beside = { x: 600, y: 300, w: 60, h: 50 };

test("the tooltip stands beside its object, with the default action alone until it is asked for", () => {
  let tip: ObjectTipState | undefined = bunk({ anchor: beside });
  const { ui, draw, actions } = hud({}, { objectTip: () => tip });
  const rows = () => ui.hits.filter((h) => h.id.startsWith("object-tip-"));
  draw();
  expect(rows().map((h) => h.id)).toEqual(["object-tip-lie"]);
  expect(rows()[0]!.rect.x).toBeGreaterThan(beside.x + beside.w);
  expect(rows()[0]!.rect.x).toBeLessThan(beside.x + beside.w + 40);
  rows()[0]!.action!();
  expect(actions.objectAction).toHaveBeenCalledExactlyOnceWith("lie");
  tip = bunk({ anchor: beside, brief: false });
  draw();
  expect(rows().map((h) => [h.id, !!h.disabled])).toEqual([
    ["object-tip-lie", false],
    ["object-tip-sit", false],
    ["object-tip-move", true],
  ]);
  tip = undefined;
  draw();
  expect(rows()).toEqual([]);
});

test("the tooltip keeps off the face and the words of who stands behind the counter", () => {
  const counter = { x: 430, y: 300, w: 100, h: 40 },
    face = { x: 480, y: 262, h: 24 };
  const { ui, draw, actions } = hud(
    {},
    {
      objectTip: () => bunk({ anchor: counter }),
      // Nothing is free but the place above the counter, over the face.
      faces: vi.fn(() => [face]),
    },
  );
  actions.speech.mockReturnValue([
    { id: "a", text: "Hello there.", shown: 99, x: face.x, y: face.y },
  ]);
  const words = vi.spyOn(ui, "text");
  draw();
  const { rect } = ui.hits.find((h) => h.id === "object-tip-lie")!;
  const [, x, y] = words.mock.calls.find(([t]) => t === "Hello there.")!;
  for (const [px, py] of [
    [face.x, face.y + face.h / 2],
    [x, y],
  ])
    expect(
      px! > rect.x &&
        px! < rect.x + rect.w &&
        py! > rect.y &&
        py! < rect.y + rect.h,
    ).toBe(false);
});

test("what is asked for but not in the picture has no tooltip, the own seat keeps its place below", () => {
  let tip = bunk({ brief: false });
  const { ui, draw } = hud({}, { objectTip: () => tip });
  const find = (id: string) => ui.hits.find((h) => h.id === id);
  draw();
  expect(find("object-tip-lie")).toBeUndefined();
  tip = bunk();
  draw();
  const { rect } = find("object-tip-lie")!;
  expect(rect.x).toBeGreaterThan(ui.width / 2);
  expect(rect.y).toBeGreaterThan(ui.height / 2);
});

test("the tooltip hides with the menu, a window, death and a lost connection", () => {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  const { ui, game, draw, state, actions } = hud(
    {},
    {
      objectTip: () => bunk({ anchor: beside }),
    },
  );
  const shows = (next: Partial<GameUIState> = {}) => {
    game.update({ ...state, ...next }, actions);
    draw();
    return [
      ui.hits.some((h) => h.id === "object-tip-lie"),
      ui.frameRevision!().includes("Crew bunk"),
    ];
  };
  expect(shows()).toEqual([true, true]);
  expect(shows({ connected: false })).toEqual([false, false]);
  expect(shows({ vitals: { health: 0, state: "dead" } as never })).toEqual([
    false,
    false,
  ]);
  expect(shows()).toEqual([true, true]);
  ui.escape!();
  expect(shows()).toEqual([false, false]);
});

test("the picture is painted again when the object moved a pixel, not for less", () => {
  let x = 600;
  const { ui } = hud(
    {},
    {
      objectTip: () => bunk({ anchor: { ...beside, x } }),
    },
  );
  const first = ui.frameRevision!();
  x = 600.3;
  expect(ui.frameRevision!()).toBe(first);
  x = 601;
  expect(ui.frameRevision!()).not.toBe(first);
});

test("climbing over is offered in the corner, or above the tooltip that stands there", () => {
  const vault = vi.fn();
  let tip: ObjectTipState | undefined = bunk();
  const { ui, draw } = hud(
    { vaultPrompt: true },
    {
      vault,
      objectTip: () => tip,
    },
  );
  const rect = (id: string) => ui.hits.find((h) => h.id === id)!.rect;
  draw();
  const above = rect("vault");
  expect(above.y + above.h).toBeLessThanOrEqual(rect("object-tip-lie").y);
  ui.hits.find((h) => h.id === "vault")!.action!();
  expect(vault).toHaveBeenCalledOnce();
  tip = undefined;
  draw();
  expect(rect("vault").y).toBeGreaterThan(above.y);
});

test("airlock timer repaints only on tenths, leaves E in charge and hides with menu", () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  try {
    const { ui, draw, actions } = hud(
      {
        airlock: {
          phase: "Depressurising",
          pressureKpa: 59.99,
          unsafe: true,
          cycle: { endsMicros: 3100000n, cycleMicros: 3000000 },
        },
      },
      {
        objectTip: () => ({
          name: "Wall button",
          brief: true,
          rows: [
            { id: "button", label: "Cycle airlock", key: "E", allowed: true },
          ],
        }),
      },
    );
    const text = vi.spyOn(ui, "text");
    const first = ui.frameRevision();
    draw();
    expect(text.mock.calls.map(([s]) => s)).toEqual(
      expect.arrayContaining(["Depressurising", "59.9 kPa", "2.1 s"]),
    );
    ui.hits.find((h) => h.id === "object-tip-button")!.action!();
    expect(actions.objectAction).toHaveBeenCalledExactlyOnceWith("button");
    now.mockReturnValue(1099);
    expect(ui.frameRevision()).toBe(first);
    now.mockReturnValue(1100);
    expect(ui.frameRevision()).not.toBe(first);
    ui.escape();
    text.mockClear();
    draw();
    expect(ui.frameRevision()).toBe("");
    expect(text.mock.calls.map(([s]) => s)).not.toContain("Depressurising");
  } finally {
    now.mockRestore();
  }
});

test("the aim readout keeps clear of the docking panel, and hides once a berth is given", () => {
  const free = ["N1", "N2", "N3", "N4", "H2", "H3", "ORE", "REFIT", "C1"].map(
    (id) => ({ id, place: id < "H" ? "Cargo bays" : "Hangars" }),
  );
  const none: DockingPanelState = {
    station: "Keystone",
    phase: "",
    rangeM: 52,
    free,
    berthId: "",
    queue: 0,
    pending: false,
  };
  const given = {
    berthId: "N2",
    approach: {
      text: "Fly down the lane to N2.",
      distanceM: 87,
      speedMs: 8.2,
      offsetM: 12,
    },
  };
  let shown = 0,
    panels = 0;
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [667, 375],
    [844, 390],
    [960, 540],
    [1024, 768],
    [1280, 720],
    [1897, 1067],
  ])
    for (const x of [0.02, 0.15, 0.3, 0.5, 0.8])
      for (const y of [0.1, 0.35, 0.5, 0.65, 0.9]) {
        const { ui, draw, actions } = hud({
          interior: false,
          seated: true,
          shipHud: helm,
        });
        let berth = none;
        Object.assign(actions, {
          docking: { read: () => berth },
          readOverlay: () => ({
            origin: { x: 0.5, y: 0.5 },
            pointer: { x, y },
            arc: 1,
            range: 400,
            effective: 280,
            distance: 98,
            damage: 1,
            inside: true,
            edges: [],
            inner: [],
            outer: [],
            contacts: [],
          }),
        });
        Object.assign(ui, { width, height });
        const readout = vi.spyOn(fireControl, "drawEnvelope");
        const plates = vi.spyOn(hudKit, "drawPlate");
        const paint = () => {
          // The readout goes round the panels of the frame before.
          for (let i = 0; i < 2; i++) {
            plates.mockClear();
            (ui as unknown as { frameRevision(): void }).frameRevision();
            draw();
          }
          expect(readout).toHaveBeenCalled();
          const rects = plates.mock.calls.map(([, r]) => r);
          return {
            // The arc and its readout are drawn before every panel.
            hint: plates.mock.calls.find(
              ([, r, o]) => o?.passive && r.h === 48,
            )?.[1],
            // Below the ship's own panel, on the same edge.
            panel: rects.find((r) => r.x === 12 && r.y > 120 && r.h > 90),
          };
        };
        for (const choosing of [false, true]) {
          if (choosing) ui.hits.find((h) => h.id === "dock-ask")?.action!();
          const { hint, panel } = paint();
          if (hint) shown++;
          if (panel) panels++;
          if (hint && panel)
            expect(
              overlaps(hint, panel),
              JSON.stringify({ width, height, x, y, hint, panel }),
            ).toBe(false);
        }
        for (const phase of ["assigned", "clamping", "docked"]) {
          berth = { ...none, ...given, phase };
          expect(paint().hint).toBeUndefined();
        }
        vi.restoreAllMocks();
      }
  expect(shown).toBeGreaterThan(250);
  expect(panels).toBeGreaterThan(200);
});
