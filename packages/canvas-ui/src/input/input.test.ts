import { overlaps } from "../layout";
import { afterEach, expect, it, vi } from "vitest";
import { ACTION_IDS, actionRow, type Situation } from "./actions";
import { CONTROLS_STORE, createBindings } from "./bindings";
import { createPlayerControls, type ActionPress } from "./controls";
import { nextInDirection } from "./focus-direction";
import { createPadPointer } from "./pad-pointer";
import {
  createTouchControls,
  touchHudRects,
  touchLayout,
  touchRects,
  touchWindowRoom,
} from "./touch-controls";
import { edgeLayout, markerBounds } from "../edge-markers";
import { actionBarRect, helmBarRect } from "../action-bar";

afterEach(() => vi.restoreAllMocks());

const store = (text?: string) => {
  let saved = text ?? null;
  return {
    getItem: (key: string) => (key === CONTROLS_STORE ? saved : null),
    setItem: (_key: string, value: string) => {
      saved = value;
    },
  };
};
const pad = (pressed: readonly number[] = [], axes = [0, 0, 0, 0]) => ({
  axes,
  buttons: Array.from({ length: 16 }, (_, i) => ({
    pressed: pressed.includes(i),
  })),
});
function listen(controls: ReturnType<typeof createPlayerControls>) {
  const seen: string[] = [];
  controls.subscribe({
    press({ id, down, repeat }: ActionPress) {
      if (!repeat) seen.push((down ? "+" : "-") + id);
      return true;
    },
  });
  return seen;
}

it("gives every key and button one meaning in each situation", () => {
  const bindings = createBindings();
  for (const situation of ["foot", "helm", "eva"] as Situation[]) {
    const seen = new Map<string, string>();
    for (const id of ACTION_IDS) {
      if (!actionRow(id).when.includes(situation)) continue;
      for (const code of [...bindings.keys(id), bindings.pad(id, situation)]) {
        if (!code) continue;
        expect(seen.get(code), `${code} ${situation} ${id}`).toBeUndefined();
        seen.set(code, id);
      }
    }
  }
});

it("swaps a taken binding, takes it back, and never binds what the game keeps", () => {
  const memory = store();
  const bindings = createBindings(memory);
  expect(bindings.conflict("keys", "crouch", "KeyR")).toBe("reload");
  bindings.set("keys", "crouch", "KeyR");
  expect(bindings.keys("reload")).toEqual(["KeyC"]);
  // A new visit reads the same choice.
  expect(createBindings(memory).forKey("KeyR", "foot")).toEqual(["crouch"]);
  bindings.reset("keys", "crouch");
  expect(bindings.keys("reload")).toEqual(["KeyR"]);
  expect(bindings.changed("keys", "reload")).toBe(false);
  for (const key of ["Escape", "F6", "MouseLeft"])
    expect(bindings.set("keys", "crouch", key)).toBe(false);
  expect(bindings.set("pad", "crouch", "Pad7")).toBe(false);
  expect(bindings.keys("crouch")).toEqual(["KeyC"]);
});

it("ignores damaged settings", () => {
  const bindings = createBindings(
    store(
      '{"keys":{"crouch":"<b>","reload":7,"menu":"KeyQ"},"settings":{"moveDeadZone":9}}',
    ),
  );
  expect(bindings.keys("crouch")).toEqual(["KeyC"]);
  expect(bindings.keys("menu")).toEqual(["Escape"]);
  expect(bindings.settings.moveDeadZone).toBe(0.5);
});

it("reads the second set while LB is held and lets go of what was pressed", () => {
  const controls = createPlayerControls(createBindings());
  const seen = listen(controls);
  controls.readPad(pad([2]));
  controls.readPad(pad([2, 4]));
  controls.readPad(pad([4]));
  controls.readPad(pad([2, 4]));
  controls.readPad(pad());
  expect(seen).toEqual(["+reload", "-reload", "+slot-1", "-slot-1"]);
  expect(controls.hints("reload")).toEqual([{ pad: "x" }]);
  controls.keyDown("KeyR", false);
  expect(controls.hints("reload")).toEqual(["KeyR"]);
});

it("needs a stick and button to rest after a window before they act again", () => {
  const controls = createPlayerControls(createBindings());
  const seen = listen(controls);
  controls.readPad(pad([], [0, -1, 0, 0]));
  expect(controls.move.y).toBe(-1);
  controls.leavePad(pad([0], [0, -1, 0, 0]));
  expect(controls.move.y).toBe(0);
  seen.length = 0;
  controls.readPad(pad([0], [0, -1, 0, 0]));
  expect([seen, controls.move.y]).toEqual([[], 0]);
  controls.readPad(pad());
  controls.readPad(pad([0], [0, -1, 0, 0]));
  expect(seen).toEqual(["+interact", "+forward"]);
  expect(controls.move.y).toBe(-1);
});

it("a pad held through blur cannot take the helm when hidden frames skipped polling", () => {
  const controls = createPlayerControls(createBindings());
  controls.situation = () => "helm";
  const seen = listen(controls);
  const held = pad([10], [0, 1, 0, 0]);
  controls.readPad(held);
  controls.blur();
  seen.length = 0;
  controls.readPad(held);
  controls.readPad(held);
  expect([seen, controls.move.y]).toEqual([[], 0]);
  controls.readPad(pad());
  controls.readPad(held);
  expect(seen).toEqual(["+cruise", "+back"]);
});

it("keeps a sprint until the stick rests and releases all keys on blur", () => {
  const controls = createPlayerControls(createBindings());
  controls.readPad(pad([10], [0, -1, 0, 0]));
  controls.readPad(pad([], [0, -1, 0, 0]));
  expect(controls.isHeld("sprint")).toBe(true);
  controls.readPad(pad());
  expect(controls.isHeld("sprint")).toBe(false);
  controls.keyDown("KeyW", false);
  controls.blur();
  controls.keyDown("KeyW", true);
  expect(controls.isHeld("forward")).toBe(false);
  controls.keyDown("KeyW", false);
  expect(controls.isHeld("forward")).toBe(true);
});

it("points a raised weapon with the right stick and turns the view otherwise", () => {
  let time = 0;
  const controls = createPlayerControls(createBindings(), () => time);
  const aim = vi.fn(),
    turn = vi.fn();
  controls.subscribe({ aim, turn });
  const read = (axes: number[]) => {
    time += 16;
    controls.readPad(pad([], axes));
  };
  read([0, 0, 0, 0]);
  read([0, 0, 1, 0]);
  expect(aim).not.toHaveBeenCalled();
  expect(turn.mock.lastCall![0]).toBeGreaterThan(0);
  turn.mockClear();
  controls.aiming = () => true;
  read([0, 0, 1, 0]);
  expect(turn).not.toHaveBeenCalled();
  expect(aim).toHaveBeenLastCalledWith({ x: 1, y: 0 });
});

it("moves to the control that lies that way", () => {
  const at = (id: string, x: number, y: number) => ({
    id,
    rect: { x, y, w: 40, h: 20 },
  });
  const stops = [
    at("a", 0, 0),
    at("b", 60, 0),
    at("c", 0, 40),
    at("d", 60, 45),
  ];
  const go = (from: number, direction: "left" | "right" | "up" | "down") =>
    nextInDirection(stops[from].rect, stops, direction)?.id;
  expect(go(0, "right")).toBe("b");
  expect(go(0, "down")).toBe("c");
  expect(go(3, "up")).toBe("b");
  expect(go(0, "left")).toBeUndefined();
});

it.each([
  ["phone upright", 390, 520],
  ["phone on its side", 844, 210],
  ["tablet", 1024, 600],
])("keeps thumbs apart on a %s", (_name, w, h) => {
  for (const leftHanded of [false, true])
    for (const situation of ["foot", "helm", "eva"] as Situation[]) {
      const area = { x: 0, y: 70, w, h };
      const { stick, buttons } = touchLayout(
        area,
        { situation, aiming: true },
        { leftHanded, touchSize: 1 },
      );
      const discs = [stick, ...buttons];
      for (const [i, a] of discs.entries()) {
        expect(a.x - a.r).toBeGreaterThanOrEqual(0);
        expect(a.x + a.r).toBeLessThanOrEqual(w);
        expect(a.y - a.r).toBeGreaterThanOrEqual(area.y);
        expect(a.y + a.r).toBeLessThanOrEqual(area.y + h);
        for (const b of discs.slice(i + 1))
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
      }
      expect(buttons.length).toBeGreaterThan(3);
    }
});

it.each([
  ["phone upright", 390, 844],
  ["phone on its side", 844, 390],
  ["tablet", 1024, 768],
])("keeps readings and prompts off the thumbs on a %s", (_name, w, h) => {
  for (const situation of ["foot", "helm"] as Situation[]) {
    const now = { situation, aiming: true },
      settings = { leftHanded: false, touchSize: 1 },
      bar = (situation === "helm" ? helmBarRect : actionBarRect)(w, h),
      hud = touchHudRects(bar, 64, w, now, settings),
      { stick, buttons } = touchLayout(hud.area, now, settings);
    for (const r of [hud.status, hud.interaction, hud.weapon, hud.skills]) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(w);
      for (const b of [stick, ...buttons]) {
        const dx = b.x - Math.min(r.x + r.w, Math.max(r.x, b.x)),
          dy = b.y - Math.min(r.y + r.h, Math.max(r.y, b.y));
        expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(b.r);
      }
    }
    // Every skill that can lie ready at the helm has its place.
    expect(hud.skills.w).toBe(3 * 48 + 2 * 6);
    expect(hud.weapon.y + hud.weapon.h).toBeLessThanOrEqual(hud.interaction.y);
    for (const r of [hud.status, hud.interaction, hud.weapon])
      expect(
        hud.skills.x + hud.skills.w <= r.x ||
          r.x + r.w <= hud.skills.x ||
          hud.skills.y + hud.skills.h <= r.y ||
          r.y + r.h <= hud.skills.y,
      ).toBe(true);
  }
});

it("gives windows the side of the stick, for the left hand too", () => {
  for (const [w, h] of [
    [390, 844],
    [844, 390],
  ])
    for (const leftHanded of [false, true]) {
      const now = { situation: "helm" as const, aiming: true },
        settings = { leftHanded, touchSize: 1 },
        hud = touchHudRects(helmBarRect(w, h), 116, w, now, settings),
        rims = touchRects(hud.area, now, settings),
        room = touchWindowRoom({ w, h }, 116, rims, hud.interaction, w - 180);
      expect(room.x).toBeGreaterThanOrEqual(8);
      expect(room.x + room.w).toBeLessThanOrEqual(w - 8);
      expect(room.h).toBeGreaterThan(140);
      expect(rims.filter((r) => overlaps(r, room))).toEqual([]);
      if (w > h) expect(room.x === 8).toBe(!leftHanded);
    }
});

it("keeps the waypoint at the edge of the picture clear of the thumbs", () => {
  const settings = { leftHanded: false, touchSize: 1 };
  for (const [w, h] of [
    [390, 844],
    [844, 390],
  ]) {
    const now = { situation: "helm" as const, aiming: true };
    const { area } = touchHudRects(helmBarRect(w, h), 64, w, now, settings);
    const thumbs = touchRects(area, now, settings);
    for (let turn = 0; turn < 24; turn++) {
      const angle = (turn * Math.PI) / 12;
      const point = {
        kind: "waypoint" as const,
        dx: Math.cos(angle),
        dy: Math.sin(angle),
        distance: 5300,
      };
      const [mark] = edgeLayout(w, h, [point], thumbs).map(markerBounds);
      for (const r of thumbs)
        expect(
          mark.x + mark.w <= r.x ||
            r.x + r.w <= mark.x ||
            mark.y + mark.h <= r.y ||
            r.y + r.h <= mark.y,
        ).toBe(true);
    }
  }
});

interface SentEvent {
  type: string;
  clientX: number;
  code?: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
}
function catchEvents() {
  class Sent {
    constructor(
      readonly type: string,
      init: object,
    ) {
      Object.assign(this, init);
    }
  }
  for (const name of ["PointerEvent", "KeyboardEvent", "WheelEvent"])
    vi.stubGlobal(name, Sent);
  return [] as SentEvent[];
}
const room = (sent: SentEvent[], hear?: (e: SentEvent) => void) => ({
  canvas: {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    dispatchEvent: (e: never) => {
      hear?.(e);
      return sent.push(e);
    },
  } as unknown as HTMLCanvasElement,
  ctx: {} as never,
  scale: 1,
  invalidate() {},
});

it("draws a line with the left stick while nobody walks", () => {
  const sent = catchEvents();
  // As a room does: a press begins a line, and letting go or cancelling ends it.
  let drawing = false,
    x = 0;
  const pointer = createPadPointer(
    room(sent, (e) => {
      if (e.type === "pointerdown") [drawing, x] = [true, e.clientX];
      if (e.type === "pointerup" || e.type === "pointercancel") drawing = false;
    }),
    undefined,
    undefined,
    () => drawing,
  );
  let now = 0;
  const read = (pressed: number[] = [], axes = [0, 0, 0, 0]) =>
    pointer.read(pad(pressed, axes), (now += 16));
  const heard = () =>
    sent
      .splice(0)
      .filter((e) => e.type !== "pointermove")
      .map((e) => (e.type === "keyup" ? "-" : "") + (e.code ?? e.type));
  const right = [1, 0, 0, 0];
  read();
  read([], right);
  expect(heard()).toEqual(["KeyD"]);
  // One tap: the line stays in the hand, and the person stops.
  read([7], right);
  read([], right);
  expect(heard()).toEqual(["pointerdown", "-KeyD"]);
  for (let i = 0; i < 10; i++) read([], right);
  expect(sent.at(-1)!.clientX).toBeGreaterThan(x + 40);
  expect(heard()).toEqual([]);
  // The next one puts it down. The stick has to be let go before anybody walks.
  read([0], right);
  read([], right);
  read([], right);
  expect(heard()).toEqual(["pointerup"]);
  read();
  read([], right);
  read();
  expect(heard()).toEqual(["KeyD", "-KeyD"]);
  // B ends a line, and the window does not hear of it.
  read([7]);
  read();
  expect(read([1]).buttons[1].pressed).toBe(false);
  expect(read([1]).buttons[1].pressed).toBe(false);
  expect(heard()).toEqual(["pointerdown", "pointercancel"]);
  read();
  expect(read([1]).buttons[1].pressed).toBe(true);
  // Held and drawn, it goes down where the button is let go.
  read();
  read([7]);
  for (let i = 0; i < 10; i++) read([7], right);
  read();
  expect(heard()).toEqual(["pointerdown", "pointerup"]);
  // Something else ended the line, like a mouse: the next press begins a new one.
  read([7]);
  read();
  drawing = false;
  read();
  expect(heard()).toEqual(["pointerdown"]);
  read([0]);
  read();
  expect(heard()).toEqual(["pointerdown"]);
  read([1]);
  read();
  expect(heard()).toEqual(["pointercancel"]);
  // Whoever leaves in the middle has put nothing down.
  read([7]);
  read();
  pointer.leave();
  expect(heard()).toEqual(["pointerdown", "pointercancel"]);
  vi.unstubAllGlobals();
});

it("points into a room with the right stick and presses with the trigger", () => {
  const sent = catchEvents();
  let edits = false;
  const pointer = createPadPointer(room(sent), undefined, () => edits);
  // The trigger that opened this place must be let go first.
  pointer.read(pad([7]), 0);
  expect(sent).toEqual([]);
  pointer.read(pad(), 16);
  pointer.read(pad([], [0, 0, 1, 0]), 32);
  expect(sent.map((e) => e.type)).toEqual(["pointermove"]);
  expect(sent[0].clientX).toBeGreaterThan(400);
  // The rest of the reading still belongs to the windows.
  expect(pointer.read(pad([7, 9]), 48).buttons[9].pressed).toBe(true);
  pointer.read(pad([2]), 64);
  pointer.leave();
  expect(sent.slice(1).map((e) => e.code ?? e.type)).toEqual([
    "pointermove",
    "pointerdown",
    "pointerup",
    "KeyR",
    "KeyR",
  ]);
  // In a builder the left bumper gives the same buttons a second meaning, and a
  // held button keeps the one it was pressed with: a turn never becomes a loss.
  edits = true;
  sent.length = 0;
  const strokes = () =>
    sent
      .splice(0)
      .filter((e) => e.type === "keydown")
      .map((e) => `${e.ctrlKey ? "^" : ""}${e.shiftKey ? "+" : ""}${e.code}`);
  pointer.read(pad(), 80);
  pointer.read(pad([2]), 96);
  pointer.read(pad([2, 4]), 112);
  expect(strokes()).toEqual(["KeyR"]);
  pointer.read(pad([4]), 128);
  pointer.read(pad([2, 4]), 144);
  pointer.read(pad([2]), 160);
  expect(strokes()).toEqual(["Delete"]);
  pointer.read(pad([4]), 176);
  expect(pointer.read(pad([4, 14]), 192).buttons[14].pressed).toBe(false);
  pointer.read(pad([4, 15]), 208);
  expect(strokes()).toEqual(["^KeyZ", "^+KeyZ"]);
  // Alone, the D-pad still walks through the windows.
  pointer.read(pad(), 224);
  expect(pointer.read(pad([14]), 240).buttons[14].pressed).toBe(true);
  pointer.leave();
  vi.unstubAllGlobals();
});

it("requires a fresh press after typing interrupts a held key", () => {
  const controls = createPlayerControls();
  const seen = listen(controls);
  controls.keyDown("KeyW", false);
  controls.releaseForText();
  controls.keyDown("KeyW", true);
  expect(seen).toEqual(["+forward", "-forward"]);
  controls.keyUp("KeyW");
  controls.keyDown("KeyW", false);
  expect(controls.isHeld("forward")).toBe(true);
});

it("separates paying at the helm from lights, quick slots and personal reload", () => {
  const bindings = createBindings(store());
  expect(bindings.forKey("KeyR", "helm")).toEqual(["pay-passage"]);
  expect(bindings.forKey("KeyR", "foot")).toEqual(["reload"]);
  expect(bindings.forKey("KeyR", "eva")).toEqual(["reload"]);
  expect(bindings.forKey("KeyO", "helm")).toEqual(["front-lights"]);
  expect(bindings.forKey("Digit0", "helm")).toEqual(["fire-key"]);
  expect(bindings.forKey("Space", "helm")).toEqual(["brake"]);
  expect(bindings.forKey("Digit0", "foot")).toEqual(["quick-2"]);
});

it("preserves custom fire-key/Space/Pad2 bindings without double use", () => {
  // Player who kept fire-key explicitly on Space keeps it; brake stays unbound until rebound.
  const keptSpace = createBindings(store('{"keys":{"fire-key":"Space"}}'));
  expect(keptSpace.forKey("Space", "helm")).toEqual(["fire-key"]);
  expect(keptSpace.keys("brake")).toEqual([]);

  // Player who already bound Digit0 at the helm keeps it; fire-key clears instead of double-binding.
  const keptZero = createBindings(store('{"keys":{"comms":"Digit0"}}'));
  expect(keptZero.forKey("Digit0", "helm")).toEqual(["comms"]);
  expect(keptZero.keys("fire-key")).toEqual([]);
  expect(keptZero.forKey("Space", "helm")).toEqual(["brake"]);

  // Player who already bound Pad2 at the helm keeps it; brake pad clears instead of double-binding.
  const keptPad = createBindings(store('{"pad":{"dark":"Pad2"}}'));
  expect(keptPad.forPad(2, false, "helm")).toEqual(["dark"]);
  expect(keptPad.pad("brake", "helm")).toBeUndefined();
});

it("emits a single fresh passage press while R is held", () => {
  const controls = createPlayerControls(createBindings(store()));
  controls.situation = () => "helm";
  const seen = listen(controls);
  controls.keyDown("KeyR", false);
  controls.keyDown("KeyR", true);
  controls.keyDown("KeyR", true);
  controls.keyUp("KeyR");
  expect(seen).toEqual(["+pay-passage", "-pay-passage"]);
});

it("keeps a saved helm shortcut from paying a pirate as well", () => {
  const bindings = createBindings(
    store('{"keys":{"visor":"KeyR","reload":"KeyH"}}'),
  );
  expect(bindings.forKey("KeyR", "helm")).toEqual(["visor"]);
  expect(bindings.hints("pay-passage", "keyboard", "helm")).toEqual([]);
  bindings.set("keys", "pay-passage", "KeyH");
  expect(bindings.forKey("KeyH", "helm")).toEqual(["pay-passage"]);
  expect(bindings.forKey("KeyH", "foot")).toEqual(["reload"]);
});

it("holds touch brake cleanly and upgrades a long hold to emergency stop", () => {
  vi.useFakeTimers();
  try {
    const controls = createPlayerControls(createBindings(store()));
    controls.situation = () => "helm";
    const seen = listen(controls);
    const listeners = new Map<string, (e: PointerEvent) => void>();
    vi.stubGlobal("window", {
      addEventListener: (type: string, fn: (e: PointerEvent) => void) =>
        listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    });
    const ui = {
      canvas: {
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: 400,
          height: 800,
        }),
      } as unknown as HTMLCanvasElement,
      scale: 1,
      hits: [],
      invalidate() {},
    };
    const brakeBtn = {
      id: "brake" as const,
      x: 260,
      y: 660,
      r: 28,
      rect: { x: 230, y: 632, w: 60, h: 56 },
    };
    const touch = createTouchControls(ui as never, controls, () => ({
      area: { x: 0, y: 0, w: 400, h: 800 },
      now: { situation: "helm", aiming: false },
      phone: {
        stick: { x: 66, y: 732, r: 54 },
        stickZone: { x: 0, y: 664, w: 145, h: 136 },
        buttons: [brakeBtn],
      },
    }));
    const send = (type: string, pointerId = 7) =>
      listeners.get(type)?.({
        pointerType: "touch",
        pointerId,
        target: ui.canvas,
        clientX: 260,
        clientY: 660,
        preventDefault() {},
        stopImmediatePropagation() {},
      } as unknown as PointerEvent);

    // Short hold: brake only, no afterburner
    send("pointerdown");
    expect(seen).toEqual(["+brake"]);
    vi.advanceTimersByTime(200);
    expect(controls.isHeld("afterburner")).toBe(false);
    send("pointerup");
    expect(seen).toEqual(["+brake", "-brake"]);

    // Long hold: engages afterburner after touchLongHoldMs and releases both cleanly on lift
    seen.length = 0;
    send("pointerdown");
    expect(seen).toEqual(["+brake"]);
    vi.advanceTimersByTime(500);
    expect(seen).toEqual(["+brake", "+afterburner"]);
    expect(controls.isHeld("brake")).toBe(true);
    expect(controls.isHeld("afterburner")).toBe(true);
    send("pointerup");
    expect(seen).toEqual(["+brake", "+afterburner", "-afterburner", "-brake"]);
    expect(controls.isHeld("brake")).toBe(false);
    expect(controls.isHeld("afterburner")).toBe(false);
    touch.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it("keeps existing helm skills, return fire and custom keys when adding pickup orders", () => {
  const memory = store('{"keys":{"dark":"BracketLeft"}}');
  const bindings = createBindings(memory);
  expect(bindings.forKey("BracketLeft", "helm")).toEqual(["dark"]);
  expect(bindings.forKey("BracketRight", "helm")).toEqual(["drone-pickup"]);
  expect(bindings.forKey("BracketRight", "eva")).toEqual([]);
  expect(bindings.forKey("KeyB", "helm")).toEqual(["helm-skill-2"]);
  expect(bindings.forKey("KeyC", "helm")).toEqual(["helm-skill-1"]);
  expect(bindings.forKey("KeyT", "helm")).toEqual(["return-fire"]);
  bindings.set("keys", "tractor-pickup", "Digit0");
  const controls = createPlayerControls(createBindings(memory));
  controls.situation = () => "helm";
  expect(controls.word("tractor-pickup")).toBe("0");
  expect(controls.word("drone-pickup")).toBe("]");
});
