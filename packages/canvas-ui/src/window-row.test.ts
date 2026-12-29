/** Every window of the player opens in one step, however they play (#3039). */
import { afterEach, expect, it, vi } from "vitest";
import {
  fixtureActions,
  states,
} from "../../../scripts/game-ui-review/fixtures";
import { createGameUI, type GameUIState } from "./index";
import { createBindings } from "./input/bindings";
import { createPlayerControls } from "./input/controls";
import { kitFixture } from "./kit/test-fixture";
import { overlaps } from "./layout";
import { CanvasUI } from "./toolkit";

vi.mock("./scene-surface", () => ({ sceneSurface: () => undefined }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const { invalidate } = CanvasUI.prototype;
type Listener = (e: object) => void;
function play(
  w: number,
  h: number,
  name: "foot" | "helm" = "foot",
  aboard?: Pick<GameUIState, "flightTelemetry">,
) {
  vi.stubGlobal("innerWidth", w);
  vi.stubGlobal("innerHeight", h);
  vi.stubGlobal(
    "KeyboardEvent",
    class {
      constructor(_: string, init: object) {
        Object.assign(this, init, { preventDefault() {} });
        Object.assign(this, { stopImmediatePropagation() {} });
      }
    },
  );
  vi.stubGlobal(
    "Image",
    class {
      addEventListener() {}
    },
  );
  const f = kitFixture(w, h),
    on = new Map<string, Listener[]>(),
    listen = (name: string, run: Listener) =>
      on.set(name, [...(on.get(name) ?? []), run]);
  let ui!: CanvasUI;
  vi.spyOn(CanvasUI.prototype, "invalidate").mockImplementation(function (
    this: CanvasUI,
  ) {
    if (this !== f.ui) ui = this;
    invalidate.call(this);
  });
  const { canvas } = f.ui;
  vi.spyOn(window, "addEventListener").mockImplementation(listen as never);
  canvas.addEventListener = listen as never;
  let state: GameUIState = {
    ...states[name]!,
    progress: states.foot!.progress,
    ...aboard,
  };
  const opened: string[] = [],
    controls = createPlayerControls(createBindings()),
    actions = {
      ...fixtureActions(
        () => state,
        (patch) => (state = { ...state, ...patch }),
        () => {},
      ),
      openService: (id: string) => void opened.push(id),
      stationMap: {
        toggle: () => !!opened.push("map"),
        knows: () => true,
        open() {},
      },
      readService: () => undefined,
      controls,
      shipWindow: () => ({
        read: () => undefined,
        picture: () => undefined,
        ...{ flip() {}, repair() {}, aimDrones() {}, dispose() {} },
      }),
    };
  const game = createGameUI(canvas, undefined as never, state, actions);
  const settle = () => {
    for (let i = 0; i < 3; i++) {
      f.advance(60);
      game.update({ ...state }, actions);
      game.invalidate();
      ui.paint();
    }
  };
  const fire = (type: string, more: object) => {
    let stopped = false;
    for (const run of on.get(type) ?? [])
      if (!stopped)
        run({
          ...{ button: 0, pointerId: 1, target: canvas, repeat: false },
          ...more,
          preventDefault() {},
          stopPropagation() {},
          stopImmediatePropagation: () => (stopped = true),
        });
  };
  const at = (id: string) =>
    [...ui.hits].reverse().find((hit) => hit.id === id)?.rect;
  settle();
  return {
    ...{ game, opened, at, settle },
    get ui() {
      return ui;
    },
    press(id: string, pointerType: "mouse" | "touch") {
      const r = at(id);
      if (!r) throw new Error(`No ${id} among ${ui.hits.map((hit) => hit.id)}`);
      const point = { clientX: r.x + r.w / 2, clientY: r.y + r.h / 2 };
      for (const type of ["pointerdown", "pointerup"])
        fire(type, { ...point, pointerType });
      settle();
    },
    key(code: string) {
      fire("keydown", { code, key: code });
      settle();
    },
    /** The Menu button of a controller, as the game hears it. */
    menuButton() {
      vi.spyOn(controls, "device", "get").mockReturnValue("gamepad");
      controls.toInterface({
        ...{ id: "menu", down: true, repeat: false, source: "gamepad" },
      });
      settle();
    },
    pad(command: Parameters<CanvasUI["padCommand"]>[0]) {
      ui.padCommand(command);
      settle();
    },
  };
}
const ROW = ["quests", "map", "inventory", "character", "skills", "ship"];
const WINDOWS = [...ROW, "factions"].map((id) => "window-" + id);
type Game = ReturnType<typeof play>;
/** Which window is there now. */
function shown(g: Game) {
  const has = (id: string) => g.ui.hits.some((hit) => hit.id.startsWith(id));
  return g.opened.at(-1) === "ship-systems"
    ? "ship"
    : (g.opened.at(-1) ??
        (has("diplomacy-") ? "factions" : undefined) ??
        ["inventory", "character", "skills"].find((id) => has(id + "-close")));
}
/** The quests have their key too; the game answers it outside of the interface. */
const nameOf = (id: string) => id.replace("window-", "");

it("opens each of them with the mouse and with a finger", () => {
  for (const pointer of ["mouse", "touch"] as const)
    for (const id of WINDOWS) {
      const g = play(1920, 1080);
      g.press(id, pointer);
      expect(shown(g), `${id} by ${pointer}`).toBe(nameOf(id));
    }
});
it("opens each of them with its key", () => {
  const keys = ["KeyM", "KeyI", "KeyU", "KeyK", "KeyY", "KeyF"];
  for (const [i, code] of keys.entries()) {
    const g = play(1920, 1080);
    g.key(code);
    expect(shown(g), code).toBe(nameOf(WINDOWS[i + 1]!));
  }
});
it("closes the ship window with the key that opened it, also after the Tab key", () => {
  const reading = { id: "ship" } as never,
    g = play(1920, 1080, "foot", {
      flightTelemetry: { id: "ship", read: () => reading },
    }),
    open = () => !!g.at("ship-window-close");
  for (const code of ["KeyY", "F2"]) {
    g.key(code);
    expect(open(), code).toBe(true);
    g.key("Tab");
    expect(g.ui.keyboard).toBe(true);
    g.key(code);
    expect(open(), `${code} after Tab`).toBe(false);
  }
});
it("walks along the row with a controller, and leaves it again", () => {
  const g = play(1920, 1080);
  g.menuButton();
  expect(g.ui.focus).toBe(WINDOWS[0]);
  expect(g.game.blocked()).toBe(true);
  for (const id of WINDOWS.slice(1)) {
    g.pad("right");
    expect(g.ui.focus).toBe(id);
  }
  g.pad("right");
  expect(g.ui.focus).toBe("menu");
  g.pad("right");
  g.pad("confirm");
  expect(g.opened).toEqual(["quests"]);
  g.menuButton();
  g.pad("back");
  expect(g.game.blocked()).toBe(false);
});
it("covers neither the place nor the strip of the helm, and folds where it must", () => {
  for (const [w, h] of [
    [2752, 991],
    [1920, 1080],
    [1280, 720],
    [1024, 700],
    [700, 600],
  ] as const)
    for (const name of ["foot", "helm"] as const) {
      const g = play(w, h, name),
        row = WINDOWS.map(g.at).filter((r) => !!r),
        list = g.at("window-list");
      expect(!!list || row.length >= 6, `${name} at ${w}`).toBe(true);
      const signs = [...row, list, g.at("menu")].filter((r) => !!r);
      for (const r of signs) {
        expect(r.w).toBeGreaterThanOrEqual(44);
        expect(r.h).toBeGreaterThanOrEqual(40);
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(w);
      }
      const others = g.ui.hits.filter(
        ({ id }) => id !== "menu" && !id.startsWith("window-"),
      );
      for (const r of signs)
        for (const { id, rect } of others)
          expect(overlaps(r, rect), `${id}, ${name} at ${w}`).toBe(false);
      if (!list) continue;
      g.press("window-list", "mouse");
      g.press("window-list-window-quests", "mouse");
      expect(g.opened).toEqual(["quests"]);
    }
});
