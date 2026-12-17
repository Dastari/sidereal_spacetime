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

it("tracks the broadcast station and the saved bilateral verdict through Fit, war and withdrawal", () => {
  const ui = {
    ctx: new Proxy(
      { arc: vi.fn() },
      { get: (t, k) => Reflect.get(t, k) ?? vi.fn() },
    ),
    width: 900,
    height: 620,
    hits: [],
    invalidate: vi.fn(),
    panel: vi.fn(),
    text: vi.fn(),
    button: vi.fn(),
    pointerPosition: () => ({ x: 0, y: 0 }),
  };
  const chart = createTacticalMap(
    ui as unknown as CanvasUI,
    {} as GameUIActions,
  );
  const fed = {
    id: "fed",
    name: "Federation",
    yourWar: false,
    theirWar: false,
    yours: 0,
    theirs: 0,
  };
  const state: Partial<GameUIState> = {
    x: 0,
    y: 0,
    shipName: "Bastion",
    reducedMotion: true,
    connected: true,
    status: "ready",
    destinations: [],
    tactical: {
      scope: "a",
      characterId: "a",
      systemId: "sys",
      canPilot: true,
      active: false,
    },
    factions: {
      rows: [fed],
      sentinel: { factionId: "fed", distanceM: 6000, x: 6000, y: 0 },
    },
  };
  const render = (snapshot: Partial<GameUIState>) => {
    ui.text.mockClear();
    ui.ctx.arc.mockClear();
    chart.draw(snapshot as GameUIState);
    return ui.text.mock.calls.map(([text]) => text);
  };
  chart.show(state as GameUIState);
  expect(render(state)).not.toContain("Sentinel  ·  6 km");
  ui.button.mock.calls.find(([id]) => id === "chart-fit")![3]();
  expect(render(state)).toEqual(
    expect.arrayContaining(["Sentinel  ·  6 km", "Federation  ·  At peace"]),
  );
  const verdict = (update: Partial<typeof fed> & { hostile?: boolean }) =>
    render({
      ...state,
      factions: { ...state.factions, rows: [{ ...fed, ...update }] },
    });
  expect(verdict({ hostile: true })).toContain("Federation  ·  Hostile");
  expect(
    ui.ctx.arc.mock.calls.some(
      ([x, , radius]) =>
        x > 450 && Math.abs(radius - (400 * 900) / (6000 * 1.18)) < 0.01,
    ),
  ).toBe(true);
  for (const war of [{ theirWar: true }, { yourWar: true }])
    expect(verdict(war)).toContain("Federation  ·  AT WAR");
  expect(verdict({ theirs: -75 })).toContain("Federation  ·  Hostile");
  expect(verdict({ theirs: -74 })).toContain("Federation  ·  At peace");
  expect(render({ ...state, factions: undefined })).not.toContain(
    "Sentinel  ·  6 km",
  );
});
