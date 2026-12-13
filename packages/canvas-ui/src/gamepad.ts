/** Standard controller mapping. Never dispatch synthetic input to the world.
 * Directions navigate spatial grids, adjust sliders/choices or follow Tab order. */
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
export function controllerCommand(pad: Pick<Gamepad, "buttons" | "axes">) {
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
  if (
    control === "popup" ||
    (control === "choice" && (command === "up" || command === "down"))
  )
    return { code: previous ? "ArrowUp" : "ArrowDown" };
  if (control === "slider" && (command === "left" || command === "right"))
    return { code: previous ? "ArrowLeft" : "ArrowRight" };
  return { code: "Tab", shiftKey: previous && focused };
}

/** One tick per visible frame while connected. Read controllers exposed before
 * this canvas mounted too, e.g. after switching from the entry canvas. */
export function createPadInput(send: (command: PadCommand) => void) {
  let listening = true;
  let held: PadCommand | undefined,
    repeatAt = 0;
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
        return;
      }
      const command = controllerCommand(pad);
      const initial = command !== held;
      held = command;
      if (
        !command ||
        document.hidden ||
        (document.hasFocus && !document.hasFocus())
      )
        return;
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
