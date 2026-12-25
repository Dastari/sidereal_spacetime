import { expect, test, vi } from "vitest";
import {
  createDroneConsole,
  fallText,
  hitRate,
  type DroneConsoleState,
} from "./drone-console";
import { pages } from "./station-gallery";
import { serviceTestUi } from "./kit/test-ui";
import type { Rect } from "./layout";
import type { CanvasUI } from "./toolkit";

const empty: DroneConsoleState = {
  standing: 0,
  room: 20,
  wave: 0,
  endlessAmmo: false,
  armour: [
    { value: "none", label: "None" },
    { value: "heavy", label: "Heavy" },
  ],
  scores: [],
  falls: [],
};
function open(
  change: Partial<DroneConsoleState> = {},
  size: { width?: number; height?: number } = {},
) {
  let state = { ...empty, ...change };
  const actions = {
      spawn: vi.fn(),
      clear: vi.fn(),
      ammo: vi.fn(),
      collect: vi.fn(),
      close: vi.fn(),
    },
    painted: string[] = [];
  const buttons = new Map<
    string,
    { run: () => void; off: boolean; rect: Rect }
  >();
  const ui: CanvasUI = serviceTestUi(
    {
      button: (
        id: string,
        _label: string,
        rect: Rect,
        run: () => void,
        o?: { disabled?: boolean },
      ) => void buttons.set(id, { run, off: !!o?.disabled, rect }),
    },
    size,
  );
  // Whatever way the kit paints a label, it ends in the canvas context.
  const ctx = ui.ctx;
  Object.assign(ui, {
    ctx: new Proxy(ctx, {
      get: (target, key) =>
        key === "fillText"
          ? (text: string) => void painted.push(text)
          : Reflect.get(target, key),
    }),
  });
  ui.text = ((text: string) => void painted.push(text)) as CanvasUI["text"];
  const view = createDroneConsole(() => state, actions);
  const draw = () => {
    ui.hits.length = 0;
    buttons.clear();
    painted.length = 0;
    view.draw(ui);
  };
  draw();
  return {
    ui,
    actions,
    painted,
    set(next: Partial<DroneConsoleState>) {
      state = { ...state, ...next };
      draw();
    },
    press(id: string) {
      const hit = ui.hits.find((h) => h.id === id),
        button = buttons.get(id);
      if (hit) hit.action?.();
      else if (button && !button.off) button.run();
      else throw Error(`${id} cannot be pressed`);
      draw();
    },
    rect: (id: string) => buttons.get(id)?.rect,
    has: (id: string) => buttons.get(id)?.off === false,
  };
}

test("SPAWN sends exactly what is chosen", () => {
  const c = open();
  c.press("drone-setup-Drone-brute");
  c.press("drone-setup-Behaviour-hunt");
  c.press("drone-setup-Fires back-full");
  c.press("drone-setup-Comes back-waves");
  c.press("drone-setup-spawn");
  expect(c.actions.spawn).toHaveBeenCalledWith({
    droneType: "brute",
    count: 3,
    level: 0,
    behaviour: "hunt",
    armourId: "none",
    fire: "full",
    returns: "waves",
    side: "",
  });
  c.press("drone-setup-My ammo-endless");
  expect(c.actions.ammo).toHaveBeenCalledWith(true);
});

test("a full arena and a far console say why nothing can be asked for", () => {
  const c = open({ room: 2, standing: 18 });
  expect(c.has("drone-setup-spawn")).toBe(false);
  expect(c.painted.join(" ")).toContain("Only 2 more fit");
  expect(c.has("drone-setup-clear")).toBe(true);
  c.set({ room: 20, standing: 0, blocked: "Step up to the console." });
  expect(c.has("drone-setup-spawn")).toBe(false);
  expect(c.painted.join(" ")).toContain("Step up");
});

test("Spawn and Clear are in sight on a low screen without scrolling", () => {
  const c = open({ standing: 1 }, { width: 960, height: 540 });
  for (const id of ["drone-setup-spawn", "drone-setup-clear"]) {
    const rect = c.rect(id)!;
    expect(rect.y + rect.h, id).toBeLessThanOrEqual(540);
  }
  // The settings scroll above them.
  expect(c.ui.hits.some((h) => h.id.startsWith("drone-settings"))).toBe(true);
});

test("every control stays inside a phone screen", () => {
  const c = open({}, { width: 390, height: 844 });
  for (const h of c.ui.hits) {
    expect(h.rect.x).toBeGreaterThanOrEqual(0);
    expect(h.rect.x + h.rect.w).toBeLessThanOrEqual(390.5);
  }
});

test("the board counts what the server counted", () => {
  expect(hitRate({ shots: 0, hits: 0 })).toBe(0);
  expect(hitRate({ shots: 66, hits: 45 })).toBeCloseTo(0.68, 2);
  expect(
    fallText({
      id: "a",
      name: "Ana",
      drone: "Trooper",
      number: 2,
      level: 3,
      weapon: "Carbine",
      how: "shot",
      distanceM: 7.7,
      seconds: 2.44,
      atMs: 0,
    }),
  ).toBe("Level 3 · Carbine · 7.7 m · 2.4 s");
});

test("the board puts the highest damage per second first", () => {
  const c = open();
  const score = (name: string, dps: number) => ({
    id: name,
    own: false,
    name,
    damage: 10,
    taken: 0,
    shots: 1,
    hits: 1,
    kills: 0,
    falls: 0,
    farthestM: 1,
    dps,
    bestDps: dps,
  });
  c.press("drone-pages-board");
  c.set({ scores: [score("Slow", 2), score("Fast", 30), score("Middle", 9)] });
  const names = c.painted.filter((t) => ["SLOW", "FAST", "MIDDLE"].includes(t));
  expect(names).toEqual(["FAST", "MIDDLE", "SLOW"]);
});

test("the gallery pages draw, and are longer on a small screen", () => {
  vi.stubGlobal("Image", class {});
  // The building window lies over the game, the prizes and the desk scroll: all have a height of their own.
  const fixed = new Set(["build-line", "arena-prizes", "research"]);
  for (const page of pages) {
    const ui: CanvasUI = serviceTestUi({
      // A list hangs its keys on the button it just drew.
      button: (id: string, label: string, rect: Rect, action: () => void) =>
        void ui.hits.push({ id, label, rect, action }),
    });
    const draw = page.create(ui);
    const height = (w: number, h: number) => {
      const area = { x: 0, y: 0, w, h };
      return draw({ area, viewport: area, reducedMotion: true, time: 0 });
    };
    const small = height(380, 500),
      wide = height(940, 700);
    if (!fixed.has(page.id)) expect(small, page.id).toBeGreaterThan(wide);
  }
  vi.unstubAllGlobals();
});
