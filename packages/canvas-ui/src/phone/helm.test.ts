import { afterEach, expect, it, vi } from "vitest";
import type { DockingPanelActions, DockingPanelState } from "../docking-panel";
import { helm, berthOrders, canShoot } from "./helm";
import type { GameUIState } from "../index";
import { kitFixture } from "../kit/test-fixture";
import { createPlayerControls } from "../input/controls";
import type { QuestView } from "../talk/quest-log";
import { goalLine } from "./goal";
import { overlaps, type Rect } from "../layout";
import { alarmRect, onPicture } from "../kit/display/hud";
import {
  fixtureActions,
  states,
} from "../../../../scripts/game-ui-review/fixtures";
import { chatRect, ownPlace, type Play } from "./play";

it("requests only an offered berth and keeps undocking explicit", () => {
  const requestBerth = vi.fn(),
    leaveBerth = vi.fn(),
    m = { requestBerth, leaveBerth } as unknown as DockingPanelActions;
  const s: DockingPanelState = {
    station: "Station",
    phase: "",
    rangeM: 70,
    free: [{ id: "A", place: "Pad" }],
    berthId: "",
    queue: 0,
    pending: false,
  };
  expect(berthOrders({ ...s, tooFar: true }, m)).toEqual([]);
  berthOrders(s, m).find(([id]) => id === "berth-A")![2]();
  expect(requestBerth).toHaveBeenCalledWith("A");
  const docked = berthOrders({ ...s, phase: "docked" }, m);
  expect(leaveBerth).not.toHaveBeenCalled();
  docked.find(([id]) => id === "dock-leave")![2]();
  expect(leaveBerth).toHaveBeenCalledOnce();
});
it("only uses the current ship bank outside the deck", () => {
  const s = {
    seated: true,
    shipHud: { fire: { active: { count: 1 } } },
  } as GameUIState;
  expect(canShoot(s)).toBe(true);
  expect(canShoot({ ...s, interior: true })).toBe(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("keeps leaving distinct from staying and withdraws the choice when seat access goes away", () => {
  const f = kitFixture(844, 390),
    action = vi.fn();
  const row = { id: "leave-helm", label: "Leave the helm", allowed: true };
  const p: Play = {
    ui: f.ui,
    controls: createPlayerControls(),
    state: { seated: true, shipHud: {} } as GameUIState,
    actions: { objectAction: action } as unknown as Play["actions"],
    menu: vi.fn(),
    map: vi.fn(),
    say: () => false,
    tip: { name: "Pilot chair", brief: true, rows: [row] },
  };
  f.ui.draw = () => helm(p);
  f.paint();
  f.click("phone-leave");
  f.click("order-stay");
  expect(action).not.toHaveBeenCalled();
  f.click("phone-leave");
  row.allowed = false;
  f.paint();
  expect(f.ui.hits.some((h) => h.id === "order-leave")).toBe(false);
  row.allowed = true;
  f.paint();
  f.click("phone-leave");
  f.click("order-leave");
  expect(action).toHaveBeenCalledExactlyOnceWith("leave-helm");
});

it("leaves the seat with one press in a berth", () => {
  const f = kitFixture(390, 844),
    action = vi.fn(),
    row = { id: "leave-helm", label: "Leave the helm", allowed: true };
  f.ui.draw = () =>
    helm({
      ui: f.ui,
      controls: createPlayerControls(),
      state: {
        seated: true,
        shipHud: {},
      } as GameUIState,
      actions: {
        objectAction: action,
        docking: { read: () => ({ phase: "docked", free: [] }) },
      } as unknown as Play["actions"],
      menu: vi.fn(),
      map: vi.fn(),
      say: () => false,
      tip: { name: "Pilot chair", brief: true, rows: [row] },
    });
  f.paint();
  f.click("phone-leave");
  expect(action).toHaveBeenCalledExactlyOnceWith("leave-helm");
});

const LONG_GOAL = {
  ...{ id: "goal", name: "Goal", level: 1, giver: "", place: "", parts: [] },
  steps: [
    {
      text: "Bring twelve crates of ice from the outer ring to the freight exchange",
      done: false,
      ...{ have: 3, of: 12 },
    },
  ],
  ...{ reward: { credits: 0, items: [] }, ready: false, tracked: true },
  ...{ way: true, leftS: 4000 },
} as unknown as QuestView;
const PHONES = [
  [320, 568],
  [360, 640],
  [375, 667],
  [390, 844],
  [430, 932],
  [568, 320],
  [667, 375],
  [844, 390],
] as const;
it.each(PHONES)(
  "covers neither the own ship nor the chat on a phone of %i x %i",
  (w, h) => {
    const f = kitFixture(w, h),
      station = states["target-station"]!,
      state = {
        ...station,
        shipHud: { ...station.shipHud!, incomingMissiles: 12 },
      },
      alarms: Rect[] = [];
    const p: Play = {
      ui: f.ui,
      controls: createPlayerControls(),
      state,
      actions: fixtureActions(
        () => state,
        () => {},
        () => {},
      ),
      menu: vi.fn(),
      map: vi.fn(),
      say: () => false,
      alarm: (...places) =>
        places.forEach((at) =>
          alarms.push(
            alarmRect(
              f.ui,
              { icon: "missile", text: "12 missiles incoming" },
              at,
            ),
          ),
        ),
      goal: (area) => void goalLine(f.ui, area, LONG_GOAL, vi.fn()),
    };
    // As in the game: nothing here has a panel.
    f.ui.draw = () => {
      alarms.length = 0;
      onPicture(f.ui, undefined, () => helm(p));
    };
    const clear = () => {
      f.paint();
      // Wherever a target pushes the warning, it covers nothing.
      expect(alarms.length).toBe(h === 568 ? 1 : 2);
      for (const alarm of alarms) {
        expect(alarm.x).toBeGreaterThanOrEqual(0);
        expect(alarm.x + alarm.w).toBeLessThanOrEqual(f.ui.width);
        for (const r of [ownPlace(f.ui), chatRect(f.ui, true)])
          expect(overlaps(alarm, r)).toBe(false);
      }
      if (!f.ui.hits.some((hit) => hit.id.startsWith("order-")))
        for (const alarm of alarms)
          for (const { id, rect } of f.ui.hits)
            if (id !== "phone-goal")
              expect(overlaps(rect, alarm), id).toBe(false);
      for (const free of [ownPlace(f.ui), chatRect(f.ui, true)]) {
        for (const { id, rect } of f.ui.hits)
          expect(overlaps(rect, free), id).toBe(false);
        for (const rect of f.ui.panels)
          expect(overlaps(rect, free)).toBe(false);
      }
    };
    clear();
    // The orders of the target, and whatever else opens a list.
    for (const id of ["phone-strip", "phone-more", "phone-group"]) {
      f.click(id);
      clear();
      expect(f.ui.hits.some((hit) => hit.id.startsWith("order-"))).toBe(true);
      f.click("phone-strip");
      clear();
    }
  },
);

it("takes the station right here with one press", () => {
  const f = kitFixture(390, 844),
    select = vi.fn();
  const p = {
    ui: f.ui,
    controls: createPlayerControls(),
    state: { seated: true, shipHud: {} } as GameUIState,
    actions: {
      target: {
        read: () => undefined,
        readings: () => [],
        hint: () => ({
          id: "space:station:k",
          name: "KEYSTONE",
          text: "Close enough to dock",
        }),
        select,
      },
    } as unknown as Play["actions"],
    menu: vi.fn(),
    map: vi.fn(),
    say: () => false,
  } as Play;
  f.ui.draw = () => helm(p);
  f.paint();
  f.click("phone-strip");
  expect(select).toHaveBeenCalledExactlyOnceWith("space:station:k");
});

it.each([320, 390])(
  "keeps grid coverage separate from capacitor charge at %i px",
  (width) => {
    const f = kitFixture(width, 700),
      words: string[] = [];
    f.ui.ctx.fillText = (text: string) => void words.push(text);
    const grid = {
      generationW: 100000,
      demandW: 244000,
      brownout: false,
      capacitors: { percent: 95, direction: -1 },
    };
    const p: Play = {
      ui: f.ui,
      controls: createPlayerControls(),
      state: {
        ...states["target-station"]!,
        seated: true,
        shipHud: {
          ...states["target-station"]!.shipHud!,
          grid,
          shields: [
            { sector: 0, chargeHp: 55, capacityHp: 100, powered: true },
          ],
          propellant: { remainingL: 1, capacityL: 10 },
        },
      },
      actions: {} as Play["actions"],
      menu: vi.fn(),
      map: vi.fn(),
      say: () => false,
    };
    f.ui.draw = () => helm(p);
    f.paint();
    expect(words).toEqual(
      expect.arrayContaining([
        "41%",
        ...(width === 320 ? ["95%", "↓"] : ["95%↓"]),
        "55%",
        "10%",
      ]),
    );
    words.length = 0;
    grid.demandW = 50000;
    grid.capacitors = { percent: 15, direction: 1 };
    f.paint();
    expect(words).toEqual(
      expect.arrayContaining([
        "100%",
        "Low",
        ...(width === 320 ? ["15%", "↑"] : ["15%↑"]),
      ]),
    );
  },
);
