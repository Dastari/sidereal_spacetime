/** The real entry screen and 3D stage on invented data: no sign-in, server or world.
 *
 * ?state=select|sign-in|loading|reconnecting|failed  ?count=0..4  ?mode=create|customize
 * ?tab=body|face|hair|outfit|colors  ?fail=stage|character|reject  ?grid  ?live
 */
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import {
  createCanvasEntryUI,
  type EntryState,
} from "@sidereal/canvas-ui/entry";
import { createCharacterStage } from "@sidereal/render/character-stage";
import { HANGAR_PLATE } from "@sidereal/render/character-stage-layout";
import type { CrewAppearance } from "@sidereal/render/crew/appearance";
import { stageCharacters } from "../../apps/client/src/character-roster";
import { fixtureEntry, ROSTER, type FixtureCharacter } from "./fixtures";

const query = new URLSearchParams(location.search);
const kind = query.get("state") ?? "select";
const fail = query.get("fail");
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
let people: FixtureCharacter[] = ROSTER.slice(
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
        people = [...people, { id, name, ship: "Wren", look, items: [] }];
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
if (kind !== "sign-in" && fail !== "stage") {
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
  // Phase of the painted seams, from the same fit as the camera.
  const phase = -0.038 * eyeHeight;
  const lines: Vector3[][] = [];
  for (let i = -30; i <= 30; i++)
    lines.push([
      new Vector3(i * tile + phase, 0.003, -1.2),
      new Vector3(i * tile + phase, 0.003, -8.2),
    ]);
  for (let i = 3; i <= 20; i++)
    lines.push([
      new Vector3(-12, 0.003, -i * tile + 0.08),
      new Vector3(12, 0.003, -i * tile + 0.08),
    ]);
  const grid = CreateLineSystem("review-grid", { lines }, stage.scene);
  grid.color = new Color3(0.2, 1, 0.55);
}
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
  /** Draw frames spread over `ms`, letting the interface paint between them. */
  async run(ms = 0, frames = 3) {
    for (let i = 0; i < frames; i++) {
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
    if (query.get("tab")) await review.press("editor-tab-" + query.get("tab"));
    canvas.dispatchEvent(
      new PointerEvent("pointermove", { clientX: 1, clientY: 1 }),
    );
  });
