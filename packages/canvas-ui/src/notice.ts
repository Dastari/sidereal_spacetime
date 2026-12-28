import { entryScale } from "./entry-layout";
import { type BannerProps, drawBanner } from "./kit/overlays/toast";
import { CanvasUI } from "./toolkit";

const WIDTH = 460,
  MARGIN = 6;

let page: BannerProps | undefined,
  held = false;
const followers = new Set<() => void>();
const tell = () => followers.forEach((changed) => changed());
/** The message of the page, for a game that has a place of its own for it. */
export const pageNotice = () => page;
/** The game shows it among its own words, so it needs no canvas over the game. */
export const holdPageNotice = (on: boolean) => void (held = on);
export function followPageNotice(changed: () => void) {
  followers.add(changed);
  return () => {
    followers.delete(changed);
    held = false;
  };
}

/**
 * One message at the top of the page, over every screen of the game. It covers
 * only its own area, leaves the keyboard to the game, and gives it back when a
 * press on the message took it.
 */
export function mountNotice(notice: BannerProps) {
  const canvas = document.createElement("canvas");
  let placed = "";
  // Below the name of the game and the bars of the HUD where there is no room beside them.
  const place = (height: number) => {
    const scale = Math.max(1, entryScale(innerWidth, innerHeight)),
      top = innerWidth < 1000 ? 56 : 8;
    const style = `position:fixed;top:${top}px;left:50%;transform:translateX(-50%);z-index:9500;display:block;touch-action:none;width:${Math.min(innerWidth - 12, Math.round((WIDTH + MARGIN * 2) * scale))}px;height:${Math.ceil(height * scale)}px`;
    if (style !== placed) canvas.style.cssText = placed = style;
    return scale;
  };
  let height = 80,
    before: HTMLElement | undefined;
  place(height);
  canvas.tabIndex = 0;
  canvas.addEventListener("focus", (event) => {
    const from = event.relatedTarget as HTMLElement | null;
    if (from && from !== canvas) before = from;
  });
  document.body.appendChild(canvas);
  const ui = new CanvasUI(canvas, undefined, {
    label: `${notice.title}. ${notice.text ?? ""}`,
    scopedInput: true,
  });
  ui.modal = true;
  page = notice;
  tell();
  ui.frameRevision = () => {
    ui.scale = place(height);
    const shown = held && page === notice ? "hidden" : "visible";
    if (canvas.style.visibility !== shown) canvas.style.visibility = shown;
    return "";
  };
  ui.draw = () => {
    const used =
      drawBanner(
        ui,
        "notice",
        { x: MARGIN, y: MARGIN, w: ui.width - MARGIN * 2, h: 0 },
        notice,
      ) +
      MARGIN * 2;
    if (used === height) return;
    height = used;
    ui.invalidate();
  };
  ui.invalidate();
  let disposed = false;
  return {
    canvas,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (page === notice) page = undefined;
      tell();
      const focused = document.activeElement === canvas;
      ui.dispose();
      canvas.remove();
      if (focused && before?.isConnected) before.focus();
    },
  };
}
