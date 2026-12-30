/** Turns keys, controller buttons, sticks and fingers into player actions.
 * It sends nothing to the server: whoever listens decides what an action does. */
import { hintLabel, type InputHint } from "../kit/display/input-hint";
import { actionRow, type ActionId, type Situation } from "./actions";
import type { CanvasUI } from "../toolkit";
import { createBindings, type Bindings, type InputDevice } from "./bindings";

export interface Vector {
  readonly x: number;
  readonly y: number;
}
export interface ActionPress {
  readonly id: ActionId;
  readonly down: boolean;
  /** The keyboard repeats a held key. */
  readonly repeat: boolean;
  readonly source: InputDevice;
  /** Lost focus, controller or touch capture. Never a deliberate release. */
  readonly cancelled?: boolean;
  /** A stick left its rest position in this direction. `move` has the amount. */
  readonly stick?: true;
}
export interface ControlListener {
  /** Alt changed while a helm direction key was held. */
  readonly steeringChanged?: () => void;
  /** Return true when the press did something. */
  readonly press?: (press: ActionPress) => boolean | void;
  /** Where the weapon should point: a screen direction, y down, length 0 to 1. */
  readonly aim?: (direction: Vector) => void;
  /** Turn the view by so many pixels, and zoom like a wheel. */
  readonly turn?: (pixels: number, wheel: number) => void;
}

/** A stick without its rest zone. Full deflection still gives 1. */
export function stickVector(x: number, y: number, deadZone: number): Vector {
  const length = Math.hypot(x, y);
  if (!Number.isFinite(length) || length <= deadZone) return REST;
  const out = Math.min(1, (length - deadZone) / (0.95 - deadZone));
  return { x: (x / length) * out, y: (y / length) * out };
}
const REST: Vector = { x: 0, y: 0 };
const TURNS = 48,
  LEVELS = 5;
/** A trembling thumb must not send a new command every frame. */
export function steadyVector({ x, y }: Vector): Vector {
  const level = Math.ceil(Math.hypot(x, y) * LEVELS - 0.25) / LEVELS;
  if (!(level > 0)) return REST;
  const step = (Math.PI * 2) / TURNS;
  const angle = Math.round(Math.atan2(y, x) / step) * step;
  const tidy = (v: number) => Math.round(v * level * 1000) / 1000 || 0;
  return { x: tidy(Math.cos(angle)), y: tidy(Math.sin(angle)) };
}

type Pad = Pick<Gamepad, "axes"> & {
  readonly buttons: readonly { readonly pressed: boolean; value?: number }[];
};
const LAYER = 4;
/** Pixels of view turn, and wheel steps, for a full stick in one second. */
const TURN_RATE = 620,
  ZOOM_RATE = 900;

/** The keyboard help in Settings and the helm uses the same live bindings. */
export function helmSteeringHelp(hints: CanvasUI["actionHints"]) {
  const left = hints?.("left")[0];
  const right = hints?.("right")[0];
  if (typeof left !== "string" || typeof right !== "string") return "";
  const a = hintLabel(left),
    d = hintLabel(right);
  return `Use ${a} or ${d} to turn. Alt+${a} and Alt+${d} strafe without turning.`;
}

export function createPlayerControls(
  bindings: Bindings = createBindings(),
  now: () => number = () => performance.now(),
) {
  const listeners = new Set<ControlListener>();
  const alt = new Set<string>();
  const held = new Map<string, readonly ActionId[]>();
  // Until the first press: what the device says of itself.
  let device: InputDevice = globalThis.matchMedia?.("(pointer: coarse)").matches
    ? "touch"
    : "keyboard";
  const deviceListeners = new Set<(device: InputDevice) => void>();
  /** A stick is hard to hold down and push. Its sprint stays on until the stick
   * rests or is pressed again. */
  let sprinting = false;
  const endSprint = () => {
    if (!sprinting) return;
    sprinting = false;
    end("gamepad", "gamepad:sprint");
  };
  let moves: Record<"gamepad" | "touch", Vector> = {
    gamepad: REST,
    touch: REST,
  };
  let aimAt: Vector | undefined;
  /** Until the stick rests once, it still means what it meant before. */
  const ignoreMove = { gamepad: false, touch: false };
  const ignored = new Set<number>();
  const releasedUntilPress = new Set<string>();
  let polledAt: number | undefined;
  let resumePad = false;

  const use = (next: InputDevice) => {
    if (device === next) return;
    device = next;
    aimAt = undefined;
    for (const run of deviceListeners) run(next);
  };
  const emit = (press: ActionPress) => {
    if (press.down && !press.repeat) api.pressed(press.id);
    // A key went through the interface before it came here.
    if (
      press.down &&
      !press.stick &&
      press.source !== "keyboard" &&
      api.toInterface(press)
    )
      return true;
    let used = false;
    for (const listener of [...listeners])
      if (listener.press?.(press)) {
        used = true;
        break;
      }
    return used;
  };
  const begin = (
    source: InputDevice,
    code: string,
    ids: readonly ActionId[],
  ) => {
    if (held.has(code)) return false;
    held.set(code, ids);
    let used = false;
    for (const id of ids)
      used = emit({ id, down: true, repeat: false, source }) || used;
    return used;
  };
  const end = (source: InputDevice, code: string, cancelled = false) => {
    const ids = held.get(code);
    if (!ids) return;
    held.delete(code);
    for (const id of ids)
      emit({ id, down: false, repeat: false, source, cancelled });
  };
  const setMove = (source: "gamepad" | "touch", vector: Vector) => {
    const next = steadyVector(vector);
    const resting = !next.x && !next.y;
    if (resting && source === "gamepad") endSprint();
    if (ignoreMove[source]) {
      if (resting) ignoreMove[source] = false;
      moves = { ...moves, [source]: REST };
      return;
    }
    const before = moves[source];
    if (before.x === next.x && before.y === next.y) return;
    moves = { ...moves, [source]: next };
    // Pressing a stick means the same as pressing a key: getting up, and
    // taking over from the autopilot.
    const direction = (v: Vector): ActionId =>
      Math.abs(v.x) > Math.abs(v.y)
        ? v.x > 0
          ? "right"
          : "left"
        : v.y > 0
          ? "back"
          : "forward";
    if (!before.x && !before.y)
      emit({
        id: direction(next),
        down: true,
        repeat: false,
        source,
        stick: true,
      });
    else if (resting)
      emit({
        id: direction(before),
        down: false,
        repeat: false,
        source,
        stick: true,
      });
  };
  const releaseAll = (source: "gamepad" | "touch") => {
    if (source === "gamepad") endSprint();
    for (const code of [...held.keys()])
      if (code.startsWith(source)) end(source, code, true);
    setMove(source, REST);
  };

  const api = {
    bindings,
    /** Set by the interface, which knows where the player is. */
    situation: (() => "foot") as () => Situation,
    /** The interface is asked first. True when it used the action. */
    toInterface: (() => false) as (press: ActionPress) => boolean,
    /** Every press that begins, whoever answers it. */
    pressed: (() => {}) as (id: ActionId) => void,
    /** Whether the right stick points a weapon. Otherwise it turns the view. */
    aiming: (() => false) as () => boolean,
    get device() {
      return device;
    },
    use,
    onDevice(run: (device: InputDevice) => void) {
      deviceListeners.add(run);
      return () => void deviceListeners.delete(run);
    },
    subscribe(listener: ControlListener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** A stick or a thumb points the weapon now, so the pointer is where it aims. */
    get aimed() {
      return api.aiming() && !!aimAt;
    },
    /** The stick or the thumb, x right and y down. Keys are not in it. */
    get move(): Vector {
      const { gamepad, touch } = moves;
      return touch.x || touch.y ? touch : gamepad;
    },
    /** A stick that is already pushed no longer counts until it rests. */
    ignoreHeldMove() {
      for (const source of ["gamepad", "touch"] as const)
        if (moves[source].x || moves[source].y) ignoreMove[source] = true;
      moves = { gamepad: REST, touch: REST };
    },
    // An Alt press swallowed by a text field or lost on blur must not make
    // the next direction turn the ship instead of strafing.
    get altHeld() {
      return alt.size > 0;
    },
    get strafing() {
      return (
        alt.size > 0 &&
        api.situation() === "helm" &&
        [...held].some(
          ([code, ids]) =>
            code.startsWith("key:") &&
            (ids.includes("left") || ids.includes("right")),
        )
      );
    },
    isHeld: (id: ActionId) =>
      [...held.values()].some((ids) => ids.includes(id)),
    /** `own` is false for a key that a controller stands in for. */
    keyDown(code: string, repeat: boolean, own = true) {
      if (own) use("keyboard");
      if (repeat && releasedUntilPress.has(code)) return false;
      releasedUntilPress.delete(code);
      if (!repeat && (code === "AltLeft" || code === "AltRight")) {
        const before = api.strafing;
        alt.add(code);
        if (!before && api.strafing)
          for (const listener of listeners) listener.steeringChanged?.();
      }
      if (repeat) {
        // A key held through a window that has closed counts from here on.
        const ids =
          held.get("key:" + code) ?? bindings.forKey(code, api.situation());
        if (ids.length) held.set("key:" + code, ids);
        let used = false;
        for (const id of ids)
          used =
            emit({ id, down: true, repeat: true, source: "keyboard" }) || used;
        return used;
      }
      // A key whose release got lost starts again.
      held.delete("key:" + code);
      const ids = bindings.forKey(code, api.situation());
      return ids.length > 0 && begin("keyboard", "key:" + code, ids);
    },
    keyUp(code: string) {
      const before = api.strafing;
      if (alt.delete(code) && before && !api.strafing)
        for (const listener of listeners) listener.steeringChanged?.();
      releasedUntilPress.delete(code);
      end("keyboard", "key:" + code);
    },
    /** A captured pointer gesture took this key. Ignore repeats until a fresh press. */
    releaseForGesture(code: string) {
      releasedUntilPress.add(code);
      end("keyboard", "key:" + code);
    },
    /** A held walk key must not resume on auto-repeat after closing the field. */
    releaseForText() {
      api.ignoreHeldMove();
      api.blur();
    },
    /** Lost window focus: nothing is held any more. */
    blur() {
      alt.clear();
      // A hidden page may not poll again until focus returns. The first
      // snapshot then belongs to the old window, just like leavePad.
      if (polledAt !== undefined) resumePad = true;
      // The OS can resume auto-repeat without sending us the missing keyup.
      for (const code of held.keys())
        if (code.startsWith("key:")) releasedUntilPress.add(code.slice(4));
      for (const code of [...held.keys()])
        end(
          code.startsWith("key:")
            ? "keyboard"
            : code.startsWith("touch:")
              ? "touch"
              : "gamepad",
          code,
          true,
        );
      sprinting = false;
      moves = { gamepad: REST, touch: REST };
      polledAt = undefined;
    },
    /** One reading of the controller while the game world has it. */
    readPad(pad: Pad) {
      if (resumePad) {
        resumePad = false;
        api.leavePad(pad);
      }
      const time = now();
      const dt = Math.min(0.1, (time - (polledAt ?? time)) / 1000);
      polledAt = time;
      const { settings } = bindings;
      const down = (i: number) =>
        !!pad.buttons[i]?.pressed || (pad.buttons[i]?.value ?? 0) > 0.35;
      const layer = down(LAYER);
      pad.buttons.forEach((_, i) => {
        const code = "gamepad:" + i;
        if (!down(i)) {
          ignored.delete(i);
          end("gamepad", code);
        } else if (i !== LAYER && !ignored.has(i) && !held.has(code)) {
          use("gamepad");
          const ids = bindings.forPad(i, layer, api.situation());
          begin(
            "gamepad",
            code,
            ids.filter((id) => id !== "sprint"),
          );
          if (ids.includes("sprint")) {
            if (sprinting) endSprint();
            else {
              sprinting = true;
              begin("gamepad", "gamepad:sprint", ["sprint"]);
            }
          }
        }
      });
      const [lx = 0, ly = 0, rx = 0, ry = 0] = pad.axes;
      const [walk, look] = settings.swapSticks
        ? [
            [rx, ry],
            [lx, ly],
          ]
        : [
            [lx, ly],
            [rx, ry],
          ];
      const move = stickVector(walk[0], walk[1], settings.moveDeadZone);
      const right = stickVector(look[0], look[1], settings.aimDeadZone);
      if (move.x || move.y || right.x || right.y) use("gamepad");
      setMove("gamepad", move);
      const turning = right.x !== 0 || right.y !== 0;
      if (layer) {
        if (right.y) api.turn(0, right.y * ZOOM_RATE * dt);
      } else if (api.aiming() && !api.isHeld("look")) {
        if (turning) aimAt = right;
      } else if (turning)
        api.turn(
          // Mostly sideways turns, mostly up or down zooms. Never both.
          Math.abs(right.x) >= Math.abs(right.y)
            ? right.x * TURN_RATE * settings.turnSpeed * dt
            : 0,
          Math.abs(right.y) > Math.abs(right.x) ? right.y * ZOOM_RATE * dt : 0,
        );
      if (device === "gamepad") api.holdAim();
    },
    /** The interface or nobody has the controller. A button that is still down
     * must be let go before it means something in the world again. */
    leavePad(pad?: Pad) {
      ignored.clear();
      pad?.buttons.forEach((b, i) => {
        if (b.pressed || (b.value ?? 0) > 0.35) ignored.add(i);
      });
      releaseAll("gamepad");
      const [x = 0, y = 0, z = 0, w = 0] = pad?.axes ?? [];
      const { swapSticks, moveDeadZone } = bindings.settings;
      ignoreMove.gamepad =
        (swapSticks ? Math.hypot(z, w) : Math.hypot(x, y)) > moveDeadZone;
      polledAt = undefined;
    },
    /** Point the weapon again from where the body is now. */
    holdAim() {
      if (!api.aiming()) return;
      const { x, y } = api.move;
      const direction = aimAt ?? (x || y ? { x, y } : undefined);
      if (!direction) return;
      for (const listener of listeners) listener.aim?.(direction);
    },
    turn(pixels: number, wheel: number) {
      if (!pixels && !wheel) return;
      for (const listener of listeners) listener.turn?.(pixels, wheel);
    },
    touchDown(id: ActionId) {
      use("touch");
      return begin("touch", "touch:" + id, [id]);
    },
    touchUp(id: ActionId, cancelled = false) {
      // Without a thumb that aims, the weapon follows the way one walks.
      if (id === "fire") aimAt = undefined;
      end("touch", "touch:" + id, cancelled);
    },
    touchMove(vector: Vector) {
      use("touch");
      setMove("touch", vector);
      if (vector.x || vector.y) api.holdAim();
    },
    touchAim(vector: Vector) {
      use("touch");
      if (vector.x || vector.y) aimAt = vector;
      api.holdAim();
    },
    leaveTouch: () => releaseAll("touch"),
    hints: (id: ActionId): readonly InputHint[] =>
      bindings.hints(id, device, api.situation()),
    /** The key or button in words, for a sentence. The name of the action on a
     * touch screen, where the button carries it. */
    word(id: ActionId) {
      const hints = api.hints(id);
      return hints.length
        ? hints.map(hintLabel).join(" + ")
        : actionRow(id).label;
    },
  };
  return api;
}
export type PlayerControls = ReturnType<typeof createPlayerControls>;

/** Listen to the keyboard. The interface sees each key first and stops the ones
 * it uses. */
export function listenToKeyboard(
  controls: PlayerControls,
  ignore: (event: KeyboardEvent) => boolean,
) {
  const down = (e: KeyboardEvent) => {
    if (ignore(e)) return;
    // Only the helm takes Alt with a bound steering key. Unbound
    // navigation shortcuts and pointer gestures remain available.
    if (!/^(Control|Alt)/.test(e.code)) {
      if (e.ctrlKey || e.metaKey) return;
      if (
        e.altKey &&
        !(
          controls.altHeld &&
          controls.situation() === "helm" &&
          controls.bindings
            .forKey(e.code, "helm")
            .some((id) => id === "left" || id === "right")
        )
      )
        return;
    }
    if (controls.keyDown(e.code, e.repeat, e.isTrusted)) e.preventDefault();
  };
  const up = (e: KeyboardEvent) => controls.keyUp(e.code);
  const mouse = (e: PointerEvent) => {
    // A controller moves a pointer too, where a player builds.
    if (e.pointerType === "touch" || !e.isTrusted) return;
    if (e.type === "pointerdown" || Math.hypot(e.movementX, e.movementY) > 3)
      controls.use("keyboard");
  };
  const blur = () => controls.blur();
  window.addEventListener("keydown", down);
  window.addEventListener("keyup", up);
  window.addEventListener("pointermove", mouse, true);
  window.addEventListener("pointerdown", mouse, true);
  window.addEventListener("blur", blur);
  return () => {
    window.removeEventListener("keydown", down);
    window.removeEventListener("keyup", up);
    window.removeEventListener("pointermove", mouse, true);
    window.removeEventListener("pointerdown", mouse, true);
    window.removeEventListener("blur", blur);
  };
}

/** Give an interface the hints of these controls, and the world the controller
 * while no window is open. Returns the way to let go again. */
export function connectControls(
  ui: CanvasUI,
  controls: PlayerControls,
  worldOwns: () => boolean,
) {
  const unheard = controls.onDevice((device) => {
    ui.inputModality =
      device === "gamepad"
        ? "gamepad"
        : device === "touch"
          ? "pointer"
          : "keyboard";
    ui.invalidate();
  });
  const deaf = controls.bindings.subscribe(() => ui.invalidate());
  ui.actionHints = (id) => controls.hints(id);
  ui.padWorld = {
    owns: worldOwns,
    read: (pad) => controls.readPad(pad),
    leave: (pad) => controls.leavePad(pad),
  };
  return () => {
    deaf();
    unheard();
  };
}
