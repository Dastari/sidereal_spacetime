import { expect, it, vi } from "vitest";
import type { DockingPanelActions, DockingPanelState } from "../docking-panel";
import { berthOrders, canShoot } from "./helm";
import type { GameUIState } from "../index";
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
