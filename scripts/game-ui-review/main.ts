/** The game interface drawn from fixtures over a still picture.
 *
 *   npx vite --config scripts/game-ui-review/vite.config.ts
 *   /index.html?state=helm&scale=1
 *
 * `window.review` drives the page through the real canvas listeners. */
import { createGameUI, type GameUIState } from "../../packages/canvas-ui/src";
import { CanvasUI } from "../../packages/canvas-ui/src/toolkit";
import { fixtureActions, states } from "./fixtures";
import type { StarLook } from "../../packages/canvas-ui/src/star-chart";
import { SOLAR_SYSTEM } from "../../packages/content/src/shared-system";
import { chartOfMany, chartOfToday } from "./stars";
import { createTalkReview } from "./talk";

const query = new URLSearchParams(location.search);
const canvas = document.querySelector("canvas")!;
// The game keeps its CanvasUI private. The first paint hands it over here, and
// a screen on a canvas of its own takes over when it opens.
let ui!: CanvasUI;
const seen = new WeakSet<CanvasUI>();
const paint = CanvasUI.prototype.paint;
CanvasUI.prototype.paint = function (this: CanvasUI) {
  if (!seen.has(this)) ui = this;
  seen.add(this);
  return paint.call(this);
};
const surface = () => document.querySelector("canvas:last-of-type")!;
let state: GameUIState = {
  ...states.foot,
  reducedMotion: query.has("still"),
  reducedFlash: query.has("still"),
};
const calls: [string, unknown][] = [];
const actions = fixtureActions(
  () => state,
  (patch) => apply(patch),
  (name, value) => calls.push([name, value]),
);
const talks = createTalkReview(() => ui?.invalidate());
let service: ReturnType<typeof talks.log | typeof talks.shop> | undefined;
const { readService, objectTip } = actions;
Object.assign(actions, talks.actions, {
  readService: () => service ?? readService?.(),
  // As in the game: a talk stands where the tooltip would.
  objectTip: () =>
    talks.actions.talk.read() || service ? undefined : objectTip?.(),
});
// No scene: the interface paints straight onto this canvas.
const game = createGameUI(canvas, undefined as never, state, actions);
const apply = (patch: Partial<GameUIState>) =>
  game.update((state = { ...state, ...patch }));
const settle = (ms = 90) => new Promise((done) => setTimeout(done, ms));
HTMLElement.prototype.setPointerCapture = () => {};
HTMLElement.prototype.releasePointerCapture = () => {};
const pointer = (type: string, x: number, y: number, touch = false) =>
  surface().dispatchEvent(
    new PointerEvent(type, {
      clientX: x,
      clientY: y,
      button: type === "pointermove" ? -1 : 0,
      pointerId: 1,
      pointerType: touch ? "touch" : "mouse",
      bubbles: true,
      cancelable: true,
    }),
  );
const find = (name: string) => {
  const hit = [...ui.hits]
    .reverse()
    .find((h) => h.id === name || h.label === name);
  if (!hit)
    throw new Error(
      `No control named ${name}: ${ui.hits.map((h) => h.id).join(" ")}`,
    );
  return hit;
};
const centre = (name: string) => {
  const { x, y, w, h } = find(name).rect;
  return [(x + w / 2) * ui.scale, (y + h / 2) * ui.scale] as const;
};
const review = {
  calls,
  /** The talks, quests and warnings of talk.ts. */
  talks,
  page(...of: Parameters<typeof talks.page>) {
    service = talks.page(...of);
    ui.invalidate();
  },
  quests(tab?: Parameters<typeof talks.log>[1]) {
    service = talks.log(() => (service = undefined), tab);
    ui.invalidate();
  },
  /** The chart with a lead: wide while little is known, smaller with more facts. */
  chart(stage: 1 | 2 | 3 = 2) {
    const [radiusM, x, y, note, ageS] = (
      {
        1: [4000, -3300, 3300, "2 facts · Certain", 9000],
        2: [2200, -4300, 2500, "3 facts · Certain", 1200],
        3: [1200, -4600, 1900, "4 facts · Certain", 0],
      } as const
    )[stage];
    apply({
      ...{ x: 700, y: -500 },
      objective: { x: 6400, y: -2100, lines: ["Hand over the parcel"] },
      tactical: {
        ...state.tactical!,
        waypoint: undefined,
        stations: [
          { id: "k", name: "Keystone", kind: "station", x: 0, y: 0 },
        ] as never,
        fields: [
          {
            ...{ id: "ice", name: "Near ice", at: [-4300, 1500] },
            loops: [
              [
                ...[...Array(24).keys()].map((i) => {
                  const a = (i / 24) * Math.PI * 2,
                    r = 2300 + 400 * Math.sin(a * 3);
                  return [
                    -4300 + Math.cos(a) * r,
                    1500 + Math.sin(a) * r * 0.7,
                  ] as [number, number];
                }),
              ],
            ],
          },
        ],
        leads: [
          { id: "ice", name: "Pirates in the ice", radiusM, x, y, note, ageS },
        ],
      },
    });
    game.showOnChart({ x: -2000, y: 1500, across: 13000 });
  },
  /** The chart of the star systems: today's two or 25 made-up ones. `scale`: metres for a pixel; left out,
   * all of them. */
  async stars(
    data: "today" | "many",
    /** none: the map as it was before (#3145). */
    starLook: StarLook | "none",
    { pick = "", goal = "", scale = 0, at = "" } = {},
  ) {
    const chart = data === "today" ? chartOfToday() : chartOfMany(),
      { x, y } = chart.systems.find(({ id }) => id === chart.here)!,
      known = (id: string) => (id === "other" ? chart.systems[1]!.id : id);
    localStorage.clear();
    apply({
      ...(data === "today" ? { x: 700, y: -500 } : { x: x - 4e6, y: y - 1e6 }),
      heading: 40,
      ...(data === "today" ? { shipName: "Teal" } : { shipName: "Test ship" }),
      objective: undefined,
      destinations:
        data === "today"
          ? SOLAR_SYSTEM.bodies.map((b) => ({ ...b }))
          : ([] as never),
      tactical: {
        ...state.tactical!,
        systemId: chart.here,
        waypoint: undefined,
        stations:
          data === "today"
            ? ([
                { id: "k", name: "Keystone", kind: "station", x: 0, y: 0 },
              ] as never)
            : [],
        ...(starLook === "none"
          ? {}
          : {
              stars: { ...chart, goal: goal ? known(goal) : undefined },
              starLook,
            }),
      },
    });
    if (scale) {
      const across = scale * Math.min(ui.width, ui.height) * 0.6;
      const place = at
        ? chart.systems.find(({ id }) => id === known(at))!
        : { x, y };
      game.showOnChart({ x: place.x, y: place.y, across });
      await settle(500);
    } else {
      game.showOnChart({ x, y, across: 1.5e9 });
      await settle(500);
      find("Show all").action();
      await settle(600);
    }
    if (pick) find("star-at-" + known(pick)).action();
    await settle(300);
  },
  /** The chart with many things near each other, seen from far or near. */
  crowd(across = 9000) {
    apply({
      ...{ x: 700, y: -500 },
      objective: { x: 1500, y: -900, lines: ["Hand over the parcel"] },
      tactical: {
        ...state.tactical!,
        waypoint: { x: -700, y: 1300 },
        stations: [
          { id: "k", name: "Keystone", kind: "station", x: 0, y: 0 },
          { id: "g", name: "Helios Gate", kind: "gate", x: 2600, y: 1500 },
          {
            id: "o",
            name: "Mining outpost",
            kind: "station",
            x: -1500,
            y: 700,
          },
        ],
        finds: [
          {
            ...{ id: "w", name: "Wake of a size L ship", note: "Just now" },
            ...{ heading: 1, x: 100, y: -1300 },
          },
        ],
        leads: [
          {
            ...{ id: "ice", name: "Pirates in the ice", radiusM: 1200 },
            ...{ x: -1200, y: -1500, note: "2 facts · Certain", ageS: 9000 },
          },
        ],
      },
    });
    game.showOnChart({ x: 300, y: 0, across });
  },
  /** A page of the kit in the place of a window, such as `shops/jobs`: on a phone it
   * has the phone's own parts, which the gallery itself never has. */
  async kit(path: string, title = "Review") {
    const { kitSections } = await import("../../packages/canvas-ui/src/kit"),
      [section, id] = path.split("/"),
      page = kitSections
        .find((s) => s.id === section)
        ?.pages.find((p) => p.id === id);
    if (!page) throw new Error("No page " + path);
    const { createWindowManager } =
      await import("../../packages/canvas-ui/src/window-manager");
    const draw = page.create(ui),
      manager = createWindowManager(ui),
      onClose = () => (service = undefined);
    service = {
      close: () => (onClose(), true),
      scroll: () => false,
      draw() {
        const w = Math.min(1000, ui.width - 16),
          rect = { x: (ui.width - w) / 2, y: 40, w, h: ui.height - 50 };
        if (!manager.isOpen("page")) manager.open("page", rect);
        manager.draw(
          [
            {
              ...{ id: "page", title, rect, minimizable: false, onClose },
              draw: ({ viewport, content }) =>
                draw({
                  ...{ area: { ...viewport, w: content.w }, viewport },
                  ...{ reducedMotion: true, time: 0 },
                }),
            },
          ],
          { touch: ui.width < 540 },
        );
      },
    };
    ui.invalidate();
    await settle(400);
  },
  shop(id: string) {
    service = talks.shop(id, () => (service = undefined));
    ui.invalidate();
  },
  settle,
  ready: () =>
    !!ui &&
    document.fonts.status === "loaded" &&
    // The layout of a phone comes a moment after the first paint.
    (!!ui.phone ||
      Math.min(innerWidth, innerHeight) >= 500 ||
      !matchMedia("(pointer: coarse)").matches),
  hits: () => ui.hits.map((h) => ({ id: h.id, ...h.rect, off: !!h.disabled })),
  /** Wait for a control, such as one of a service that loads on demand. */
  async until(name: string) {
    for (let i = 0; i < 200; i++) {
      if (ui.hits.some((h) => h.id === name || h.label === name)) return;
      await settle(50);
    }
    find(name);
  },
  /** Open a ship service and wait for its own window. */
  async service(id: string, wait?: string) {
    actions.openService!(id);
    apply({});
    for (let i = 0; i < 200 && !actions.readService!(); i++) await settle(50);
    if (wait) await review.until(wait);
    await settle(200);
  },
  /** The training station has a canvas and an interface of its own. */
  async training(patch: object = {}) {
    const [{ createTrainingHud }, fixture] = await Promise.all([
      import("../../packages/canvas-ui/src/training"),
      import("./readings"),
    ]);
    const own = document.createElement("canvas");
    own.style.cssText = "position:fixed;inset:0;width:100%;height:100%";
    document.body.append(own);
    let shown = fixture.trainingState(patch);
    createTrainingHud(
      own,
      () => shown,
      (name, value) => {
        calls.push([name, value]);
        if (name === "wear") shown = { ...shown, worn: value! };
        if (name === "gear") shown = { ...shown, selected: value! };
        ui.invalidate();
      },
      () => {},
      () =>
        ({
          getDiagnostics: (on: boolean) =>
            on ? fixture.renderReading() : undefined,
          frameCapture: fixture.readingActions.frameCapture,
        }) as never,
    );
    await settle(300);
  },
  async show(name: string) {
    if (!states[name]) throw new Error("No state " + name);
    // Keep the menu, focus and windows; change only what the server would send.
    const { reducedMotion, reducedFlash } = state;
    state = { ...states[name], reducedMotion, reducedFlash };
    game.update(state);
    await settle(120);
  },
  async patch(patch: Partial<GameUIState>) {
    apply(patch);
    await settle();
  },
  async hover(name: string) {
    pointer("pointermove", ...centre(name));
    await settle(700);
  },
  /** Press a point of the interface, such as a place on a slider. */
  async at(x: number, y: number) {
    pointer("pointermove", x * ui.scale, y * ui.scale);
    pointer("pointerdown", x * ui.scale, y * ui.scale);
    pointer("pointerup", x * ui.scale, y * ui.scale);
    await settle();
  },
  async press(name: string, touch = false) {
    const [x, y] = centre(name);
    if (!touch) pointer("pointermove", x, y);
    pointer("pointerdown", x, y, touch);
    // The kit takes an event made by a script for one of the controller.
    if (touch) ui.inputModality = "pointer";
    pointer("pointerup", x, y, touch);
    await settle();
  },
  /** Finish pressing with the pointer clear of the interface. */
  async away() {
    pointer("pointermove", innerWidth / 2, innerHeight / 2);
    await settle();
  },
  async wheel(delta: number, x = innerWidth / 2, y = innerHeight / 2) {
    surface().dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: delta,
        clientX: x,
        clientY: y,
        bubbles: true,
        cancelable: true,
      }),
    );
    await settle(200);
  },
  /** The bag beside a crate, as whoever opens one sees it. */
  async crate() {
    const pack = state.inventory!.containers[0]!;
    apply({
      inventory: {
        ...state.inventory!,
        containers: [
          ...state.inventory!.containers,
          {
            ...{ ...pack, id: "crate", parentItemId: undefined },
            ...{ name: "Large crate", width: 16, height: 12 },
            ...{ maxMassKg: 3600, carried: false },
          },
        ],
        items: [
          ...state.inventory!.items,
          ...state
            .inventory!.items.filter((i) => i.containerId === "pack")
            .slice(0, 4)
            .map((i) => ({ ...i, id: "crate-" + i.id, containerId: "crate" })),
        ],
      },
    });
    game.openContainer("crate");
    await settle(400);
  },
  async keys(...codes: string[]) {
    for (const code of codes) {
      (document.activeElement ?? window).dispatchEvent(
        new KeyboardEvent("keydown", {
          key: code.replace(/^(Key|Digit)/, ""),
          code,
          bubbles: true,
          cancelable: true,
        }),
      );
      await settle();
    }
  },
  /** Text or controls that leave the screen, and controls that overlap. */
  faults() {
    const out: string[] = [];
    // Scroll areas lie under their rows; resize edges lie along the frame.
    const hits = ui.hits.filter(
      (h) => !h.surface && !/-(scroll|size-[nesw]+)$/.test(h.id),
    );
    for (const { id, rect: r } of hits)
      if (
        r.x < -0.5 ||
        r.y < -0.5 ||
        r.x + r.w > ui.width + 0.5 ||
        r.y + r.h > ui.height + 0.5
      )
        out.push("off screen: " + id);
    hits.forEach((a, i) => {
      for (const b of hits.slice(i + 1)) {
        const w =
          Math.min(a.rect.x + a.rect.w, b.rect.x + b.rect.w) -
          Math.max(a.rect.x, b.rect.x);
        const h =
          Math.min(a.rect.y + a.rect.h, b.rect.y + b.rect.h) -
          Math.max(a.rect.y, b.rect.y);
        if (w > 1 && h > 1) out.push(`overlap: ${a.id} / ${b.id}`);
      }
    });
    return out;
  },
  /** Milliseconds per full repaint: median of `runs` batches. Reading one pixel
   * makes the browser finish the queued drawing inside the timed region. */
  bench(runs = 60, batch = 10) {
    const flush = () => ui.ctx.getImageData(0, 0, 1, 1);
    // The quickest runs are the ones that other work on the machine spared.
    const quick = (v: number[]) =>
      v.sort((a, b) => a - b)[Math.floor(v.length / 10)];
    const issue: number[] = [];
    const full: number[] = [];
    const one = () => {
      ui.ctx.clearRect(0, 0, ui.width, ui.height);
      ui.hits = [];
      ui.panels = [];
      ui.draw();
    };
    for (let i = 0; i < 20; i++) one();
    flush();
    for (let r = 0; r < runs; r++) {
      const t0 = performance.now();
      for (let i = 0; i < batch; i++) one();
      const t1 = performance.now();
      flush();
      const t2 = performance.now();
      issue.push((t1 - t0) / batch);
      full.push((t2 - t0) / batch);
    }
    ui.invalidate();
    return {
      issue: +quick(issue).toFixed(3),
      full: +quick(full).toFixed(3),
    };
  },
};
Object.assign(window, { review });
declare global {
  interface Window {
    review: typeof review;
  }
}
const back = query.get("back");
if (back)
  canvas.style.background = `#02040b url(${JSON.stringify(back)}) ${query.get("at") ?? "center"} / ${query.get("zoom") ?? "cover"} no-repeat`;
const scale = Number(query.get("scale"));
if (scale) {
  await settle();
  ui.scale = scale;
}
await document.fonts.ready;
await review.show(query.get("state") ?? "foot");
