import { it, expect, vi } from "vitest";
import {
  chartPoint,
  projectChart,
  zoomChart,
  createTacticalMap,
  routeLabel,
} from "./tactical-map";
import type { CanvasUI } from "./toolkit";
import type { GameUIState, GameUIActions } from "./index";
const r = { x: 11, y: 31, w: 1010, h: 540 },
  view = { x: -32931, y: 3881, scale: 4 };
it("keeps a north-up world point under the cursor at every zoom including the limits", () => {
  const cursor = { x: 112, y: 90 };
  const world = chartPoint(view, r, cursor);
  expect(world.y).toBeGreaterThan(view.y);
  for (const factor of [0.0001, 0.7, 2, 1e10]) {
    const next = zoomChart(view, r, cursor, factor);
    expect(projectChart(next, r, world).x).toBeCloseTo(cursor.x);
    expect(projectChart(next, r, world).y).toBeCloseTo(cursor.y);
  }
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
  ).toContain("270°");
});
