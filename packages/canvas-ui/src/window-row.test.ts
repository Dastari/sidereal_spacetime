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
import type { WarningView } from "./talk/warning";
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
  let shout: WarningView | undefined;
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
      warning: () => shout,
      chartHull: () => undefined,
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
    receiveMessage() {
      const sentMicros = BigInt(Date.now()) * 1000n;
      actions.chat!.read = () => [
        {
          id: "radio-1",
          channel: "radio",
          speaker: "",
          name: "Robin",
          body: "On the bridge.",
          own: false,
          sentMicros,
        },
      ];
    },
    set(warning: (typeof WARNINGS)[string]) {
      state = { ...state, ...warning.state?.(state) };
      shout = warning.shout ?? shout;
      settle();
    },
    /** What stands on the screen after a paint. */
    words() {
      const said: { text: string; x: number; y: number }[] = [],
        { ctx } = ui,
        write = ctx.fillText;
      ctx.fillText = (text: string, x: number, y: number) =>
        void said.push({ text, x, y });
      f.advance(60);
      game.invalidate();
      ui.paint();
      ctx.fillText = write;
      return said;
    },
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

it("only the pilot's held directions pass the chart, which still owns keys and pointer", () => {
  const g = play(1280, 720, "helm");
  expect(g.game.helmWindow()).toBe(false);
  g.game.openChart();
  expect(g.game.helmWindow()).toBe("chart");
  g.settle();
  expect(g.game.blocked()).toBe(true);
  expect(g.game.movementBlocked()).toBe(true);
  expect(g.game.pointerBlocked()).toBe(true);
  for (const code of ["KeyW", "Space", "Digit0"]) {
    expect(g.ui.shortcut(code)).toBe(true);
    expect(g.game.helmWindow()).toBe("chart");
  }
  g.key("Tab");
  expect(g.game.helmWindow()).toBe(true);
  g.key("KeyM");
  expect(g.game.helmWindow()).toBe(false);
  g.key("KeyI");
  expect(g.game.helmWindow()).toBe(true);
  const foot = play(1280, 720);
  foot.game.openChart();
  expect(foot.game.helmWindow()).toBe(true);
});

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

it.each(["hit", "burning", "radiation"])(
  "keeps compact chat clear of %s (#3015)",
  (mode) => {
    const g = play(960, 540);
    g.receiveMessage();
    g.set({
      state: (s) => ({
        vitals: {
          ...s.vitals!,
          state: "active",
          hitSequence: s.vitals!.hitSequence + 1n,
          radiationDose: mode === "radiation" ? 35 : 0,
        },
        effects:
          mode === "burning"
            ? [
                {
                  effect: "burning",
                  startedAt: 0,
                  endsAt: performance.now() + 8000,
                },
              ]
            : [],
      }),
      words: /health/,
    });
    const said = g.words(),
      prompt = g.at("open-chat")!;
    const y = (pattern: RegExp) =>
      said.find(({ text }) => pattern.test(text))!.y;
    const damage = y(/-14 health/);
    expect(y(/On the bridge/) + 16).toBeLessThan(damage);
    expect(damage + 20).toBeLessThan(prompt.y);
    if (mode === "burning")
      expect(y(/burning/i)).toBeGreaterThan(prompt.y + prompt.h);
    if (mode === "radiation")
      expect(y(/Radiation/) + 16).toBeLessThan(prompt.y);
    g.press("open-chat", "mouse");
    expect(g.at("chat-message")).toBeDefined();
    g.game.dispose();
  },
);

/** Every warning of the game, what is written, and its button with what that opens. */
const WARNINGS: Record<
  string,
  {
    state?: (s: GameUIState) => Partial<GameUIState>;
    shout?: WarningView;
    words: RegExp;
    button?: readonly [id: string, done: (g: Game) => boolean];
  }
> = {
  health: {
    state: (s) => ({ vitals: { ...s.vitals!, health: 18 } }),
    words: /^(Health )?18$/,
  },
  "a wound that is not deep": {
    state: (s) => ({
      vitals: { ...s.vitals!, health: s.vitals!.health - 7 },
    }),
    words: /^(Health )?\d+$/,
  },
  air: {
    state: () => ({
      suitWarning: { reason: "No air here", danger: true, due: 0n },
    }),
    words: /No air here/,
    button: ["suit-warning", (g) => g.opened.includes("eva-suit")],
  },
  fire: {
    state: () => ({ error: "Fire in Engineering. Spray or vent" }),
    words: /Fire in Engineering/,
  },
  missile: {
    state: () => ({
      shipHud: { ...states.helm!.shipHud!, incomingMissiles: 2 },
    }),
    words: /2 missiles incoming/,
  },
  attack: {
    state: () => ({
      tactical: states.helm!.tactical,
      stationAttackReport: {
        ...{ id: "a", name: "Station", startedMs: 0 },
        place: { x: 1, y: 2, gate: false },
      },
    }),
    words: /Station attacked/,
    button: ["station-attack-map", (g) => !g.at("ship-window-close")],
  },
  "a guard who counts": {
    shout: {
      ...{ who: "Guard", text: "Put it away", tone: "danger" },
      ...{ leftMs: 8000, ofMs: 10_000 },
    },
    words: /Put it away/,
  },
  evacuation: {
    shout: { who: "Station", text: "Leave the reactor hall", tone: "warning" },
    words: /Leave the reactor hall/,
  },
};
it("never hides a warning behind the ship window, nor its button", async () => {
  const reading = { id: "ship" } as never;
  for (const [w, h] of [
    [1280, 720],
    [1920, 1080],
    [1024, 576],
    [390, 844],
    [844, 390],
  ] as const) {
    const start = async () => {
      vi.stubGlobal("matchMedia", () => ({
        matches: Math.min(w, h) === 390,
        addEventListener() {},
      }));
      const g = play(w, h, "foot", {
        flightTelemetry: { id: "ship", read: () => reading },
      });
      if (Math.min(w, h) === 390) {
        await import("./phone");
        await vi.waitFor(() => expect(g.ui.phone).toBeTruthy());
        g.settle();
      }
      g.key("KeyY");
      return g;
    };
    /** Seen: written on the screen, and no window begins over it. */
    const check = (g: Game, name: string, warnings: typeof WARNINGS) => {
      const said = g.words(),
        panel = g.ui.panels.at(-1)!;
      for (const [id, { words, button }] of Object.entries(warnings)) {
        const at = said.filter(({ text }) => words.test(text));
        expect(at.length, `${id}, ${name} at ${w}x${h}`).toBeGreaterThan(0);
        for (const { x, y, text } of at) {
          expect(y > 0 && y < h && x >= 0 && x < w, text).toBe(true);
          const hidden =
            x > panel.x &&
            x < panel.x + panel.w &&
            y > panel.y &&
            y < panel.y + panel.h;
          expect(hidden, `${id} under the window at ${w}x${h}`).toBe(false);
        }
        if (!button) continue;
        const r = g.at(button[0])!;
        expect(r, `button of ${id} at ${w}x${h}`).toBeTruthy();
        expect(r.x + r.w <= w && r.y + r.h <= h).toBe(true);
        expect(overlaps(r, panel), `${id} at ${w}x${h}`).toBe(false);
      }
    };
    for (const [name, warning] of Object.entries(WARNINGS)) {
      const g = await start();
      g.set(warning);
      check(g, "alone", { [name]: warning });
      if (!warning.button) continue;
      g.press(warning.button[0], w < 1000 ? "touch" : "mouse");
      expect(warning.button[1](g), `${name} pressed at ${w}x${h}`).toBe(true);
    }
    // All at once.
    const { "a wound that is not deep": _, evacuation: __, ...all } = WARNINGS;
    const g = await start();
    for (const warning of Object.values(all)) g.set(warning);
    check(g, "together", all);
    // The window keeps its head, and with it the way out.
    expect(g.ui.panels.at(-1)!.h).toBeGreaterThan(150);
  }
});
