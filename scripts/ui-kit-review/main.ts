/** Review host for the canvas component kit. No connection or authority.
 *
 *   npx vite --config scripts/ui-kit-review/vite.config.ts --port 5480
 *   /scripts/ui-kit-review/index.html?page=forms/text
 *
 * `window.kit` exposes the CanvasUI and page list for scripted checks. */
import { mountKitGallery } from "../../packages/canvas-ui/src/kit/gallery";

const url = new URL(location.href);
const canvas = document.querySelector("canvas")!;
const kit = mountKitGallery(canvas, () => {}, {
  initial: url.searchParams.get("page") ?? undefined,
  reducedMotion: url.searchParams.has("still") ? () => true : undefined,
  onPage: (path) => {
    url.searchParams.set("page", path);
    history.replaceState(null, "", url);
  },
});
Object.assign(window, { kit });

/** Scripted input goes through the real canvas listeners. */
const settle = () => new Promise((done) => setTimeout(done, 90));
Object.assign(window, {
  async press(name: string, options: { button?: number; at?: number } = {}) {
    const hit = [...kit.ui.hits]
      .reverse()
      .find((h) => h.id === name || h.label === name);
    if (!hit) throw new Error(`No control named ${name}`);
    const { x, y, w, h } = hit.rect;
    const init = {
      clientX: x + w * (options.at ?? 0.5),
      clientY: y + h / 2,
      button: options.button ?? 0,
      pointerId: 1,
      pointerType: "mouse",
      bubbles: true,
      cancelable: true,
    };
    // Synthetic pointers cannot be captured by the browser.
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    for (const type of ["pointermove", "pointerdown", "pointerup"])
      canvas.dispatchEvent(new PointerEvent(type, init));
    await settle();
  },
  async keys(...names: string[]) {
    for (const key of names) {
      // A focused text field keeps browser focus on its hidden text element.
      (document.activeElement ?? window).dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          code: key === " " ? "Space" : key.length === 1 ? "" : key,
          bubbles: true,
          cancelable: true,
        }),
      );
      await settle();
    }
  },
});
