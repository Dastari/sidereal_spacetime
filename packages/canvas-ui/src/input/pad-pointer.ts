/** A pointer for the controller, for the places where a player points into the
 * room: setting down a crate, laying a belt, building a ship. The right stick
 * moves it and the trigger presses. Everything that listens for a mouse hears it. */
import { uiTheme } from "@sidereal/ui/theme";
import { alpha } from "../kit/display/text";
import { palette, type CanvasUI } from "../toolkit";
import { stickVector } from "./controls";

const A = 0,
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
) {
  const { canvas } = ui;
  let at: { x: number; y: number } | undefined;
  /** The D-pad puts the pointer away. */
  let shown = false;
  let button: 0 | 2 | undefined;
  let readAt: number | undefined;
  const keys = new Set<string>();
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
  const send = (type: "pointerdown" | "pointermove" | "pointerup") =>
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
          type === "pointerup" || button === undefined ? 0 : button ? 2 : 1,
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
  const lift = () => {
    if (button === undefined) return;
    send("pointerup");
    button = undefined;
  };
  const leave = () => {
    lift();
    for (const code of keys) key("keyup", code);
    keys.clear();
    typed.clear();
    if (shown) ui.invalidate();
    shown = armed = false;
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
        lift();
        shown = false;
        ui.invalidate();
      }
      const stick = stickVector(pad.axes[2] ?? 0, pad.axes[3] ?? 0, deadZone());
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
      const wanted = !armed
        ? undefined
        : down(RT) || (shown && down(A))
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
        }
        ui.invalidate();
      }
      const [lx = 0, ly = 0] = pad.axes;
      const held = new Set<string>();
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
