/** Standard controller mapping. Never dispatch synthetic input to the world.
 * Directions move to the control that lies that way, and adjust sliders and choices.
 * The bumpers follow Tab order. */
export type PadCommand =
  | "confirm"
  | "alternate"
  | "back"
  | "menu"
  | "next"
  | "previous"
  | "left"
  | "right"
  | "up"
  | "down"
  | "page-up"
  | "page-down";

const DIRECTIONAL: readonly PadCommand[] = [
  "left",
  "right",
  "up",
  "down",
  "page-up",
  "page-down",
];
const BUTTONS = [
  [1, "back"],
  [9, "menu"],
  [0, "confirm"],
  [2, "alternate"],
  [4, "previous"],
  [5, "next"],
  [12, "up"],
  [13, "down"],
  [14, "left"],
  [15, "right"],
  [6, "page-up"],
  [7, "page-down"],
] as const;
export function controllerCommand(pad: {
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean }[];
}) {
  for (const [index, command] of BUTTONS)
    if (pad.buttons[index]?.pressed) return command;
  const [x = 0, y = 0] = pad.axes;
  if (Math.max(Math.abs(x), Math.abs(y)) < 0.63) return;
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? "right" : "left";
  return y > 0 ? "down" : "up";
}

export function padKey(
  command: PadCommand,
  control: "popup" | "slider" | "choice" | "button" | "field" | "grid",
  focused: boolean,
) {
  if (command === "back" || command === "menu") return { code: "Escape" };
  if (command === "confirm") return { code: focused ? "Enter" : "Tab" };
  if (command === "alternate")
    return { code: control === "grid" ? "Space" : "" };
  if (control === "grid" && ["left", "right", "up", "down"].includes(command))
    return { code: "Arrow" + command[0].toUpperCase() + command.slice(1) };
  if (command === "page-up" || command === "page-down")
    return { code: command === "page-up" ? "PageUp" : "PageDown" };
  const previous =
    command === "up" || command === "left" || command === "previous";
  if (control === "popup") return { code: previous ? "ArrowUp" : "ArrowDown" };
  if (command === "next" || command === "previous" || !focused)
    return { code: "Tab", shiftKey: previous && focused };
  return { code: "Arrow" + command[0].toUpperCase() + command.slice(1) };
}
/** A press for this canvas only. It is never dispatched to the page. */
export const padEvent = (code: string, shiftKey = false) =>
  new KeyboardEvent("keydown", { key: code, code, shiftKey });

/** The game world, which has the controller while no window is open. */
export interface PadWorld {
  /** False while a window, a menu or a text field has it. */
  owns(): boolean;
  read(pad: Gamepad): void;
  /** Called while the world does not have it, with what is still held. */
  leave(pad?: Gamepad): void;
}

/** Takes what it needs and returns the rest of the reading. */
export interface PadScene {
  read(pad: Pick<Gamepad, "axes" | "buttons">): {
    readonly axes: readonly number[];
    readonly buttons: readonly { readonly pressed: boolean }[];
  };
  leave(): void;
}

/** One tick per visible frame while connected. Read controllers exposed before
 * this canvas mounted too, e.g. after switching from the entry canvas. */
export function createPadInput(
  send: (command: PadCommand) => void,
  options: {
    readonly world?: () => PadWorld | undefined;
    /** The right stick, in pixels. */
    readonly scroll?: (dy: number) => void;
    /** False while another canvas lies on top. */
    readonly enabled?: () => boolean;
    /** Points into the room while a player builds or places there. */
    readonly pointer?: () => PadScene | undefined;
    /** Runs at the start of a poll in which any button changed, before guards. */
    readonly onButtonChange?: () => void;
  } = {},
) {
  let listening = true;
  let held: PadCommand | undefined,
    lastButtons = "",
    repeatAt = 0,
    scrolledAt = 0,
    scene: PadScene | undefined;
  function available() {
    try {
      const pads =
        typeof navigator !== "undefined"
          ? navigator.getGamepads?.()
          : undefined;
      if (pads)
        for (const pad of pads)
          if (pad?.connected && pad.mapping === "standard") return pad;
    } catch {
      // An embedded browser may restrict the gamepad policy.
    }
  }
  const attach = () => {
    listening = true;
  };
  window.addEventListener("gamepadconnected", attach);
  return {
    poll() {
      if (!listening) return;
      const pad = available();
      if (!pad) {
        listening = false;
        held = undefined;
        lastButtons = "";
        scene?.leave();
        scene = undefined;
        options.world?.()?.leave();
        return;
      }
      const away =
        document.hidden ||
        (document.hasFocus && !document.hasFocus()) ||
        options.enabled?.() === false;
      const buttons = pad.buttons
        .map((b) => (b.pressed || b.value > 0.35 ? "1" : "0"))
        .join("");
      if (buttons !== lastButtons) {
        const hadBaseline = lastButtons !== "";
        lastButtons = buttons;
        if (!away && (hadBaseline || buttons.includes("1")))
          options.onButtonChange?.();
      }
      const pointer = away ? undefined : options.pointer?.();
      if (scene !== pointer) scene?.leave();
      scene = pointer;
      const command = controllerCommand(scene?.read(pad) ?? pad);
      const world = options.world?.();
      if (world && !away && world.owns()) {
        // Whatever is held now belongs to the world, also after a window opens.
        held = command;
        repeatAt = performance.now() + 390;
        world.read(pad);
        return;
      }
      world?.leave(pad);
      const tilt = pad.axes[3] ?? 0;
      const time = performance.now();
      if (!away && !scene && Math.abs(tilt) > 0.25)
        options.scroll?.(tilt * Math.min(50, time - scrolledAt) * 1.1);
      scrolledAt = time;
      const initial = command !== held;
      held = command;
      if (!command || away) return;
      const now = performance.now();
      if (!initial && (!DIRECTIONAL.includes(command) || now < repeatAt))
        return;
      repeatAt = now + (initial ? 390 : 130);
      send(command);
    },
    dispose() {
      window.removeEventListener("gamepadconnected", attach);
    },
  };
}
