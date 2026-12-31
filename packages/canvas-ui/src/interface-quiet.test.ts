/** The rules of what the interface may cost (owner, 2026-12-28: speed first). */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { stationIdle } from "@sidereal/render/render-quality";
import {
  fixtureActions,
  states,
} from "../../../scripts/game-ui-review/fixtures";
import { createGameUI, type GameUIActions, type GameUIState } from "./index";
import { inkContext } from "./kit/test-context";
import { kitFixture } from "./kit/test-fixture";
import type { Rect } from "./layout";
import type { CanvasServiceView } from "./ship-systems";
import { workArea } from "./work-area";

const W = 1280,
  H = 720;
const surface = vi.hoisted(() => ({
  make: () => undefined as unknown,
  paint: () => {},
}));
vi.mock("./scene-surface", () => ({
  sceneSurface: () => (paint: () => void) => {
    surface.paint = paint;
    return surface.make();
  },
}));
let sent: Rect[] = [];
beforeEach(() => {
  sent = [];
  const layer = (on: Rect[]) => {
    const ctx = inkContext();
    return {
      layer: { isEnabled: true, dispose() {} },
      texture: {
        ...{ hasAlpha: true, getContext: () => ctx, scaleTo() {} },
        send: (part?: Rect) => void on.push(part ?? { x: 0, y: 0, w: W, h: H }),
        dispose() {},
      },
    };
  };
  surface.make = () => ({ ...layer(sent), marks: layer([]), stop() {} });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function play(
  name: string,
  change: Partial<GameUIState> = {},
  service?: CanvasServiceView,
  more: Partial<GameUIActions> = {},
) {
  vi.stubGlobal(
    "Image",
    class {
      addEventListener() {}
    },
  );
  vi.stubGlobal("innerWidth", W);
  vi.stubGlobal("innerHeight", H);
  const f = kitFixture(W, H);
  Object.assign(document, {
    createElement: () => ({ getContext: () => inkContext() }),
  });
  let state = { ...states[name]!, ...change },
    drift = 0;
  const actions = fixtureActions(
      () => state,
      () => {},
      () => {},
    ),
    scene = {};
  if (service) actions.readService = () => service;
  Object.assign(actions, more);
  const game = createGameUI(f.ui.canvas, scene as never, state, actions);
  /** Frames of the picture, and what the server says twenty times a second. */
  const run = (ms: number, next: (t: number) => Partial<GameUIState>) => {
    sent.length = 0;
    const before = game.paintMetrics();
    for (let t = 0; t < ms; t += 10) {
      f.advance(10);
      if (t % 50 === 0) {
        // Nobody can see so small a step.
        state = { ...state, y: -402.1 + ++drift * 1e-9, ...next(t) };
        game.update(state, actions);
      }
      surface.paint();
    }
    const now = game.paintMetrics();
    return {
      whole: now.repaints - before.repaints,
      pieces: (now.pieces ?? 0) - (before.pieces ?? 0),
      sent: [...sent],
    };
  };
  if (name === "chart") game.openChart();
  run(1000, () => ({}));
  return { game, run, scene, canvas: f.ui.canvas };
}
const still = () => ({}),
  NOTHING = { whole: 0, pieces: 0, sent: [] };

it("blocks spare station work as soon as a window opens, before the next paint", () => {
  const { scene, game } = play("foot");
  expect(stationIdle(scene)).toBe(true);
  game.openChart();
  expect(stationIdle(scene)).toBe(false);
  game.dispose();
  expect(stationIdle(scene)).toBe(true);
});

it.each(["helm", "foot", "trouble", "station", "autopilot", "chart"])(
  "a quiet %s paints nothing for a second",
  (name) => {
    const { run } = play(name);
    expect(run(1000, still)).toEqual(NOTHING);
  },
);

it("a walk paints nothing: the place alone stands nowhere on the picture", () => {
  const { run } = play("foot");
  expect(run(1000, (t) => ({ x: t / 100, y: t / 300 }))).toEqual(NOTHING);
});

it("on the way to a job the distance and the key to climb over things paint only their lines", () => {
  let left = 100;
  const { run } = play("foot", { vaultPrompt: false }, undefined, {
    questTracker: { follow() {}, choose() {} },
    quests: () => [
      {
        ...{ id: "job", name: "Night shift", level: 1, giver: "Ade" },
        ...{ place: "Keystone", parts: [] },
        steps: [
          { text: "Find Ade Okonkwo behind the freight lift", done: false },
        ],
        ...{ reward: { money: [], items: [] }, ready: false, way: true },
        ...{ tracked: true, leads: true },
        routeLength: `${left} m`,
      },
    ],
  });
  const way = run(3000, (t) => {
    left = 100 - 10 * Math.floor(t / 500);
    return {};
  });
  expect(way).toMatchObject({ whole: 0, pieces: 5 });
  for (const { w, h } of way.sent) expect(w * h).toBeLessThan(200 * 40);
  expect(run(1000, (t) => ({ vaultPrompt: t < 500 }))).toMatchObject({
    ...{ whole: 0, pieces: 2 },
  });
});

it("a speed that runs paints its own field alone, ten times a second at most", () => {
  const { run } = play("helm"),
    { whole, pieces, sent } = run(1000, (t) => ({ speed: 142.6 + t / 90 }));
  expect(whole).toBe(0);
  expect(pieces).toBeGreaterThanOrEqual(8);
  expect(pieces).toBeLessThanOrEqual(10);
  // Its number, not the plate it stands on.
  for (const { w, h } of sent) expect(w * h).toBeLessThan(90 * 45);
});

it("what a fight, a flight and a suit use up is painted in its plate, ten times a second at most", () => {
  const plate = (name: string, next: (t: number, s: GameUIState) => object) => {
      const { run } = play(name);
      return run(1000, (t) => next(t, states[name]!));
    },
    fight = plate("helm", (t, { shipHud }) => ({
      shipHud: {
        ...shipHud,
        shields: shipHud!.shields!.map((s) => ({
          ...s,
          chargeHp: 700 - t / 5,
        })),
        integrity: { ...shipHud!.integrity!, hp: 8000 - t },
      },
    })),
    suit = plate("eva", (t, { eva }) => ({
      eva: {
        ...eva,
        reserves: {
          ...eva!.reserves,
          oxygenLitres: { current: 400 - t / 10, max: 600 },
        },
      },
    }));
  for (const { whole, pieces } of [fight, suit]) {
    expect(whole).toBe(0);
    expect(pieces).toBeGreaterThanOrEqual(8);
    expect(pieces).toBeLessThanOrEqual(10);
  }
});

it("the slow beat of a missile alarm paints its own line alone, and stands still where flashes are off", () => {
  const { shipHud } = states.helm!,
    under = { shipHud: { ...shipHud!, incomingMissiles: 2 } },
    { whole, pieces, sent } = play("helm", under).run(2400, still);
  expect(whole).toBe(0);
  expect(pieces).toBe(4);
  // Its disc, not the words beside it.
  for (const { w, h } of sent) expect(w * h).toBeLessThan(60 * 60);
  expect(
    play("helm", { ...under, reducedFlash: true }).run(2400, still),
  ).toEqual(NOTHING);
});

it("paints nothing while another tool has the screen, and everything after it", () => {
  const { game, run } = play("helm"),
    fly = (t: number) => ({ speed: 142 + t });
  game.setVisible(false);
  expect(run(1000, fly)).toEqual(NOTHING);
  game.setVisible(true);
  expect(run(1000, still).whole).toBeGreaterThan(0);
});

it("an open inventory is hardly painted for the flight behind it", () => {
  const { game, run } = play("helm");
  expect(game.openContainer(states.helm!.inventory!.containers[0]!.id)).toBe(
    true,
  );
  run(1000, still);
  expect(game.blocked()).toBe(true);
  const { whole, sent } = run(1000, (t) => ({ speed: 142 + t, x: t, y: t }));
  expect(whole).toBeLessThanOrEqual(2);
  expect(sent).toEqual([]);
});

it("the map of a slow ship stands still, and its distances run ten times a second at most", () => {
  const { run } = play("chart"),
    { whole, sent } = run(1000, (t) => ({ x: 1284.6 + t / 1000 }));
  expect(whole).toBeLessThanOrEqual(10);
  for (const { w, h } of sent) expect(w * h).toBeLessThan((W * H) / 20);
});

it("what the helm does now, its speed in transit and the way left, is painted in the strip and the plate alone", () => {
  const helm = (name: string, next: (t: number) => object) =>
      play(name).run(1000, (t) => ({
        speed: 48_000 + 90 * t,
        shipHud: { ...states[name]!.shipHud!, ...next(t) },
      })),
    charging = helm("charging", (t) => ({ transitSpeed: 48_000 + 90 * t })),
    route = helm("autopilot", (t) => ({
      route: {
        ...{ goal: "Keystone", left: `${40 - Math.floor(t / 500)} s` },
        progress: 0.72 + t / 5000,
      },
    }));
  for (const { whole, pieces, sent } of [charging, route]) {
    expect(whole).toBe(0);
    expect(pieces).toBeGreaterThanOrEqual(8);
    expect(pieces).toBeLessThanOrEqual(20);
    for (const { w, h } of sent) expect(w * h).toBeLessThan((W * H) / 30);
  }
});

it("no timer of the browser is stopped or set by flying", () => {
  const { run } = play("charging"),
    stop = vi.spyOn(globalThis, "clearTimeout"),
    set = vi.spyOn(globalThis, "setTimeout");
  // Another name makes the whole picture new.
  const { whole } = run(1000, (t) => ({
    shipName: "Sidereal " + t,
    speed: 48_000 + 90 * t,
  }));
  expect(whole).toBeGreaterThan(5);
  expect(stop).not.toHaveBeenCalled();
  expect(set).not.toHaveBeenCalled();
});

it("a window on a screen that became small has nothing left of the wide one", () => {
  const seen: unknown[] = [];
  const { canvas, run } = play("foot", {}, {
    draw: (ui) => void seen.push(ui.width, !!workArea(ui)),
  } as CanvasServiceView);
  expect(seen.slice(-2)).toEqual([W, true]);
  Object.assign(canvas, { clientWidth: 900, clientHeight: 620 });
  run(200, () => ({ speed: 1 }));
  expect(seen.slice(-2)).toEqual([900, false]);
});
