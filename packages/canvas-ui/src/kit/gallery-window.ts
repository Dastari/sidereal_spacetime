import type { CanvasUI } from "../toolkit";
import type { createKitGallery } from "./gallery";

/**
 * The gallery as a window of the game or the entry screen. Its pages are
 * downloaded and built when it opens: they are samples, not part of the game.
 */
export function createKitGalleryWindow(
  ui: CanvasUI,
  onClose: () => void,
  reducedMotion?: () => boolean,
) {
  let gallery: ReturnType<typeof createKitGallery> | undefined;
  let opening: Promise<void> | undefined;
  let motion = ui.reducedMotion;
  const close = () => {
    if (!gallery && !opening) return;
    opening = undefined;
    if (gallery) {
      gallery = undefined;
      // The gallery sets this for its samples; the game gets its own back.
      ui.reducedMotion = motion;
    }
    ui.focus = "";
    ui.keyboard = false;
    onClose();
    ui.invalidate();
  };
  return {
    isOpen: () => !!gallery || !!opening,
    /** Resolves when the gallery shows, or when it was closed before that. */
    open(): Promise<void> {
      if (gallery) return Promise.resolve();
      if (opening) return opening;
      const mine: Promise<void> = import("./gallery").then(
        ({ createKitGallery }) => {
          if (opening !== mine) return;
          opening = undefined;
          motion = ui.reducedMotion;
          gallery = createKitGallery(ui, close, { reducedMotion });
          ui.focus = "";
          ui.invalidate();
        },
        () => {
          if (opening === mine) close();
        },
      );
      return (opening = mine);
    },
    close,
    scroll: (delta: number, x?: number, y?: number) =>
      gallery?.scroll(delta, x, y) ?? false,
    draw() {
      gallery?.draw();
      return !!gallery;
    },
  };
}
