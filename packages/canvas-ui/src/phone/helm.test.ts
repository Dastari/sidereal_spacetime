import { afterEach, expect, it, vi } from "vitest";
import type { DockingPanelActions, DockingPanelState } from "../docking-panel";
import { helm, berthOrders, canShoot } from "./helm";
import type { GameUIState } from "../index";
import { kitFixture } from "../kit/test-fixture";
import { createPlayerControls } from "../input/controls";
import { overlaps } from "../layout";
import {
  fixtureActions,
  states,
} from "../../../../scripts/game-ui-review/fixtures";
import { ownPlace, type Play } from "./play";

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

it.each([
  [320, 568],
  [360, 640],
  [375, 667],
  [390, 844],
  [430, 932],
  [568, 320],
  [667, 375],
  [844, 390],
])("never covers the own ship on a phone of %i x %i", (w, h) => {
  const f = kitFixture(w, h),
    state = states["target-station"]!;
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
  };
  f.ui.draw = () => helm(p);
  const clear = () => {
    f.paint();
    const own = ownPlace(f.ui);
    for (const { id, rect } of f.ui.hits)
      expect(overlaps(rect, own), id).toBe(false);
    for (const rect of f.ui.panels) expect(overlaps(rect, own)).toBe(false);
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
});
