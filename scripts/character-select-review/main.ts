/** The real entry screen and 3D stage on invented data: no sign-in, server or world.
 *
 * ?state=select|sign-in|waiting|loading|reconnecting|failed  ?count=0..4  ?mode=create|customize
 * ?crew=mixed|sets  ?clock steps time by hand, for videos.  ?tab=body|face|hair|outfit|colors  ?fail=stage|character|reject  ?grid  ?live
 */
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { EngineStore } from "@babylonjs/core/Engines/engineStore";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import {
  createCanvasEntryUI,
  type EntryState,
} from "@sidereal/canvas-ui/entry";
import { createCharacterStage } from "@sidereal/render/character-stage";
import { HANGAR_PLATE } from "@sidereal/render/character-stage-layout";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import { openEntrySettings } from "../../apps/client/src/entry-settings";
import { stageCharacters } from "../../apps/client/src/character-roster";
import { fixtureEntry, ROSTERS, type FixtureCharacter } from "./fixtures";

const query = new URLSearchParams(location.search);
/** A clock the recorder moves, so slow software rendering still gives a smooth video. */
let clock = 1000;
if (query.has("clock")) performance.now = () => clock;
const kind = query.get("state") ?? "select";
const fail = query.get("fail");
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
let people: FixtureCharacter[] = ROSTERS[query.get("crew") ?? "mixed"].slice(
  0,
  Number(query.get("count") ?? 3),
);
let activeId: string | undefined = query.has("inactive")
  ? undefined
  : (query.get("active") ?? people[0]?.id);
let busy: "select" | "create" | "save" | undefined;
let error = query.get("error") ?? "";
let override: EntryState | undefined;
const log: string[] = [];

const base = (stage: string): EntryState & { kind: "loading" } => ({
  kind: "loading",
  stage,
  shipName: "",
  error: "",
  awaitingShip: false,
});
const read = (): EntryState => {
  if (override) return override;
  if (kind === "waiting")
    return {
      kind,
      place: 3,
      total: 7,
      paused: query.has("paused"),
      cancel: () => log.push("cancel-line"),
    };
  if (kind === "sign-in")
    return {
      kind,
      ready: !query.has("preparing"),
      pending: query.has("pending"),
      error,
      development: query.has("development"),
    };
  if (kind === "loading") return base(query.get("stage") ?? "connecting");
  if (kind === "reconnecting")
    return { ...base("connecting"), reconnecting: true };
  if (kind === "failed")
    return {
      ...base("ship"),
      shipName: "Orion Crest",
      cancellable: true,
      error: "The ship model could not load. Check your connection and retry.",
    };
  return {
    kind: "character",
    starter: {
      starterShip: "Teal",
      place: "keystone",
      offer: "fixture",
      credits: 500,
      standing: 10,
      prices: [260, 170, 1220, 48, 128, 75],
    },
    characters: people.map((c) => fixtureEntry(c, c.id === activeId)),
    activeId,
    limit: 4,
    busy,
    error,
    accountName: "review-fixture",
  };
};
const wait = Number(query.get("wait") ?? 350);
const act = async (name: typeof busy, commit: () => void) => {
  error = "";
  busy = name;
  ui.invalidate();
  await delay(wait);
  busy = undefined;
  if (fail === "reject") error = "Leave seat before switching characters.";
  else commit();
  changed();
  return !error;
};

let stage: ReturnType<typeof createCharacterStage> | undefined;
let settings: ReturnType<typeof openEntrySettings> | undefined;
const changed = () => {
  stage?.setCharacters(stageCharacters(ui.cast()));
  ui.invalidate();
};
const canvas = document.createElement("canvas");
canvas.tabIndex = 0;
canvas.style.cssText =
  "position:fixed;inset:0;width:100%;height:100%;z-index:2;touch-action:none;outline:none";
document.body.append(canvas);
const ui = createCanvasEntryUI(
  canvas,
  read,
  {
    signIn: () => log.push("sign-in"),
    signOut: () => log.push("sign-out"),
    readService: () => settings,
    settings: () => {
      settings = openEntrySettings({
        close() {
          settings = undefined;
          ui.invalidate();
        },
        invalidate: () => ui.invalidate(),
        account:
          kind === "select"
            ? { name: "review-fixture", signOut: () => log.push("sign-out") }
            : {},
      });
      ui.invalidate();
    },
    development: () => log.push("development"),
    account: () => log.push("account"),
    enter: () => {
      log.push("enter");
      override = {
        ...base("environment"),
        shipName: people.find((c) => c.id === activeId)?.ship ?? "",
        cancellable: true,
      };
      ui.invalidate();
    },
    cancel: () => {
      override = undefined;
      ui.invalidate();
    },
    select: (id) => {
      log.push("select:" + id);
      return act("select", () => (activeId = id));
    },
    create: (name, look: CrewAppearance) => {
      log.push("create:" + name);
      return act("create", () => {
        const id = "fixture-" + (people.length + 1);
        people = [
          ...people,
          {
            id,
            name,
            ship: "Wren",
            look,
            items: [
              {
                id: id + "-pack",
                definitionId: "field-pack",
                equipmentSlot: "back",
              },
            ],
          },
        ];
        activeId = id;
      });
    },
    customize: (look) => {
      log.push("customize");
      return act("save", () => {
        people = people.map((c) => (c.id === activeId ? { ...c, look } : c));
      });
    },
    retry: () => log.push("retry"),
    retryPreview: () => log.push("retry-preview"),
    stageChanged: () => queueMicrotask(changed),
  },
  () =>
    fail === "stage"
      ? {
          status: "error",
          characterStatus: () => "error",
          portrait: () => undefined,
        }
      : stage &&
        (fail === "character"
          ? {
              status: stage.status,
              portrait: stage.portrait,
              characterStatus: (id) =>
                id === activeId ? "error" : stage!.characterStatus(id),
            }
          : stage),
);
const live = query.has("live");
const wanted = kind !== "waiting" && kind !== "sign-in" && fail !== "stage";
function mountStage() {
  stage = createCharacterStage({
    layout: ui.layout,
    adaptive: false,
    onInvalidate: () => ui.invalidate(),
    reducedMotion: () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  });
  stage.canvas.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;z-index:1";
  document.body.prepend(stage.canvas);
  changed();
  if (live) stage.start();
}
if (wanted) mountStage();

/** Click a control by its ID through the canvas's own pointer handling. */
function pointer(type: string, x: number, y: number) {
  canvas.dispatchEvent(
    new PointerEvent(type, {
      clientX: x,
      clientY: y,
      pointerId: 1,
      button: 0,
      bubbles: true,
      pointerType: "mouse",
    }),
  );
}
canvas.setPointerCapture = () => {};
canvas.hasPointerCapture = () => false;
const scale = () => canvas.clientWidth / ui.layout.viewport.w;
const find = (id: string) => {
  const hit = ui.snapshot().controls.find((c) => c.id === id);
  if (!hit) throw Error("No control " + id);
  const k = scale();
  return {
    x: (hit.rect.x + hit.rect.w / 2) * k,
    y: (hit.rect.y + hit.rect.h / 2) * k,
  };
};
if (query.has("grid") && stage) {
  const { tile, eyeHeight } = HANGAR_PLATE;
  // Phase of the painted seams, measured in the image. `grid=clean` hides the interface.
  if (query.get("grid") === "clean") canvas.style.opacity = "0";
  const phase = -0.038 * eyeHeight;
  const lines: Vector3[][] = [];
  for (let i = -30; i <= 30; i++)
    lines.push([
      new Vector3(i * tile + phase, 0.003, -1.2),
      new Vector3(i * tile + phase, 0.003, -8.2),
    ]);
  for (let i = 3; i <= 20; i++)
    lines.push([
      new Vector3(-12, 0.003, -i * tile + 0.15),
      new Vector3(12, 0.003, -i * tile + 0.15),
    ]);
  const grid = CreateLineSystem("review-grid", { lines }, stage.scene);
  grid.color = new Color3(0.2, 1, 0.55);
}
const resources = () => ({
  engines: EngineStore.Instances.length,
  canvases: document.querySelectorAll("canvas").length,
  heapMB: Math.round(
    ((performance as { memory?: { usedJSHeapSize: number } }).memory
      ?.usedJSHeapSize ?? 0) / 1e6,
  ),
});
const review = {
  ui,
  log,
  get stage() {
    return stage;
  },
  get people() {
    return people;
  },
  ready: () =>
    (!stage ||
      (stage.status !== "loading" &&
        stage.scene.isReady() &&
        ui
          .cast()
          .every(
            ({ id }) =>
              stage!.characterStatus(id) !== "loading" &&
              (id === "new-character" ||
                ui.snapshot().mode !== "select" ||
                !!stage!.portrait(id)),
          ))) &&
    document.fonts.status === "loaded",
  /** One frame of the hand-moved clock. */
  async step(ms: number) {
    clock += ms;
    stage?.frame(clock);
    ui.invalidate();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  },
  /** Give the first person another look, for example one hair style after the other. */
  async wear(look: Partial<FixtureCharacter["look"]>) {
    people = [
      { ...people[0], look: { ...people[0].look, ...look } },
      ...people.slice(1),
    ];
    changed();
    await this.run(0, 2);
    await this.settled();
    await this.run(0, 3);
  },
  /** Leave for the world and come back, `times` over. */
  async reenter(times: number) {
    const rows = [];
    for (let i = 0; i <= times; i++) {
      await this.settled();
      const { meshes, materials, textures, geometries } = stage!.stats;
      rows.push({ meshes, materials, textures, geometries, ...resources() });
      stage!.dispose();
      stage = undefined;
      await delay(50);
      if (i === times) rows.push({ left: true, ...resources() });
      mountStage();
    }
    return rows;
  },
  async settled() {
    for (let i = 0; i < 400 && !this.ready(); i++) {
      stage?.frame(performance.now());
      await delay(20);
    }
    if (!this.ready()) throw Error("The stage did not become ready");
  },
  /** Switch characters over and over, timing the page's own work per frame. */
  async switching(times: number) {
    await this.settled();
    const before = { ...stage!.stats, ...resources() };
    const work: number[] = [];
    for (let i = 0; i < times; i++) {
      activeId = people[i % people.length].id;
      for (let f = 0; f < 5; f++) {
        ui.invalidate();
        await new Promise(requestAnimationFrame);
        const start = performance.now();
        stage!.frame(start);
        work.push(performance.now() - start);
      }
    }
    work.sort((a, b) => a - b);
    return {
      before,
      after: { ...stage!.stats, ...resources() },
      stageMs: {
        median: work[work.length >> 1],
        p95: work[Math.floor(work.length * 0.95)],
      },
    };
  },
  /** Draw frames spread over `ms`, letting the interface paint between them. */
  async run(ms = 0, frames = 3) {
    for (let i = 0; i < frames; i++) {
      clock += 16;
      if (!live) stage?.frame(performance.now());
      ui.invalidate();
      await new Promise(requestAnimationFrame);
      if (ms) await delay(ms / frames);
    }
    await delay(40);
    await new Promise(requestAnimationFrame);
  },
  async press(id: string) {
    const { x, y } = find(id);
    pointer("pointermove", x, y);
    pointer("pointerdown", x, y);
    pointer("pointerup", x, y);
    await this.run(0, 2);
  },
  hover(id: string) {
    const { x, y } = find(id);
    pointer("pointermove", x, y);
  },
  async type(text: string) {
    for (const key of text)
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key, code: "Key" + key.toUpperCase() }),
      );
    await this.run(0, 1);
  },
  async key(code: string) {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: code, code }));
    await this.run(0, 1);
  },
};
Object.assign(window, { review });
const mode = query.get("mode");
if (mode)
  requestAnimationFrame(async () => {
    await review.run(0, 1);
    if (ui.snapshot().mode !== mode)
      await review.press(mode === "create" ? "new-character" : "customize");
    if (query.get("name")) {
      await review.press("character-name");
      await review.type(query.get("name")!);
    }
    // The editor comes in its own file.
    for (let i = 0; i < 200 && !document.hidden; i++) {
      if (ui.snapshot().controls.some((c) => c.id === "editor-tab-body")) break;
      await review.run(20, 1);
    }
    if (query.get("tab")) await review.press("editor-tab-" + query.get("tab"));
    canvas.dispatchEvent(
      new PointerEvent("pointermove", { clientX: 1, clientY: 1 }),
    );
  });
