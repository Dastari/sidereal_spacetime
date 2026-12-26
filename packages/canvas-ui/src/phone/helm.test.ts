import { afterEach, expect, it, vi } from "vitest";
import type { DockingPanelActions, DockingPanelState } from "../docking-panel";
import { helm, berthOrders, canShoot } from "./helm";
import type { GameUIState } from "../index";
import { kitFixture } from "../kit/test-fixture";
import { createPlayerControls } from "../input/controls";
import type { Play } from "./play";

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
