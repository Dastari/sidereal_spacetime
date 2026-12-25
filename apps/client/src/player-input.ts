import {
  createBindings,
  createPlayerControls,
  listenToKeyboard,
} from "@sidereal/canvas-ui";
import { isEditableTarget } from "@sidereal/canvas-ui";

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
/** The keys of a suit in space, in the words of the device in use. */
export const evaHelp = () => {
  const { word } = playerControls;
  const walk =
    playerControls.device === "gamepad"
      ? "Left stick move"
      : playerControls.device === "touch"
        ? "Left thumb move"
        : `${word("forward")} ${word("left")} ${word("back")} ${word("right")} move`;
  return [
    walk,
    `${word("spin")} turn on the spot`,
    `${word("straighten")} north up`,
    `${word("stabilise")} stabilizer`,
    `${word("interact")} interact`,
    `${word("combat")} combat`,
  ].join(" · ");
};
