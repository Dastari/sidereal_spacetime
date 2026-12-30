/** What only the interface itself needs to remember, in this browser. */
import { logicalUiScale } from "@sidereal/ui/theme";

const SCALE = "sidereal.interface-size",
  FLOOR_DIRECTIONS = "sidereal.floor-directions",
  LABELS = "sidereal.loot-labels",
  MOTION = "sidereal.reduced-motion";
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage is blocked: the choice still holds until the page closes.
  }
}
export const savedScale = () => {
  const value = Number(read(SCALE));
  return value > 0 ? logicalUiScale(value) : 1;
};
/** Returns the size that is really used. */
export function saveScale(value: number) {
  const scale = logicalUiScale(value);
  write(SCALE, String(scale));
  return scale;
}
export const savedFloorDirections = () => read(FLOOR_DIRECTIONS) === "on";
export const saveFloorDirections = (on: boolean) =>
  write(FLOOR_DIRECTIONS, on ? "on" : "off");
export const savedLabels = () => read(LABELS) !== "off";
export const saveLabels = (on: boolean) => write(LABELS, on ? "on" : "off");
/** Whether the interface stands still: what the player chose, or what the device asks for. */
export const lessMotion = () => {
  const own = read(MOTION);
  return own
    ? own === "on"
    : (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
        false);
};
export const saveLessMotion = (on: boolean) => write(MOTION, on ? "on" : "off");
