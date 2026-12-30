/** The whole flight screen on phones: nothing one can open there may lie on a thumb (#1754). */
import { afterEach, expect, it, vi } from "vitest";
import {
  fixtureActions,
  states,
} from "../../../scripts/game-ui-review/fixtures";
import { createGameUI, type GameUIActions } from "./index";
import { shipActionRects } from "./ship-hud";
import { touchHudRects, touchRects } from "./input/touch-controls";
import { kitFixture } from "./kit/test-fixture";
import { textWidth } from "./kit/display/text";
import { overlaps, type Rect } from "./layout";
import type { QuestView } from "./talk/quest-log";
import { uiTheme } from "@sidereal/ui/theme";
import { healthColor } from "./eva-reserves";
import * as notice from "./notice";
import * as noticeMeter from "./notice-meter";
import type { NoticeMeterState } from "./notice-meter";
import { CanvasUI } from "./toolkit";
import * as you from "./you";

vi.mock("./scene-surface", () => ({ sceneSurface: () => undefined }));
/** Where the line of the job was painted last. */
const jobLine = vi.hoisted(() => ({ at: undefined as Rect | undefined }));
vi.mock("./talk/quest-tracker", async (original) => {
  const log = await original<typeof import("./talk/quest-tracker")>();
  const drawQuestTracker: typeof log.drawQuestTracker = (ui, r, ...rest) => {
    const h = log.drawQuestTracker(ui, r, ...rest);
    jobLine.at = { ...r, h };
    return h;
  };
  return { ...log, drawQuestTracker };
});
vi.mock("./talk/next-step", async (original) => {
  const step = await original<typeof import("./talk/next-step")>();
  const drawNextStep: typeof step.drawNextStep = (ui, r, ...rest) => {
    const h = step.drawNextStep(ui, r, ...rest);
    jobLine.at = { ...r, h };
    return h;
  };
  return { ...step, drawNextStep };
});
/** Where the missile alarm was painted. */
const alarms = vi.hoisted(() => [] as Rect[]);
vi.mock("./kit/display/hud", async (original) => {
  const hud = await original<typeof import("./kit/display/hud")>();
  const drawAlarm: typeof hud.drawAlarm = (...of) => {
    const r = hud.drawAlarm(...of);
    alarms.push(r);
    return r;
  };
  return { ...hud, drawAlarm };
});
/** The whole window of the target, or its card. */
let whole = true;
afterEach(() => {
  jobLine.at = undefined;
  whole = true;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const { invalidate } = CanvasUI.prototype;
type Listener = (e: object) => void;
/** The game at the helm on a touch screen of this size. */
function helm(
  w: number,
  h: number,
  name: string | (typeof states)[string],
  change: Partial<GameUIActions> = {},
  touch = true,
  scale = 1,
) {
  vi.stubGlobal("innerWidth", w);
  vi.stubGlobal("innerHeight", h);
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
  let state = typeof name === "string" ? states[name]! : name;
  const actions = {
      ...fixtureActions(
        () => state,
        (patch) => (state = { ...state, ...patch }),
        () => {},
      ),
      ...change,
    },
    { target } = actions;
  if (target)
    actions.target = {
      ...target,
      whole: { read: () => whole, save: (on) => (whole = on) },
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
  const tap = (x: number, y: number) => {
    for (const type of ["pointerdown", "pointerup"]) {
      let stopped = false;
      for (const run of on.get(type) ?? [])
        if (!stopped)
          run({
            ...{ clientX: x, clientY: y, button: 0, pointerId: 1 },
            ...{ pointerType: touch ? "touch" : "mouse", target: canvas },
            preventDefault() {},
            stopPropagation() {},
            stopImmediatePropagation: () => (stopped = true),
          });
    }
    settle();
  };
  settle();
  ui.scale = scale;
  if (scale !== 1) settle();
  // The first touch brings up the thumbs.
  if (touch) tap(w / 2, h - 2);
  const hit = (id: string) => ui.hits.find((q) => q.id === id)?.rect,
    now = {
      ...{ situation: "helm" as const, aiming: false },
      hidden: new Set(["lock", "climb"] as const),
    },
    settings = { leftHanded: false, touchSize: 1 },
    { navigation, weapons: bar } = shipActionRects(ui.width, ui.height, touch),
    top = navigation.y + navigation.h,
    { area } = touchHudRects(bar, top, ui.width, now, settings),
    rims = touchRects(area, now, settings),
    [stick, fire] = rims as [Rect, Rect];
  return {
    ...{ ui, hit, stick, fire, rims, settle, game },
    set: (patch: Partial<typeof state>) => (state = { ...state, ...patch }),
    panelAt: ({ x, y }: Rect) => ui.panels.find((r) => r.x === x && r.y === y),
    press(id: string) {
      const { x, y, w, h } = hit(id)!;
      tap((x + w / 2) * scale, (y + h / 2) * scale);
    },
    /** What lies on the stick or on the fire button. */
    onThumbs: () =>
      [...ui.panels, ...ui.hits.map((q) => q.rect)].filter(
        (r) =>
          // On the smallest phone across the bar itself reaches the fire button.
          r.y < bar.y && (overlaps(r, stick) || overlaps(r, fire)),
      ),
  };
}
const quest: QuestView = {
  ...{ id: "job", name: "Your first job", level: 1, giver: "", place: "" },
  ...{ parts: [], reward: { money: [], items: [] }, ready: false },
  steps: [{ text: "Request docking at Keystone", done: false }],
  ...{ tracked: true, way: false, lesson: true },
};
const gate = { ...states.helm, x: 0, y: 0 };
const berth = (which: "assigned" | "gate"): Partial<GameUIActions> => {
  const { docking } = fixtureActions(
      () => gate,
      () => {},
      () => {},
    ),
    base = {
      ...{ station: "Keystone", rangeM: 900, free: [], queue: 0 },
      ...{ pending: false, control: true },
    };
  return {
    docking: {
      ...docking!,
      read: () =>
        which === "assigned"
          ? {
              ...{ ...base, phase: "assigned", berthId: "P1" },
              approach: {
                ...{ text: "Slow down", distanceM: 230 },
                ...{ speedMs: 22, offsetM: 4 },
              },
            }
          : {
              ...{ ...base, phase: "", berthId: "" },
              gate: {
                ...{ title: "Ready", tone: "ready", text: "Charge it." },
                command: { id: "open", text: "Charge" },
              },
            },
    },
  };
};

const phones = [
  [390, 844],
  [320, 568],
  [844, 390],
  [667, 375],
  [568, 320],
  [932, 430],
  [1024, 768],
] as const;

it("gives every percentage a separate place below the course on the smallest phone", () => {
  const text = vi.spyOn(CanvasUI.prototype, "text");
  helm(320, 568, "gate", {}, true, 1.5);
  const at = (word: string) =>
    [...text.mock.calls].reverse().find(([label]) => label === word)!;
  const course = at("142.6 m/s  42°");
  const meters = ["84", "51", "100", "71"].map(at);
  for (const [, , y] of meters) expect(y).toBeGreaterThan(course[2]);
  for (let i = 1; i < meters.length; i++)
    expect(meters[i]![1] - meters[i - 1]![1]).toBeGreaterThan(30);
});

it.each(phones)(
  "keeps both gate actions clear of the thumbs at larger sizes on %i x %i",
  (w, h) => {
    for (const scale of [1.25, 1.5]) {
      const game = helm(w, h, "gate", {}, true, scale);
      const window = game.hit("object-details-surface")!;
      const weapons = game.ui.hits.filter((q) =>
        q.id.startsWith("fire-group-"),
      );
      for (const key of weapons)
        expect(
          game.rims.some((r) => overlaps(r, key.rect)),
          key.id,
        ).toBe(false);
      for (const thumb of game.rims)
        expect(
          overlaps(window, thumb),
          JSON.stringify({ scale, window, thumb }),
        ).toBe(false);
      if ((w === 844 && h === 390) || w === 320 || w === 568) {
        const exit = game.hit("object-tip-use")!;
        expect(
          [window, ...game.rims].some((r) => overlaps(r, exit)),
          `Exit at ${scale}×`,
        ).toBe(false);
      }
      for (const id of ["object-action-gate-open", "object-action-fly"]) {
        const action = game.hit(id)!;
        expect(action.h * scale, id).toBeGreaterThanOrEqual(40);
        expect(action.w, id).toBeGreaterThanOrEqual(115);
      }
    }
  },
);

it.each(phones)("keeps the thumbs clear at %i x %i", (w, h) => {
  const free = (what: string, game: ReturnType<typeof helm>) =>
    expect(game.onThumbs(), what).toEqual([]);

  const target = helm(w, h, "gate");
  free("a gate", target);
  // Both buttons of the gate are there to press, whole.
  for (const id of ["object-action-gate-open", "object-action-fly"])
    expect(target.hit(id)!.h, id).toBeGreaterThanOrEqual(40);
  free("a station", helm(w, h, "station"));

  const comms = helm(w, h, "helm");
  comms.press("ship-comms");
  expect(comms.hit("comms-surface")).toBeDefined();
  free("comms", comms);

  const places = helm(w, h, "missiles");
  places.press("ship-navigation");
  // The smallest phone has no room for it.
  if (h > 320) expect(places.hit("look-destination")).toBeDefined();
  free("destinations", places);

  const damage = helm(w, h, "trouble");
  free("damage", damage);
  // It is the line under the name, and a tap opens the list.
  const fold = damage.hit("ship-trouble-fold")!;
  expect(fold.h).toBeGreaterThanOrEqual(40);
  const list = () => !!damage.hit("ship-trouble-close");
  expect(list()).toBe(false);
  damage.press("ship-trouble-fold");
  expect(list()).toBe(true);
  free("the list of the damage", damage);
  damage.press("ship-trouble-close");
  expect(list()).toBe(false);
  const job = helm(w, h, "helm", { quests: () => [quest] }),
    exit = job.hit("object-tip-use")!;
  free("a job", job);
  // Its line can be read, and does not lie on the drive.
  const drive = helm(w, h, "helm", {
      ...berth("gate"),
      quests: () => [quest],
    }),
    charge = drive.hit("gate-open")!,
    panel = drive.ui.panels.find((r) => overlaps(r, charge))!,
    line = jobLine.at!;
  expect(line.w).toBeGreaterThanOrEqual(140);
  // On the smallest phone the way out has no corner and lies between them.
  if (h > 320) expect(overlaps(line, panel)).toBe(false);
  // The way out is whole, and lies on nothing else.
  expect(
    job.ui.hits.filter(
      (q) =>
        q.id !== "object-tip-use" && q.rect.h > 0 && overlaps(q.rect, exit),
    ),
  ).toEqual([]);
  const offer = helm(w, h, "offer-helm");
  offer.press("ship-navigation");
  if (h > 320) expect(offer.hit("shared-world-join")).toBeDefined();
  free("a shared system", offer);
  for (const [which, id] of [
    ["assigned", "dock-self"],
    ["gate", "gate-open"],
  ] as const) {
    const panel = helm(w, h, "helm", berth(which));
    expect(panel.hit(id), which).toBeDefined();
    free(which, panel);
  }
});

it.each(phones)(
  "keeps the card of the target clear of the thumbs, with its first order and the way to all others, at %i x %i",
  (w, h) => {
    whole = false;
    for (const scale of [1, 1.25, 1.5]) {
      const game = helm(w, h, "gate", {}, true, scale),
        more = game.hit("target-more");
      expect(game.onThumbs(), `${scale}×`).toEqual([]);
      // Held across or with large letters there is no room for a card: the window has both orders.
      if (!more) {
        expect(game.hit("object-action-fly"), `${scale}×`).toBeDefined();
        continue;
      }
      for (const id of [
        "object-action-gate-open",
        "target-more",
        "object-details-close",
      ]) {
        const { w, h } = game.hit(id)!;
        expect(Math.min(w, h), id).toBeGreaterThanOrEqual(40);
      }
      game.press("target-more");
      expect(game.hit("object-action-fly"), `${scale}×`).toBeDefined();
      expect(game.hit("target-more")).toBeUndefined();
      game.press("target-less");
      expect(game.hit("target-more")).toBeDefined();
    }
  },
);

it.each([
  [1280, 720],
  [1920, 1080],
] as const)(
  "keeps the flight picture free at %i x %i: a card under the ship, and the list of the damage under the card",
  (w, h) => {
    whole = false;
    const { objectDetails } = states.station!,
      game = helm(w, h, { ...states.trouble!, objectDetails }, {}, false),
      top = game.hit("object-details-close")!.y,
      more = game.hit("target-more")!,
      end = more.y + more.h;
    expect(end - top).toBeLessThanOrEqual(150);
    game.press("ship-trouble-fold");
    const list = game.hit("ship-trouble-close")!;
    expect(list.y).toBeGreaterThan(end);
    expect(list.x).toBeLessThan(360);
    // Letting go of it closes it, and brings no window in its place.
    game.press("object-details-close");
    expect(game.hit("target-more")).toBeUndefined();
    expect(game.hit("object-details-surface")).toBeUndefined();
  },
);

it("keeps the damage beside an open window, in one line until it is pressed (#1792)", () => {
  const { objectDetails } = states.station!,
    game = helm(1280, 720, { ...states.trouble!, objectDetails }, {}, false),
    window = game.hit("object-details-surface")!,
    fold = game.hit("ship-trouble-fold")!;
  // Its line stands under the name of the ship, and the list beside the window.
  expect(overlaps(fold, window)).toBe(false);
  const before = game.ui.panels.length;
  game.press("ship-trouble-fold");
  const list = game.ui.panels.find(
    (r) => r.h > 100 && r.x >= window.x + window.w && r.w < 340,
  )!;
  expect(overlaps(list, window)).toBe(false);
  game.press("ship-trouble-fold");
  expect(game.ui.panels).toHaveLength(before);
});

it.each([
  [1280, 720],
  [1440, 900],
  [1920, 1080],
  [2744, 986],
] as const)(
  "tells of a field at the bottom right, clear of the job and the picture, at %i x %i",
  (w, h) => {
    const text = vi.spyOn(CanvasUI.prototype, "text"),
      field = {
        ...({ kind: "hazard", stage: "calm" } as const),
        ...{ title: "Dark field", lightning: true, startsAtMs: 0 },
      },
      game = helm(
        w,
        h,
        { ...states.helm!, stationNotice: field },
        { quests: () => [quest] },
        false,
      ),
      words = "Lightning strikes here. Slow, lamps off",
      of = (label: string) => text.mock.calls.find(([word]) => word === label);
    expect(of("DARK FIELD")).toBeDefined();
    expect(of(words)).toBeDefined();
    const line = game.hit("way-line")!;
    expect(line.y).toBeGreaterThan(h * 0.6);
    expect(line.x).toBeGreaterThan(w * 0.6);
    expect(line.x + line.w).toBeLessThanOrEqual(w);
    expect(overlaps(line, jobLine.at!)).toBe(false);
    expect(
      game.ui.hits.filter((q) => overlaps(q.rect, line)).map((q) => q.id),
    ).toEqual(["way-line"]);
    // Then it is a chip, and says no more.
    for (let i = 0; i < 30; i++) game.settle();
    text.mockClear();
    game.settle();
    expect(of(words)).toBeUndefined();
    const chip = game.hit("way-notice")!;
    expect(chip.h).toBeGreaterThanOrEqual(30);
    expect(
      game.ui.hits.filter(
        (q) => q.id !== "way-notice" && overlaps(q.rect, chip),
      ),
    ).toEqual([]);
  },
);

it.each([
  [1280, 720, "station", "way-line"],
  [1024, 700, "station", "way-line"],
  [900, 700, "station", "way-line"],
  [760, 700, "helm", "way-line"],
] as const)(
  "says a danger at the bottom right, clear of docks and jobs at %i x %i (%s)",
  (w, h, name, id) => {
    const storm = {
        ...({ kind: "hazard", stage: "parts" } as const),
        ...{ title: "Plasma storm", startsAtMs: 0 },
      },
      game = helm(
        w,
        h,
        { ...states[name]!, stationNotice: storm },
        { quests: () => [quest] },
        false,
      ),
      at = game.hit(id)!;
    expect(at.y).toBeGreaterThan(h * 0.55);
    expect(at.x).toBeGreaterThan(w * 0.5);
    expect(
      game.ui.hits.filter((q) => q.id !== id && overlaps(q.rect, at)),
    ).toEqual([]);
    game.press(id);
    if (id === "way-line") {
      // Folded, and a second press sends it away.
      expect(game.hit("way-line")).toBeUndefined();
      expect(game.hit("way-notice")!.y).toBeGreaterThan(h * 0.55);
      game.press("way-notice");
    }
    expect(game.hit("way-notice")).toBeUndefined();
    expect(game.hit("way-line")).toBeUndefined();
  },
);

it("keeps the suit warning readable above a tracked quest on a portrait phone", () => {
  const game = helm(
    390,
    844,
    {
      ...states.foot!,
      suitWarning: { reason: "Visor open", danger: false, due: 0n, note: true },
    },
    { quests: () => [quest] },
  );
  const warning = game.hit("suit-warning")!;
  expect(jobLine.at).toBeDefined();
  expect(jobLine.at!.y).toBeGreaterThanOrEqual(warning.y + warning.h);
});

const SAID: Partial<(typeof states)[string]> = {
  suitWarning: { reason: "Visor open", danger: true, due: 0n },
  rescue: { suit: true, tow: "offer" },
  error: "The berth is taken. Ask for another one or wait until it is free.",
  contextNotice: {
    ...{ title: "Pirate ship attacks", lines: ["It shoots at your guns."] },
    ...{ tone: "danger", folds: true },
  },
  stationAttackReport: { id: "a", name: "Keystone", startedMs: 0 },
};
it.each([
  [1280, 720, "helm"],
  [1280, 720, "target-station"],
  [1920, 1080, "helm"],
  [760, 700, "helm"],
  [1280, 720, "foot"],
  [900, 600, "foot"],
] as const)(
  "says everything in one column at the bottom right, three at most, and a press ends each at %i x %i (%s)",
  (w, h, name) => {
    whole = false;
    const game = helm(
        w,
        h,
        { ...states[name]!, ...SAID },
        {
          callTow() {},
          quests: () => [quest],
          questNotice: () => ({ title: "Step done", detail: "Go", until: 1 }),
          dismiss: () => game.set({ error: "" }),
          readStationAttack: () => game.set({ stationAttackReport: undefined }),
        },
        false,
      ),
      seen: string[] = [];
    for (;;) {
      const rows = game.ui.hits.filter((q) => q.id.startsWith("message:"));
      expect(rows.length).toBeLessThanOrEqual(h < 620 ? 2 : 3);
      if (!rows.length) break;
      for (const { id: own, rect } of rows) {
        // Clear of the ship or the person, and of all that is in use.
        expect(rect.x).toBeGreaterThan(w / 2);
        expect(rect.y).toBeGreaterThan(h * 0.38);
        expect(
          game.ui.hits.filter(
            (q) =>
              q.id !== own &&
              overlaps(q.rect, rect) &&
              q.rect.w * q.rect.h < (w * h) / 3,
          ),
        ).toEqual([]);
      }
      seen.push(...rows.map((q) => q.label.split(/[.,]/)[0]!));
      for (const { id } of rows) if (game.hit(id)) game.press(id);
    }
    // The answer to a press comes first, then what presses. What is still true stays as a sign.
    expect(seen.slice(0, h < 620 ? 2 : 3)).toEqual(
      expect.arrayContaining(["The berth is taken", "Visor open"]),
    );
    expect([...new Set(seen)].sort()).toEqual([
      ...["No air aboard", "Pirate ship attacks", "Station attacked"],
      ...["Step done", "The berth is taken", "Visor open"],
    ]);
    expect(
      game.ui.hits.filter((q) => q.id.startsWith("message-sign-")),
    ).toHaveLength(3);
    game.press("message-sign-rescue");
    expect(game.hit("rescue-tow")).toBeDefined();
  },
);

it("keeps the health, the job and what went wrong in sight beside every window", () => {
  let service: ReturnType<NonNullable<GameUIActions["readService"]>>;
  const pack = states.foot!.inventory!.containers[0]!,
    crate = { ...pack, id: "crate", parentItemId: "", carried: false },
    { game, ui, hit, settle, set, press } = helm(
      1280,
      720,
      {
        ...states.error!,
        inventory: {
          ...states.foot!.inventory!,
          containers: [pack, crate],
        },
      },
      { quests: () => [quest], readService: () => service },
      false,
    ),
    rings = vi.spyOn(you, "drawYou"),
    seen = () => {
      rings.mockClear();
      jobLine.at = undefined;
      settle();
      expect(rings).toHaveBeenCalled();
      expect(jobLine.at).toBeDefined();
      const said = ui.hits.filter((q) => q.id.startsWith("message:error"));
      expect(said).toHaveLength(1);
      return said[0]!.rect;
    };
  // A crate brings the bag, and takes it away again.
  game.openContainer("crate");
  const news = seen();
  expect(hit("inventory-close")!.x).toBeLessThan(640);
  expect(hit("crate-close")!.x).toBeGreaterThan(640);
  expect(news.y).toBeGreaterThan(hit("crate-close")!.y + 300);
  press("crate-close");
  expect(hit("inventory-close")).toBeUndefined();

  service = { close: () => true, scroll: () => false, draw() {} };
  seen();
  service = undefined;
  // At the helm as well.
  set({ ...states.helm!, error: states.error!.error });
  seen();

  // The page has a word of its own: it stands with the others, once.
  const reload = vi.fn(),
    held = vi.spyOn(notice, "holdPageNotice"),
    page = vi.spyOn(notice, "pageNotice").mockReturnValue({
      ...{ title: "New version ready", text: "Reload to play it." },
      actions: [{ id: "reload", label: "Reload", action: reload }],
    });
  settle();
  expect(held).toHaveBeenLastCalledWith(true);
  press("reload");
  expect(reload).toHaveBeenCalledOnce();
  page.mockRestore();
  settle();
  expect(held).toHaveBeenLastCalledWith(false);
});

it("says who watches as the lowest line of the messages, beside a window as well", () => {
  let watched = {
    ...{ level: 0.4, stage: "suspicious", seen: true, by: "camera" },
  } as NoticeMeterState;
  const { ui, settle } = helm(
      1280,
      720,
      states.error!,
      { noticed: () => watched },
      false,
    ),
    rows = vi.spyOn(noticeMeter, "drawWatched"),
    plate = vi.spyOn(noticeMeter, "drawNoticeMeter"),
    lowest = () => {
      rows.mockClear();
      ui.invalidate();
      settle();
      const row = rows.mock.results.at(-1)!.value as Rect,
        news = ui.hits.find((q) => q.id.startsWith("message:error"))!.rect;
      expect(row.x).toBeGreaterThan(800);
      expect(row.y).toBeGreaterThanOrEqual(news.y + news.h);
      expect(plate).not.toHaveBeenCalled();
    };
  lowest();
  // Its time alone paints nothing else.
  const { noticeMeterWords: words, noticeMeterLevel: time } = noticeMeter,
    later = { ...watched, level: 0.6 };
  expect(words(later)).toBe(words(watched));
  expect(time(later)).not.toBe(time(watched));

  expect(ui.shortcut("KeyI")).toBe(true);
  lowest();
  watched = { ...watched, level: 0, stage: "unaware", seen: false };
  rows.mockClear();
  settle();
  expect(rows).not.toHaveBeenCalled();
});

it.each([
  [1, "signalGreen"],
  [0.51, "signalGreen"],
  [0.5, "warning"],
  [0.25, "signalRed"],
] as const)("shows health of %d in %s", (part, color) =>
  expect(healthColor(part)).toBe(uiTheme.colors[color]),
);

it("opens chat beside the backpack without taking Enter from a focused field", () => {
  const release = vi.fn();
  const { ui, hit, settle } = helm(
    1120,
    700,
    "foot",
    {
      chat: {
        actor: () => "one",
        read: () => [],
        head: () => undefined,
        release,
        send: vi.fn(),
      },
    },
    false,
  );
  expect(ui.shortcut("KeyI")).toBe(true);
  settle();
  const search = ui.hits.find((q) => q.edit)!;
  expect(search).toBeDefined();
  ui.focus = search.id;
  expect(ui.shortcut("Enter")).toBe(false);
  ui.focus = "";
  expect(ui.shortcut("Enter")).toBe(true);
  settle();
  expect(release).toHaveBeenCalledOnce();
  expect(hit("chat-message")!.x).toBeGreaterThan(search.rect.x + search.rect.w);
  expect(ui.shortcut("KeyM")).toBe(false);
  ui.escape();
  settle();
  expect(hit("chat-message")).toBeUndefined();
  expect(hit(search.id)).toBeDefined();
});

it("leaves the warheads of a tablet free of the way out of the seat", () => {
  const game = helm(1024, 768, "missiles"),
    exit = game.ui.hits.find((q) => q.id.startsWith("object-tip"))!.rect;
  for (const id of ["he", "emp", "cluster"])
    expect(overlaps(game.hit("warhead-" + id)!, exit)).toBe(false);
});

it.each([
  [1280, 720],
  [1920, 1080],
  [1024, 768],
  [900, 540],
])("a missile alarm stays off the middle of a window of %i x %i", (w, h) => {
  alarms.length = 0;
  const game = helm(
    w,
    h,
    {
      ...states.missiles!,
      shipHud: { ...states.missiles!.shipHud!, incomingMissiles: 2 },
    },
    {},
    false,
  );
  const at = alarms.at(-1)!;
  // The own ship can fill the middle from the top row down to the bar.
  const ship = { x: w * 0.42, y: 70, w: w * 0.16, h: h - 70 };
  expect(overlaps(at, ship)).toBe(false);
  expect(at.x + at.w).toBeLessThanOrEqual(w);
  for (const { id, rect } of game.ui.hits)
    expect(overlaps(rect, at), id).toBe(false);
});

it("keeps the landing message when the pilot closes the card and avoids a second Dock for me while it is visible", () => {
  whole = false;
  const station = states["target-station"]!;
  const docking = berth("assigned").docking!;
  const base = fixtureActions(
    () => station,
    () => {},
    () => {},
  ).target!;
  let selected = true;
  const notice = {
    title: "Pad P1",
    short: "Slow down",
    lines: ["Slow down"],
    action: { id: "land:P1", label: "Dock for me", run: vi.fn() },
  };
  const game = helm(
    1280,
    720,
    { ...station, contextNotice: notice },
    {
      target: {
        ...base,
        hint: () =>
          selected
            ? undefined
            : {
                id: "space:station:tumbe",
                name: notice.title,
                text: notice.short,
                lasting: true,
              },
        read: () => ({ ...base.read()!, docking: docking.read() }),
      },
    },
    false,
  );
  expect(game.hit("dock-self")).toBeDefined();
  expect(game.hit("land:P1")).toBeUndefined();
  game.set({ contextNotice: { ...notice, short: "Another message" } });
  game.settle();
  expect(game.hit("land:P1")).toBeDefined();
  selected = false;
  game.set({ objectDetails: undefined, contextNotice: notice });
  game.settle();
  expect(game.hit("land:P1")).toBeDefined();
  expect(game.hit("target-hint")).toBeUndefined();
  game.set({ contextNotice: { ...notice, action: undefined } });
  game.settle();
  expect(game.hit("target-hint")).toBeDefined();
});

it.each([[960, 540] as const, [1280, 720] as const])(
  "the tip of a rock over the ship's readings leaves Chat its place at %i x %i (#2838)",
  (w, h) => {
    const calm = helm(w, h, "helm", {}, false).hit("open-chat")!,
      rock = {
        ...{ name: "Water ice", note: "(70 kg)", brief: false },
        rows: [{ id: "mine", label: "Mine Water ice", allowed: true }],
        anchor: { x: calm.x + 150, y: calm.y + 60, w: 20, h: 20 },
      },
      game = helm(w, h, "helm", { objectTip: () => rock }, false);
    expect(game.hit("open-chat")).toEqual(calm);
    expect(overlaps(game.hit("object-tip-mine")!, calm)).toBe(false);
  },
);

it("counts a key that the interface answers itself among those the player knows", () => {
  const setItem = vi.fn();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem });
  const { ui } = helm(1280, 720, states.helm!, {}, false);
  expect(ui.shortcut("KeyN")).toBe(true);
  // From a button it is no key.
  expect(ui.shortcut("@navigation")).toBe(true);
  expect(setItem).not.toHaveBeenCalled();
  ui.shortcut("KeyN");
  expect(setItem.mock.lastCall![1]).toBe("navigation");
  vi.unstubAllGlobals();
});

it.each([[960, 540] as const, [1280, 720] as const])(
  "keeps the whole loose ore and mining cards above the helm actions at %i x %i (#2838)",
  (w, h) => {
    const bar = shipActionRects(w, h, false, true).weapons;
    for (const [ore, x, y] of [
      [true, w / 2, h - 10],
      [false, w / 2, h - 10],
      [false, 197, 434],
      [true, 771, 532],
    ] as const) {
      const rows = ore
        ? [
            {
              id: "collect",
              key: "E",
              label: "Bring loose ore aboard",
              allowed: true,
            },
            {
              id: "drone-collect",
              label: "Send salvage drone",
              allowed: false,
              why: "Too far away",
            },
          ]
        : [
            {
              id: "mine-start",
              label: "Mine Water ice",
              allowed: false,
              why: "Too far away",
            },
          ];
      const tip = {
        brief: false,
        name: ore ? "Water ice" : "Asteroid",
        note: ore ? "110 kg loose, 70 kg in the rock" : "Water ice (70 kg)",
        rows,
        anchor: { x: x - 10, y: y - 10, w: 20, h: 20 },
      };
      const game = helm(w, h, "helm", { objectTip: () => tip }, false);
      const hit = game.hit("object-tip-" + rows[0]!.id)!;
      const card = game.ui.panels.find(
        (r) => r.x === hit.x - 4 && r.w === hit.w + 8,
      );
      expect(card).toBeDefined();
      expect(overlaps(card!, bar)).toBe(false);
      expect(overlaps(card!, you.youRect(h))).toBe(false);
      expect(overlaps(card!, game.hit("open-chat")!)).toBe(false);
    }
  },
);

it("lets the kit handle focus keys on the open map and keeps the map shortcut available", () => {
  const { ui, settle, hit } = helm(
    1280,
    720,
    "helm",
    { chartHull: undefined },
    false,
  );
  expect(ui.shortcut("KeyM")).toBe(true);
  settle();
  expect(hit("chart-plot")).toBeDefined();
  expect(ui.shortcut("F6")).toBe(false);
  expect(ui.shortcut("Tab")).toBe(false);
  ui.keyboard = true;
  expect(ui.closesWindow("KeyM")).toBe(true);
  expect(ui.shortcut("KeyM")).toBe(true);
  settle();
  expect(hit("chart-plot")).toBeUndefined();
});
