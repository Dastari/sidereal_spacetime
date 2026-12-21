import type { KitPage, KitPageFrame } from "../gallery-page";
import type { GlassMediaSource } from "../../glass-media";
import type { CanvasUI } from "../../toolkit";

/** Page whose drawing follows the gallery's reduced motion setting. */
export const page = (
  id: string,
  title: string,
  create: (ui: CanvasUI) => (frame: KitPageFrame) => number,
): KitPage => ({
  id,
  title,
  create: (ui) => {
    const draw = create(ui);
    return (frame) => {
      ui.reducedMotion = () => frame.reducedMotion;
      return draw(frame);
    };
  },
});

const cache = new Map<string, GlassMediaSource>();
/** Shipped crew equipment picture. The review server and the game serve these
 * from different roots, so try both before showing the error state. */
export function componentImage(ui: CanvasUI, name: string): GlassMediaSource {
  const known = cache.get(name);
  if (known) return known;
  if (typeof Image === "undefined") return { status: "empty" };
  const set = (source: GlassMediaSource) => {
    cache.set(name, source);
    ui.invalidate();
    return source;
  };
  const paths = [
    `/assets/runtime/crew/components/${name}.png`,
    `/assets/crew/components/${name}.png`,
  ];
  const image = new Image();
  image.onload = () =>
    set({ status: "ready", image, fit: "contain", alt: name });
  image.onerror = () => {
    const next = paths.shift();
    if (next) image.src = next;
    else set({ status: "error" });
  };
  image.src = paths.shift()!;
  return set({ status: "pending" });
}
