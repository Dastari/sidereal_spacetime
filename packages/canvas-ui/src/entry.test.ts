import { PLATFORM } from "@sidereal/render/character-stage-layout";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createCanvasEntryUI,
  loadCharacterParts,
  NEW_CHARACTER,
  type CharacterEntry,
  type EntryActions,
  type EntryStage,
  type EntryState,
} from "./entry";
import type { Rect } from "./layout";

beforeAll(loadCharacterParts);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const person = (
  id: string,
  extra: Partial<CharacterEntry> = {},
): CharacterEntry => ({
  id,
  name: "Name " + id,
  shipName: "Ship " + id,
  look: { hair: "#123456" },
  appearance: {},
  ...extra,
});
const crew = (...ids: string[]) => ids.map((id) => person(id));
const chosen = (
  characters: CharacterEntry[],
  extra: Partial<EntryState & { kind: "character" }> = {},
): EntryState => ({
  kind: "character",
  characters,
  starter: {
    starterShip: "Teal",
    place: "keystone",
    offer: "test",
    pirateOffer: "port-test",
    credits: 500,
    standing: 10,
    prices: [260, 170, 1220, 48, 128, 75],
  },
  activeId: characters[0]?.id,
  limit: 4,
  error: "",
  ...extra,
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function create(
  width: number,
  height: number,
  initial: EntryState,
  options: {
    service?: { scroll: (d: number, x?: number, y?: number) => boolean };
    stage?: EntryStage;
    account?: () => void;
  } = {},
) {
  let state = initial;
  const handlers = new Map<string, Function>();
  let text: { value: string; x: number; y: number; clip?: Rect }[] = [];
  let clip: Rect | undefined, pending: Rect | undefined;
  const stack: (Rect | undefined)[] = [];
  const noop = () => {};
  const ctx = new Proxy(
    {
      save: () => void stack.push(clip),
      restore: () => void (clip = stack.pop()),
      rect: (x: number, y: number, w: number, h: number) =>
        void (pending = { x, y, w, h }),
      clip: () => void (clip = pending),
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
      measureText: (value: string) => ({
        width: value.length * 7 + (value.match(/W/g)?.length ?? 0) * 12,
      }),
      fillText: (value: string, x: number, y: number) =>
        void text.push({ value, x, y, clip }),
    } as Record<PropertyKey, unknown>,
    {
      get: (object, key) => Reflect.get(object, key) ?? noop,
      set: (object, key, value) => Reflect.set(object, key, value),
    },
  );
  const frames: (() => void)[] = [];
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    addEventListener: (n: string, f: Function) => handlers.set(n, f),
    removeEventListener: noop,
  });
  vi.stubGlobal("document", {
    hidden: false,
    fonts: { ready: Promise.resolve() },
    removeEventListener: noop,
    createElement: () => ({ getContext: () => ctx }),
  });
  vi.stubGlobal("location", { search: "", pathname: "/" });
  vi.stubGlobal("Image", class {});
  vi.stubGlobal("Path2D", class {});
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", noop);
  const canvas = {
    clientWidth: width,
    clientHeight: height,
    getContext: () => ctx,
    addEventListener: (n: string, f: Function) => handlers.set(n, f),
    removeEventListener: noop,
    setAttribute: noop,
    setPointerCapture: noop,
    hasPointerCapture: () => false,
    releasePointerCapture: noop,
    focus: noop,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    style: {},
  } as unknown as HTMLCanvasElement;
  const actions = {
    version: "0.23.0",
    signIn: vi.fn(),
    signOut: vi.fn(),
    development: vi.fn(),
    enter: vi.fn(),
    cancel: vi.fn(),
    select: vi.fn<EntryActions["select"]>(async () => true),
    create: vi.fn<EntryActions["create"]>(async () => true),
    customize: vi.fn<EntryActions["customize"]>(async () => true),
    retry: vi.fn(),
    progress: undefined as EntryActions["progress"],
    retryPreview: vi.fn(),
    stageChanged: vi.fn(),
    account: options.account,
    readService: () => options.service as never,
  };
  const ui = createCanvasEntryUI(
    canvas,
    () => state,
    actions,
    () => options.stage,
  );
  // Paint through the public invalidate path; frames run by hand, a little further
  // apart than the interface's own 30 Hz limit.
  let clock = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  const paint = () => {
    clock += 40;
    text = [];
    ui.invalidate();
    for (const frame of frames.splice(0)) frame();
  };
  const f = {
    ui,
    actions,
    paint,
    canvas,
    /** Pictures it has asked the browser for. */
    frames,
    /** Paint until every character has arrived. */
    settle() {
      do paint();
      while (ui.layout.moving);
    },
    get text() {
      return text;
    },
    shown: (value: string) => text.some((t) => t.value.includes(value)),
    setUnpainted(next: EntryState) {
      state = next;
    },
    set(next: EntryState) {
      state = next;
      paint();
    },
    control: (id: string) =>
      ui.snapshot().controls.find((control) => control.id === id),
    press(id: string) {
      const control = f.control(id);
      if (!control) throw Error("No control " + id);
      const scale = width / ui.layout.viewport.w;
      const event = {
        clientX: (control.rect.x + control.rect.w / 2) * scale,
        clientY: (control.rect.y + control.rect.h / 2) * scale,
        pointerId: 1,
        pointerType: "mouse",
        button: 0,
        buttons: 1,
        preventDefault: noop,
        stopImmediatePropagation: noop,
      };
      for (const type of ["pointermove", "pointerdown", "pointerup"])
        handlers.get(type)?.(event);
      paint();
    },
    key(key: string, code = key) {
      handlers.get("keydown")!({
        code,
        key,
        preventDefault: noop,
        stopImmediatePropagation: noop,
      });
      paint();
    },
    wheel(x: number, y: number, deltaY: number) {
      handlers.get("wheel")!({
        clientX: x,
        clientY: y,
        deltaX: 0,
        deltaY,
        deltaMode: 0,
        preventDefault: noop,
        stopImmediatePropagation: noop,
      });
      paint();
    },
    type(value: string) {
      for (const key of value) f.key(key);
    },
  };
  paint();
  return f;
}

const SIZES = [
  [3440, 1440],
  [1920, 1080],
  [1366, 768],
  [1024, 768],
  [844, 390],
  [667, 375],
  [390, 844],
  [375, 667],
] as const;
const full = person("a", {
  location: "Keystone Station",
  level: 12,
  health: { value: 90, max: 100 },
  suit: {
    oxygen: { value: 80, max: 100 },
    power: { value: 100, max: 180 },
    propellant: { value: 4, max: 10 },
  },
  carried: { massKg: 20, limitKg: 60 },
  equipment: ["head", "chest", "legs", "feet", "back", "hands"].map((slot) => ({
    id: slot,
    name: "Item " + slot,
    slot,
  })),
});

const readyStage: EntryStage = {
  status: "ready",
  characterStatus: () => "ready",
  portrait: () => undefined,
};

it("asks for no pictures while the game has hidden it, and for the next one when it is back", () => {
  const { ui, canvas, frames } = create(1366, 768, {
    kind: "character",
    characters: crew("a"),
  } as never);
  const next = () => frames.splice(0).forEach((frame) => frame());
  next();
  expect(frames).toHaveLength(1);
  canvas.hidden = true;
  next();
  ui.invalidate();
  expect(frames).toHaveLength(0);
  canvas.hidden = false;
  ui.invalidate();
  ui.invalidate();
  expect(frames).toHaveLength(1);
});

it("shows the changing place and lets the player cancel on a phone", () => {
  const cancel = vi.fn();
  const f = create(390, 844, {
    kind: "waiting",
    place: 12,
    total: 17,
    paused: false,
    cancel,
  });
  expect(f.shown("You are number 12 of 17")).toBe(true);
  const rect = f.control("cancel-line")!.rect;
  expect(rect.y + rect.h).toBeLessThanOrEqual(f.ui.layout.viewport.h);
  f.press("cancel-line");
  f.set({ kind: "waiting", place: 1, total: 2, paused: true, cancel });
  expect(f.shown("You are number 1 of 2")).toBe(true);
  expect(f.shown("Entry paused")).toBe(true);
  f.key("Escape");
  expect(cancel).toHaveBeenCalledTimes(2);
  f.ui.dispose();
});

describe("choosing a character", () => {
  it("keeps every control on screen and apart across all viewport sizes", () => {
    for (const [w, h] of SIZES) {
      for (let n = 0; n <= 4; n++) {
        const people = [full, ...crew("b", "c", "d")].slice(0, n);
        const f = create(w, h, chosen(people));
        if (!n) f.key("Escape");
        f.settle();
        const { controls } = f.ui.snapshot();
        const { viewport } = f.ui.layout;
        expect(controls.some((c) => c.id.startsWith("slot-"))).toBe(false);
        expect(!!f.control("new-character")).toBe(n < 4);
        expect(!!f.control("enter-world")).toBe(n > 0);
        const action = f.control("roster-action")!;
        expect(
          f.shown(n ? "Enter" : "New character"),
          [w, h, n].join("x"),
        ).toBe(true);
        if (n) {
          const hit = f.control("enter-world")!.rect;
          expect(action.rect.y).toBeGreaterThanOrEqual(hit.y + hit.h);
          const plate = f.ui.layout.plateRect(f.ui.layout.centre);
          const label = f.text.find((t) => t.value === "Enter")!;
          if (action.rect.w >= 152)
            expect(label.x + ("ENTER".length * 7) / 2).toBeCloseTo(
              action.rect.x + action.rect.w / 2,
              0,
            );
          expect(action.rect.x + action.rect.w / 2).toBeCloseTo(
            plate.x + plate.w / 2,
          );
        }
        const targets = controls.filter((c) => c.id !== "sign-out");
        for (const { rect: r } of targets) {
          expect(r.x).toBeGreaterThanOrEqual(-0.5);
          expect(r.y).toBeGreaterThanOrEqual(-0.5);
          expect(r.x + r.w).toBeLessThanOrEqual(viewport.w + 0.5);
          expect(r.y + r.h).toBeLessThanOrEqual(viewport.h + 0.5);
          for (const { rect: q } of targets)
            if (q !== r)
              expect(
                q.x >= r.x + r.w - 0.5 ||
                  r.x >= q.x + q.w - 0.5 ||
                  q.y >= r.y + r.h - 0.5 ||
                  r.y >= q.y + q.h - 0.5,
              ).toBe(true);
        }
        f.ui.dispose();
      }
    }
  });
  it.each(SIZES)(
    "retains the entire 40-letter name and level at %i by %i",
    (w, h) => {
      const name = "W".repeat(39) + "X";
      const f = create(
        w,
        h,
        chosen([
          person("a", { name, level: 42, location: "Keystone" }),
          ...crew("b", "c", "d"),
        ]),
      );
      f.settle();
      const label = f.text
        .map((t) => t.value)
        .join("")
        .replaceAll(" ", "");
      expect(label).toContain(name + "·LV42");
      f.ui.dispose();
    },
  );
  it("shows only what the server sent for the selected character", () => {
    const f = create(1920, 1080, chosen([full, person("b")]));
    expect(f.shown("KEYSTONE STATION")).toBe(true);
    expect(f.shown("LV 12")).toBe(true);
    expect(f.shown("SHIP A")).toBe(false);
    f.set(chosen([full, person("b")], { activeId: "b" }));
    expect(f.shown("HEALTH")).toBe(false);
    expect(f.shown("undefined")).toBe(false);
    expect(f.shown("NaN")).toBe(false);
    f.ui.dispose();
  });
  it("keeps Enter clear of the moving plate throughout a swap", () => {
    const people = crew("a", "b", "c");
    const f = create(1280, 720, chosen(people));
    f.settle();
    for (const activeId of ["b", "c", "a"]) {
      f.set(chosen(people, { activeId }));
      do {
        const action = f.control("roster-action");
        if (action) {
          const hit = f.control("enter-world")!.rect;
          expect(action.rect.y).toBeGreaterThanOrEqual(hit.y + hit.h);
        }
        f.paint();
      } while (f.ui.layout.moving);
      expect(f.control("roster-action")).toBeDefined();
    }
    f.ui.dispose();
  });
  it("moves the choice at once, waits for the server, then allows Play", async () => {
    let settle!: (accepted: boolean) => void;
    const people = crew("a", "b", "c");
    const f = create(1920, 1080, chosen(people));
    f.actions.select.mockImplementation(
      () => new Promise((resolve) => (settle = resolve)),
    );
    f.press("stage-c");
    expect(f.actions.select).toHaveBeenCalledExactlyOnceWith("c");
    expect(f.ui.layout.spots[0].id).toBe("c");
    f.set(chosen(people, { busy: "select" }));
    f.key("Enter");
    expect(f.actions.enter).not.toHaveBeenCalled();
    f.set(chosen(people, { activeId: "c" }));
    settle(true);
    await tick();
    f.paint();
    f.press("enter-world");
    expect(f.actions.enter).toHaveBeenCalledOnce();
    f.ui.dispose();
  });
  it("plays with the first press of A on a controller", () => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false }));
    vi.stubGlobal("navigator", {
      getGamepads: () => [
        { connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons },
      ],
    });
    const f = create(960, 540, chosen(crew("a", "b")));
    f.paint();
    buttons[0]!.pressed = true;
    f.paint();
    expect(f.actions.enter).toHaveBeenCalledOnce();
    f.ui.dispose();
  });
  it("gives the stage a new state before it is painted", () => {
    let state = chosen(crew("a", "b"));
    const f = create(1366, 768, state);
    const dressed = person("b", { appearance: { backpack: true } });
    state = chosen([person("a"), dressed], { activeId: "b" });
    f.setUnpainted(state);
    expect(f.ui.cast()[1].character).toBe(dressed);
    f.ui.dispose();
  });
  it("returns to the active character when the server refuses", async () => {
    const people = crew("a", "b");
    const f = create(1366, 768, chosen(people));
    f.actions.select.mockResolvedValue(false);
    f.press("stage-b");
    expect(f.ui.layout.spots[0].id).toBe("b");
    await tick();
    f.set(chosen(people, { error: "Leave the seat first" }));
    f.settle();
    expect(f.ui.layout.spots[0].id).toBe("a");
    expect(f.shown("Leave the seat first")).toBe(true);
    f.ui.dispose();
  });
  it("lets keys, numbers and a click on the stage choose", () => {
    const people = crew("a", "b", "c");
    const f = create(1920, 1080, chosen(people), { stage: readyStage });
    f.key("ArrowRight");
    expect(f.actions.select).toHaveBeenLastCalledWith("b");
    f.key("3", "Digit3");
    expect(f.actions.select).toHaveBeenLastCalledWith("c");
    f.settle();
    f.press("stage-a");
    expect(f.actions.select).toHaveBeenLastCalledWith("a");
    f.key("9", "Digit9");
    expect(f.actions.select).toHaveBeenCalledTimes(3);
    f.ui.dispose();
  });
  it("asks for a choice when the server has no active character", () => {
    const f = create(
      1920,
      1080,
      chosen(crew("a", "b"), { activeId: undefined }),
    );
    expect(f.control("enter-world")).toBeUndefined();
    f.key("Enter");
    expect(f.actions.enter).not.toHaveBeenCalled();
    expect(f.control("stage-a")).toBeDefined();
    f.ui.dispose();
  });
  it("turns the character without changing the selection", () => {
    const f = create(1920, 1080, chosen(crew("a", "b")), {
      stage: readyStage,
    });
    f.key("q", "KeyQ");
    expect(f.ui.layout.turnOf("a")).toBeCloseTo(-0.4);
    f.key("e", "KeyE");
    expect(f.ui.layout.turnOf("a")).toBeCloseTo(0);
    expect(f.actions.select).not.toHaveBeenCalled();
    f.ui.dispose();
  });
  it("reports a failed 3D view and keeps Play available", () => {
    const f = create(1366, 768, chosen(crew("a")), {
      stage: {
        status: "error",
        characterStatus: () => "error",
        portrait: () => undefined,
      },
    });
    f.press("retry-preview");
    expect(f.actions.retryPreview).toHaveBeenCalledOnce();
    f.press("enter-world");
    expect(f.actions.enter).toHaveBeenCalledOnce();
    f.ui.dispose();
  });
  it("sends the wheel to an open service window", () => {
    const scroll = vi.fn(() => true);
    const f = create(375, 667, chosen(crew("a")), {
      service: { scroll, draw() {} } as never,
    });
    f.wheel(100, 100, 60);
    expect(scroll).toHaveBeenCalledWith(60, 100, 100);
    f.ui.dispose();
  });
});

it("backs out while the character is leaving the pad", () => {
  const f = create(960, 540, chosen(crew("a", "b", "c")));
  expect(f.shown("CHARACTER SELECT")).toBe(true);
  f.set(chosen(crew("a", "b", "c"), { busy: "enter" }));
  expect(f.shown("CHARACTER SELECT")).toBe(false);
  f.key("Escape");
  expect(f.actions.cancel).toHaveBeenCalledOnce();
  f.ui.dispose();
});

describe("creating a character", () => {
  it.each([
    [960, 540],
    [1280, 720],
    [844, 390],
  ])("keeps the Miner heading above the preview at %i by %i", (w, h) => {
    const f = create(w, h, chosen([]));
    f.press("character-name");
    f.type("Ana");
    f.press("create-character");
    f.press("story-miner");
    const compact = !f.control("change-perks");
    if (compact) {
      expect(f.ui.layout.spots).toHaveLength(0);
      f.press("background-next");
    }
    expect(f.ui.layout.spots.length).toBeGreaterThan(0);
    const top = f.ui.layout.characterRect(f.ui.layout.centre).y;
    const heading = f.text.find(
      (t) => t.value === "2 / 3" || t.value === "2   Your story",
    );
    expect(heading).toBeDefined();
    expect(top).toBeGreaterThan(heading!.y + 24);
    f.press("background-next");
    if (compact) expect(f.ui.layout.spots).toHaveLength(0);
    f.ui.dispose();
  });
  it.each([
    [960, 540],
    [1280, 720],
    [1920, 1080],
  ])("shows every letter on the final creation step at %i by %i", (w, h) => {
    const f = create(w, h, chosen([]));
    const name = "W".repeat(39) + "X";
    f.press("character-name");
    f.type(name);
    f.press("create-character");
    if (!f.control("change-perks")) f.press("background-next");
    f.press("background-next");
    expect(f.control("confirm-character")).toBeDefined();
    const lines = f.text.filter((t) => /^W+X?$/.test(t.value.trim()));
    expect(lines.map((t) => t.value.trim()).join("")).toBe(name);
    expect(lines).toHaveLength(w === 960 ? 1 : 2);
    f.ui.dispose();
  });
  it("goes back by the steps with all choices, and shows a problem until it is closed", () => {
    const f = create(1280, 720, chosen([]));
    f.press("character-name");
    f.type("Ana");
    f.press("create-character");
    f.press("story-miner");
    f.press("background-next");
    const step = (label: string) =>
      f.press(
        f.ui.snapshot().controls.find((c) => c.label.includes(label))!.id,
      );
    expect(f.control("confirm-character")).toBeDefined();
    expect(f.control("entry-problem-dismiss")).toBeUndefined();
    step("Name & look");
    expect(f.control("character-name")).toBeDefined();
    step("Review");
    expect(f.shown("MINER")).toBe(true);
    expect(f.shown("ANA")).toBe(true);
    f.set(chosen([], { error: "Account already owns a ship" }));
    expect(f.shown("Account already owns a ship")).toBe(true);
    f.press("entry-problem-dismiss");
    expect(f.shown("Account already owns a ship")).toBe(false);
    expect(f.control("confirm-character")).toBeDefined();
    f.ui.dispose();
  });
  it("opens for an account without characters and submits the typed name", async () => {
    const f = create(1920, 1080, chosen([]));
    expect(f.ui.snapshot().mode).toBe("create");
    f.press("character-name");
    f.type("A");
    f.press("create-character");
    expect(f.actions.create).not.toHaveBeenCalled();
    expect(f.shown("Use 2 to 40 characters.")).toBe(true);
    f.press("character-name");
    f.type("na");
    f.press("create-character");
    expect(f.actions.create).not.toHaveBeenCalled();
    f.press("story-raider");
    f.press("change-perks");
    f.press("perk-patch-up");
    f.press("background-next");
    f.press("confirm-character");
    expect(f.actions.create).toHaveBeenCalledExactlyOnceWith(
      "Ana",
      { suit: "#b62419", accent: "#ffab24" },
      { story: "raider", faction: "riftjack", perk: "patch-up", offer: "test" },
    );
    await tick();
    f.set(chosen(crew("new")));
    expect(f.ui.snapshot().mode).toBe("select");
    f.ui.dispose();
  });
  it("keeps the story when a pirate start closes during review", () => {
    const f = create(1920, 1080, chosen([]));
    f.press("character-name");
    f.type("Ana");
    f.press("create-character");
    f.press("story-raider");
    f.press("change-start");
    f.press("background-next");
    const next = chosen([]);
    if (next.kind === "character" && next.starter)
      next.starter = { ...next.starter, pirateOffer: "" };
    f.set(next);
    f.press("confirm-character");
    expect(f.actions.create).not.toHaveBeenCalled();
    f.press("entry-back");
    f.press("change-start");
    f.press("background-next");
    f.press("confirm-character");
    expect(f.actions.create).toHaveBeenCalledWith(
      "Ana",
      expect.anything(),
      expect.objectContaining({ story: "raider", offer: "test" }),
    );
    f.ui.dispose();
  });
  it("keeps the name and look when the server refuses or the connection drops", async () => {
    const f = create(1366, 768, chosen(crew("a")));
    f.press("new-character");
    f.press("randomise");
    const look = f.ui.cast().at(-1)!.look;
    expect(Object.keys(look).length).toBeGreaterThan(8);
    f.press("character-name");
    f.type("Mara");
    f.actions.create.mockResolvedValue(false);
    f.press("create-character");
    f.press("background-next");
    f.press("confirm-character");
    await tick();
    f.set(chosen(crew("a"), { error: "Name is already used" }));
    expect(f.shown("Name is already used")).toBe(true);
    f.set({
      kind: "loading",
      error: "",
      reconnecting: true,
    });
    f.set(chosen(crew("a")));
    expect(f.ui.snapshot().mode).toBe("create");
    expect(f.ui.cast().at(-1)).toMatchObject({ id: NEW_CHARACTER, look });
    f.press("confirm-character");
    expect(f.actions.create).toHaveBeenLastCalledWith(
      "Mara",
      expect.objectContaining(look),
      expect.objectContaining({ offer: "test" }),
    );
    f.ui.dispose();
  });
  it("refuses a name already on the account without asking the server", () => {
    const f = create(1024, 768, chosen(crew("a")));
    f.press("new-character");
    f.press("character-name");
    f.type("name A");
    f.press("create-character");
    expect(f.actions.create).not.toHaveBeenCalled();
    f.ui.dispose();
  });
  it("reaches every editor tab across all viewport sizes", () => {
    for (const [w, h] of SIZES) {
      const f = create(w, h, chosen(crew("a")));
      f.press("new-character");
      for (const tab of ["face", "hair", "outfit", "colors", "body"]) {
        f.press("editor-tab-" + tab);
        const options = f.ui
          .snapshot()
          .controls.filter((c) => c.id.startsWith("editor-"));
        expect(options.length).toBeGreaterThan(5);
      }
      const button = f.control("create-character")!.rect,
        name = f.control("character-name")!.rect;
      expect(name.y + name.h <= button.y || button.y + button.h <= name.y).toBe(
        true,
      );
      f.ui.dispose();
    }
  });
  it("freezes the form while the server works", () => {
    const f = create(1366, 768, chosen(crew("a")));
    f.press("new-character");
    f.set(chosen(crew("a"), { busy: "create" }));
    for (const id of ["character-name", "create-character", "randomise"])
      expect(f.control(id)?.disabled, id).toBe(true);
    f.key("Escape");
    expect(f.ui.snapshot().mode).toBe("create");
    f.ui.dispose();
  });
  it("offers no new character when all slots are used", () => {
    const f = create(1920, 1080, chosen(crew("a", "b", "c", "d")));
    expect(f.control("new-character")).toBeUndefined();
    expect(f.control("slot-new")).toBeUndefined();
    f.ui.dispose();
  });
});

it("keeps the version in the lower left and look editing out of selection", () => {
  const f = create(1920, 1080, chosen(crew("a")));
  f.actions.version = "0.23.0";
  f.paint();
  const version = f.text.find((t) => t.value === "v0.23.0")!;
  expect(version.x).toBeLessThan(45);
  expect(version.y).toBeGreaterThan(f.ui.layout.viewport.h - 32);
  expect(f.control("customize")).toBeUndefined();
  f.ui.dispose();
});

describe("before and after the roster", () => {
  it("blocks the provider handoff until ready and while pending", () => {
    for (const [ready, pending] of [
      [false, false],
      [true, true],
      [true, false],
    ]) {
      const f = create(390, 700, {
        kind: "sign-in",
        ready,
        pending,
        error: "",
        development: false,
      });
      f.key("Tab");
      f.key("Enter");
      expect(f.actions.signIn).toHaveBeenCalledTimes(ready && !pending ? 1 : 0);
      f.ui.dispose();
    }
  });
  it("offers retry after a failed load and a way back while loading", () => {
    const loading = {
      kind: "loading",
      error: "",
      cancellable: true,
    } as const;
    const f = create(1366, 768, loading);
    expect(f.control("retry-loading")).toBeUndefined();
    f.key("Escape");
    expect(f.actions.cancel).toHaveBeenCalledOnce();
    f.set({ ...loading, error: "The ship could not load." });
    f.press("retry-loading");
    expect(f.actions.retry).toHaveBeenCalledOnce();
    f.set({ ...loading, cancellable: false });
    f.key("Escape");
    expect(f.actions.cancel).toHaveBeenCalledOnce();
    f.ui.dispose();
  });
  it("keeps destination names out of the loading bar", () => {
    const f = create(960, 540, {
      kind: "loading",
      error: "",
      destination: "ALBATROSS",
    });
    f.paint();
    expect(f.shown("ALBATROSS")).toBe(false);
    expect(f.shown("Loading 3D view")).toBe(false);
    expect(f.control("cancel-loading")).toBeUndefined();
    f.ui.dispose();
  });
  it("shows how far it is below the character and a way out when it is stuck", () => {
    for (const [width, height] of [
      [1920, 1080],
      [844, 390],
      [390, 844],
    ] as const) {
      const f = create(width, height, {
        kind: "loading",
        error: "",
        cancellable: true,
      });
      f.actions.progress = () => ({
        fraction: 0.426,
        label: "Building the Atrium",
        detail: "12.4 of 38.0 MB",
      });
      f.paint();
      expect(f.shown("42%")).toBe(true);
      for (const text of ["Building the Atrium", "12.4 of 38.0 MB"])
        expect(f.shown(text)).toBe(false);
      expect(f.control("retry-loading")).toBeUndefined();
      expect(f.control("cancel-loading")).toBeUndefined();
      f.key("Escape");
      expect(f.actions.cancel).toHaveBeenCalledOnce();
      f.actions.progress = () => ({
        fraction: 0.2,
        label: "Joining the game",
        detail: "The server has not answered for 24 s",
        stuck: true,
      });
      f.paint();
      expect(f.shown("Joining the game")).toBe(true);
      f.press("retry-loading");
      expect(f.actions.retry).toHaveBeenCalledOnce();
      // The message is clear of the words over it and of the buttons.
      f.set({
        kind: "loading",
        error:
          "The file hull.glb (station parts) did not arrive. Check your connection and try again.",
        cancellable: true,
      });
      const at = (word: string) => f.text.find((t) => t.value.includes(word))!;
      const title = at("Loading stopped"),
        message = at("The file hull.glb");
      expect(message.y - title.y).toBeGreaterThanOrEqual(20);
      if (f.control("retry-loading")!.rect.x < message.x)
        expect(at("BACK").y - message.y).toBeGreaterThan(20);
      f.ui.dispose();
    }
  });
  it("drops labels and keeps the helmet in frame above the loading bar", () => {
    for (const [width, height] of SIZES) {
      const f = create(width, height, chosen(crew("a")), { stage: readyStage });
      f.settle();
      f.setUnpainted({ kind: "loading", error: "", cancellable: true });
      f.actions.progress = () => ({ fraction: 0.34, label: "Loading" });
      const clear = () => {
        const name = f.text.find((t) => t.value === "NAME A"),
          number = f.text.find((t) => t.value === "34%")!;
        if (name) expect(number.y - name.y).toBeGreaterThan(24);
        return !!name;
      };
      do {
        f.paint();
        clear();
      } while (f.ui.layout.moving);
      expect(clear()).toBe(false);
      expect(f.ui.layout.frameRect().y).toBeGreaterThanOrEqual(0);
      f.ui.dispose();
    }
  });
  it("forgets drafts and characters after signing out", () => {
    const f = create(1366, 768, chosen(crew("a")));
    f.press("new-character");
    f.press("character-name");
    f.type("Mara");
    f.set({
      kind: "sign-in",
      ready: true,
      pending: false,
      error: "",
      development: false,
    });
    expect(f.ui.cast()).toEqual([]);
    f.set(chosen(crew("b")));
    expect(f.ui.snapshot().mode).toBe("select");
    expect(f.ui.cast().map((c) => c.id)).toEqual(["b"]);
    f.ui.dispose();
  });
});

it.each([
  [390, 844, true],
  [360, 740, true],
  [844, 390, true],
  [960, 540, true],
  [660, 780, false],
] as const)(
  "keeps compact levels and projector controls clear at %ix%i (touch %s)",
  async (w, h, touch) => {
    await import("./phone");
    vi.stubGlobal("matchMedia", () => ({ matches: touch }));
    const rows = [
      person("a", { level: 7 }),
      person("b", { level: 19, name: "WWWWWWWWWWWWWWWW" }),
      person("c", { level: 12 }),
    ];
    const f = create(w, h, chosen(rows), { stage: readyStage });
    await vi.dynamicImportSettled();
    f.settle();
    expect(f.control("slot-a")).toBeDefined();
    expect(f.shown("LV 7")).toBe(true);
    expect(f.shown("LV 19")).toBe(true);
    const third = f.control("slot-c")!.rect;
    expect(third.y + third.h).toBeLessThanOrEqual(
      f.control("roster-action")!.rect.y,
    );
    const action = f.control("roster-action")!;
    expect(action.rect.w).toBeGreaterThan(w * 0.8);
    expect(action.rect.y + action.rect.h).toBeLessThanOrEqual(
      f.ui.layout.viewport.h - 24,
    );
    f.press("roster-action");
    expect(f.actions.enter).toHaveBeenCalledOnce();
    expect(f.shown("SIDEREAL")).toBe(true);
    f.set(chosen(rows, { busy: "enter" }));
    expect(f.shown("SIDEREAL")).toBe(false);
    f.set(chosen(rows));
    expect(f.shown("SIDEREAL")).toBe(true);
    f.set(chosen(rows.slice(0, 1)));
    f.settle();
    f.press("new-character");
    f.settle();
    const stage = f.ui.layout;
    const rim = stage.project({
      ...stage.centre,
      y: PLATFORM.height,
      z: stage.centre.z + PLATFORM.radius,
    });
    expect(f.control("preview-in")!.rect.y).toBeGreaterThan(rim.y);
  },
);

it("the visible action creates on an empty projector, waits for confirmation and enters once", () => {
  const f = create(1280, 720, chosen([]));
  f.key("Escape");
  f.settle();
  f.press("roster-action");
  expect(f.control("character-name")).toBeDefined();
  f.key("Escape");
  f.set(chosen(crew("a"), { busy: "select" }));
  expect(f.control("roster-action")?.disabled).toBe(true);
  f.set(chosen(crew("a")));
  f.settle();
  f.press("roster-action");
  expect(f.actions.enter).toHaveBeenCalledOnce();
  f.set(chosen(crew("a"), { busy: "enter" }));
  expect(f.control("roster-action")).toBeUndefined();
});
