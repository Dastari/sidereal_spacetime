import {
  createBindings,
  createPlayerControls,
  listenToKeyboard,
} from "@sidereal/canvas-ui";
import { isEditableTarget } from "@sidereal/canvas-ui";
import { createFlightFocus } from "./flight-controls";

const deviceStorage = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined; // Blocked in this browser.
  }
};
/** One set of controls for the page. It outlives a reconnect and a new renderer. */
export const playerControls = createPlayerControls(
  createBindings(deviceStorage()),
);
export const listenForPlayer = () =>
  listenToKeyboard(playerControls, (event) => isEditableTarget(event.target));

/** Catch a window activation before either the canvas kit or the world can use
 * the same gesture. Keep the matching release out even after a long press. */
export function guardFlightReturn(flying: () => boolean) {
  const gate = createFlightFocus();
  let ignored: number | undefined;
  const blur = () => {
    if (flying()) gate.blur();
  };
  const focus = (event: FocusEvent) => gate.focus(event.timeStamp);
  const pointer = (event: PointerEvent) => {
    if (event.type === "pointerdown") {
      ignored = gate.consume(event.timeStamp) ? event.pointerId : undefined;
    }
    if (ignored !== event.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== "pointerdown") ignored = undefined;
  };
  const events = ["pointerdown", "pointerup", "pointercancel"] as const;
  window.addEventListener("blur", blur);
  window.addEventListener("focus", focus);
  for (const name of events) window.addEventListener(name, pointer, true);
  return () => {
    window.removeEventListener("blur", blur);
    window.removeEventListener("focus", focus);
    for (const name of events) window.removeEventListener(name, pointer, true);
  };
}

/** The keys of a suit in space, in the words of the device in use. */
export const evaHelp = (walking = false) => {
  const { word } = playerControls;
  const walk =
    playerControls.device === "gamepad"
      ? "Left stick move"
      : playerControls.device === "touch"
        ? "Left thumb move"
        : walking
          ? `${word("forward")} ${word("left")} ${word("back")} ${word("right")} move`
          : `${word("forward")} toward pointer · ${word("back")} away · ${word("left")}/${word("right")} strafe`;
  return [
    walk,
    `${word("spin")} turn on the spot`,
    `${word("straighten")} north up`,
    `${word("stabilise")} stabilizer`,
    `${word("interact")} interact`,
    `${word("combat")} combat`,
  ].join(" · ");
};
