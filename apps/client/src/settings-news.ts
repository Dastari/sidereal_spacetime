/** Tells a running game that settings were changed on a page before it. */
const news = new EventTarget();
export const settingsChanged = () => news.dispatchEvent(new Event("change"));
export function onSettingsChanged(run: () => void) {
  news.addEventListener("change", run);
  return () => news.removeEventListener("change", run);
}
