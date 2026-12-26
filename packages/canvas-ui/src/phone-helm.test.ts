/** The whole flight screen on phones: nothing one can open there may lie on a thumb (#1754). */
import { afterEach, expect, it, vi } from "vitest";
import {
  fixtureActions,
  states,
} from "../../../scripts/game-ui-review/fixtures";
import { createGameUI, type GameUIActions } from "./index";
import { helmBarRect } from "./action-bar";
import { touchHudRects, touchRects } from "./input/touch-controls";
import { kitFixture } from "./kit/test-fixture";
import { overlaps, type Rect } from "./layout";
import type { QuestView } from "./talk/quest-log";
import { CanvasUI } from "./toolkit";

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
afterEach(() => {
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
    game = createGameUI(canvas, undefined as never, state, actions, []);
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
            ...{ pointerType: "touch", target: canvas },
            preventDefault() {},
            stopPropagation() {},
            stopImmediatePropagation: () => (stopped = true),
          });
    }
    settle();
  };
  settle();
  // The first touch brings up the thumbs.
  if (touch) tap(w / 2, h - 2);
  const hit = (id: string) => ui.hits.find((q) => q.id === id)?.rect,
    now = {
      ...{ situation: "helm" as const, aiming: false },
      hidden: new Set(["lock", "climb"] as const),
    },
    settings = { leftHanded: false, touchSize: 1 },
    top = ui.panels[0]!.y + ui.panels[0]!.h,
    bar = helmBarRect(w, h),
    { area } = touchHudRects(bar, top, w, now, settings),
    [stick, fire] = touchRects(area, now, settings) as [Rect, Rect];
  return {
    ...{ ui, hit, stick, fire },
    panelAt: ({ x, y }: Rect) => ui.panels.find((r) => r.x === x && r.y === y),
    press(id: string) {
      const { x, y, w, h } = hit(id)!;
      tap(x + w / 2, y + h / 2);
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

it.each([
  [390, 844],
  [320, 568],
  [844, 390],
  [667, 375],
  [568, 320],
  [932, 430],
  [1024, 768],
])("leaves the stick and the fire button free at %i x %i", (w, h) => {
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
  // Upright it is one line over the own ship, and a tap opens the list.
  const fold = damage.hit("ship-trouble-fold");
  expect(!!fold).toBe(w < h);
  if (fold) {
    expect(fold.h).toBe(48);
    damage.press("ship-trouble-fold");
    expect(damage.panelAt(fold)!.h).toBeGreaterThan(100);
    free("the list of the damage", damage);
    damage.press("ship-trouble-fold");
    expect(damage.panelAt(fold)!.h).toBe(48);
  }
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

it("keeps the damage beside an open window, in one line until it is pressed (#1792)", () => {
  const { objectDetails } = states.station!,
    game = helm(1280, 720, { ...states.trouble!, objectDetails }, {}, false),
    window = game.hit("object-details-surface")!,
    fold = game.hit("ship-trouble-fold")!;
  expect(fold.x).toBeGreaterThanOrEqual(window.x + window.w);
  expect(fold.h).toBe(48);
  game.press("ship-trouble-fold");
  const list = game.panelAt(fold)!;
  expect(list.h).toBeGreaterThan(100);
  expect(overlaps(list, window)).toBe(false);
  // Without a window it has its old place.
  const alone = helm(1280, 720, "trouble", {}, false);
  expect(alone.hit("ship-trouble-fold")).toBeUndefined();
  expect(alone.ui.panels.some((r) => r.x === 12 && r.h > 100)).toBe(true);
});
