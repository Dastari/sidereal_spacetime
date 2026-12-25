/** A pointer for the controller, for the places where a player points into the
 * room: setting down a crate, laying a belt, building a ship. The right stick
 * moves it and the trigger presses. Everything that listens for a mouse hears it. */
import { uiTheme } from "@sidereal/ui/theme";
import { alpha } from "../kit/display/text";
import { palette, type CanvasUI } from "../toolkit";
import { stickVector } from "./controls";

const A = 0,
  B = 1,
  X = 2,
  Y = 3,
  LB = 4,
  LT = 6,
  RT = 7,
  R3 = 11,
  LEFT = 14,
  RIGHT = 15;
/** What a button types, alone and while LB is held in a place that is edited. */
const TYPES: Readonly<Record<number, string>> = {
  [X]: "KeyR",
  [Y]: "KeyF",
  [R3]: "KeyX",
};
const EDITS: Readonly<Record<number, string>> = {
  [X]: "Delete",
  [Y]: "KeyM",
  [LEFT]: "Ctrl+KeyZ",
  [RIGHT]: "Ctrl+Shift+KeyZ",
};
/** Pixels in one second, and wheel steps. */
const SPEED = 900,
  ZOOM = 700;
/** A press that moved less is a tap. */
const TAP_PX = 14;
const DIRECTIONS = [
  ["KeyA", 0, -1],
  ["KeyD", 0, 1],
  ["KeyW", 1, -1],
  ["KeyS", 1, 1],
] as const;
type Pad = {
  readonly axes: readonly number[];
  readonly buttons: readonly {
    readonly pressed: boolean;
    readonly value?: number;
  }[];
};

export function createPadPointer(
  ui: Pick<CanvasUI, "canvas" | "ctx" | "scale" | "invalidate">,
  deadZone: () => number = () => 0.22,
  /** Parts can be moved and taken out here, and steps undone. */
  edits: () => boolean = () => false,
  /** The press that is down draws from one place to another, as with a belt. */
  draws: () => boolean = () => false,
) {
  const { canvas } = ui;
  let at: { x: number; y: number } | undefined;
  /** The D-pad puts the pointer away. */
  let shown = false;
  let button: 0 | 2 | undefined;
  let readAt: number | undefined;
  const keys = new Set<string>();
  /** A tap began a line. It stays in the hand, with no button held, until the
   * next press puts it down or B ends it. */
  let line: "begun" | "open" | "closing" | undefined;
  let from = { x: 0, y: 0 };
  /** The left stick drew the line: it moves nobody until it is let go. */
  let resting = false;
  /** B ended a line and is still down, or the button that drew it. */
  let ended = false;
  /** What each held button types. Chosen when it goes down, so that LB pressed
   * or let go later does not turn one thing into another. */
  const typed = new Map<number, string>();
  /** Held since before this place was opened. */
  let armed = false;

  const point = () => {
    const r = canvas.getBoundingClientRect();
    at ??= { x: r.width / 2, y: r.height / 2 };
    return { clientX: r.left + at.x, clientY: r.top + at.y };
  };
  const send = (
    type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  ) =>
    canvas.dispatchEvent(
      new PointerEvent(type, {
        ...point(),
        // The mouse is the one pointer every browser lets a page capture.
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        bubbles: true,
        cancelable: true,
        button: type === "pointermove" ? -1 : (button ?? 0),
        buttons:
          type === "pointerup" ||
          type === "pointercancel" ||
          button === undefined
            ? 0
            : button
              ? 2
              : 1,
      }),
    );
  const key = (type: "keydown" | "keyup", stroke: string) => {
    const code = stroke.split("+").at(-1)!;
    canvas.dispatchEvent(
      new KeyboardEvent(type, {
        code,
        key: code.startsWith("Key") ? code.slice(3).toLowerCase() : code,
        ctrlKey: stroke.includes("Ctrl+"),
        shiftKey: stroke.includes("Shift+"),
        bubbles: true,
        cancelable: true,
      }),
    );
  };
  const lift = (type: "pointerup" | "pointercancel" = "pointerup") => {
    if (button === undefined) return;
    send(type);
    button = line = undefined;
  };
  const leave = () => {
    // Nobody put the line down.
    lift(line ? "pointercancel" : "pointerup");
    for (const code of keys) key("keyup", code);
    keys.clear();
    typed.clear();
    if (shown) ui.invalidate();
    shown = armed = resting = ended = false;
    readAt = undefined;
  };
  return {
    /** Returns what is left for the windows. */
    read(pad: Pad, now = performance.now()): Pad {
      const dt = Math.min(0.05, (now - (readAt ?? now)) / 1000);
      readAt = now;
      const down = (i: number) =>
        !!pad.buttons[i]?.pressed || (pad.buttons[i]?.value ?? 0) > 0.35;
      const used = new Set([X, Y, LB, LT, RT, R3]);
      if (!armed) armed = ![A, X, Y, LB, LT, RT].some(down);
      for (const i of [X, Y, R3, LEFT, RIGHT])
        if (!down(i)) typed.delete(i);
        else if (armed && !typed.has(i))
          typed.set(
            i,
            (down(LB) && edits() ? EDITS[i] : undefined) ?? TYPES[i] ?? "",
          );
      for (const i of [LEFT, RIGHT]) if (typed.get(i)) used.add(i);
      if ([12, 13, LEFT, RIGHT].some((i) => down(i) && !used.has(i)) && shown) {
        // Nobody put an open line down.
        lift(line ? "pointercancel" : "pointerup");
        shown = false;
        ui.invalidate();
      }
      let stick = stickVector(pad.axes[2] ?? 0, pad.axes[3] ?? 0, deadZone());
      const left = stickVector(pad.axes[0] ?? 0, pad.axes[1] ?? 0, deadZone());
      // Something else ended the line, a mouse or a door. Nothing is held then.
      if (line === "open" && !draws()) button = line = undefined;
      const drawing = button === 0 && draws();
      if (drawing) {
        // B belongs to the line and not to the window.
        used.add(B);
        if (left.x || left.y) {
          resting = true;
          // Slower than the right stick: the end goes from field to field.
          if (!stick.x && !stick.y && !down(LB))
            stick = { x: left.x * 0.6, y: left.y * 0.6 };
        }
      } else if (!left.x && !left.y) resting = false;
      if (down(LB)) {
        if (stick.y)
          canvas.dispatchEvent(
            new WheelEvent("wheel", {
              ...point(),
              deltaY: stick.y * ZOOM * dt,
              bubbles: true,
              cancelable: true,
            }),
          );
      } else if (stick.x || stick.y) {
        const r = canvas.getBoundingClientRect();
        point();
        // Slow near the middle, for small things.
        const speed = SPEED * Math.hypot(stick.x, stick.y) * dt;
        const clamp = (v: number, high: number) =>
          Math.min(high - 1, Math.max(0, v));
        at = {
          x: clamp(at!.x + stick.x * speed, r.width),
          y: clamp(at!.y + stick.y * speed, r.height),
        };
        shown = true;
        send("pointermove");
        ui.invalidate();
      }
      const press = down(RT) || (shown && down(A));
      if (drawing && down(B)) {
        lift("pointercancel");
        ended = true;
        ui.invalidate();
      }
      if (!down(B) && !press) ended = false;
      // Let go where it began: the line stays in the hand. Let go elsewhere: it
      // was drawn like with a mouse.
      if (line === "begun" && !press && at)
        line =
          Math.hypot(at.x - from.x, at.y - from.y) < TAP_PX
            ? "open"
            : undefined;
      else if (line === "open" && press) line = "closing";
      else if (line === "closing" && !press) line = undefined;
      const wanted =
        !armed || ended
          ? undefined
          : press || line
            ? 0
            : down(LT)
              ? 2
              : undefined;
      if (wanted !== button) {
        lift();
        if (wanted !== undefined) {
          shown = true;
          send("pointermove");
          button = wanted;
          send("pointerdown");
          // Known only now: the press may have met a button of a window.
          if (wanted === 0 && draws()) {
            line = "begun";
            from = { ...at! };
          }
        }
        ui.invalidate();
      }
      const [lx = 0, ly = 0] = pad.axes;
      const held = new Set<string>();
      if (!resting && !(button === 0 && draws()))
        for (const [code, axis, way] of DIRECTIONS)
          if ((axis ? ly : lx) * way > 0.5) held.add(code);
      for (const code of typed.values()) if (code) held.add(code);
      for (const code of [...keys])
        if (!held.has(code)) {
          keys.delete(code);
          key("keyup", code);
        }
      for (const code of held)
        if (!keys.has(code)) {
          keys.add(code);
          key("keydown", code);
        }
      if (shown) used.add(A);
      if (ended) used.add(B);
      return {
        axes: [],
        buttons: pad.buttons.map((b, i) =>
          used.has(i) ? { pressed: false } : b,
        ),
      };
    },
    leave,
    draw() {
      if (!shown || !at) return;
      const c = ui.ctx;
      const x = at.x / ui.scale,
        y = at.y / ui.scale;
      c.save();
      c.beginPath();
      c.arc(x, y, button === undefined ? 11 : 8, 0, Math.PI * 2);
      c.strokeStyle = alpha(uiTheme.surface.inset, 0.8);
      c.lineWidth = 5;
      c.stroke();
      c.strokeStyle = palette.blue;
      c.lineWidth = 2.5;
      c.stroke();
      c.beginPath();
      c.arc(x, y, 2, 0, Math.PI * 2);
      c.fillStyle = palette.text;
      c.fill();
      c.restore();
    },
  };
}
