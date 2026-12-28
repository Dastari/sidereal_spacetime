const KEY = "sidereal.windowColours";

/** Whether windows wear the colours of their ship or station. On until the player says
 * otherwise; kept in this browser. */
export function readWindowColours(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}
export function writeWindowColours(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // Storage is blocked: the choice still holds until the page closes.
  }
}
