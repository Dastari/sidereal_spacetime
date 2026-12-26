import { entryScale } from "./entry-layout";
import {
  alpha,
  colors,
  drawIcon,
  meter,
  prose,
  proseHeight,
  rowHeight,
  textWidth,
} from "./kit/overlays/parts";
import { popupPanel } from "./kit/overlays/place";
import type { Rect } from "./layout";
import { CanvasUI } from "./toolkit";

/** From here on the player may want to start again. */
const LONG_S = 20;

export type ConnectionLostState = {
  /** Whole seconds since the connection dropped. */
  seconds: number;
  /** A newer version is live. This page cannot go on with it. */
  update?: boolean;
  /** Nothing tries to connect any more. */
  stopped?: boolean;
};

export const outageTime = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export function connectionLostCopy(state: ConnectionLostState) {
  const time = outageTime(state.seconds);
  if (state.update)
    return {
      title: "The game was updated",
      status: `Connection lost ${time} ago`,
      text: "Load the page again to play the new version. Your character stays where it is.",
      reload: true,
    };
  if (state.stopped)
    return {
      title: "Connection lost",
      status: `Not connected for ${time}`,
      text: "The game cannot reconnect by itself. Load the page again to go on.",
      reload: true,
    };
  const long = state.seconds >= LONG_S;
  return {
    title: "Connection lost",
    status: `Reconnecting… ${time}`,
    text: long
      ? "This takes longer than usual. The game goes on by itself when the connection is back, or load the page again."
      : "Your controls are off. The game goes on by itself when the connection is back.",
    reload: long,
  };
}

/** Greys out `area` and says over it that the connection is gone, and for how long. */
export function drawConnectionLost(
  ui: CanvasUI,
  id: string,
  area: Rect,
  state: ConnectionLostState,
  reload: () => void,
) {
  const c = ui.ctx,
    copy = connectionLostCopy(state),
    waiting = !state.update && !state.stopped;
  c.save();
  c.fillStyle = alpha(colors.background, 0.62);
  c.fillRect(area.x, area.y, area.w, area.h);
  c.restore();
  if (ui.phone) area = ui.phone.room(ui, area);
  const w = Math.min(440, area.w - (ui.phone ? 0 : 24)),
    inner = w - 44,
    button = ui.phone ? 54 : rowHeight(ui, 38);
  const h =
    18 +
    32 +
    24 +
    (waiting ? 18 : 6) +
    proseHeight(ui, copy.text, inner, 14) +
    (copy.reload ? button + 14 : 0) +
    18;
  const r = {
    x: Math.round(area.x + (area.w - w) / 2),
    y: Math.round(area.y + Math.max(8, (area.h - h) / 2)),
    w,
    h,
  };
  const tone = state.update ? "primary" : "warning";
  popupPanel(ui, r, { tone: colors[tone] });
  const x = r.x + 22;
  let y = r.y + 18;
  drawIcon(
    ui,
    { x, y: y + 1, w: 24, h: 24 },
    state.update ? "rotate" : "warning",
    colors[tone],
  );
  ui.text(copy.title, x + 34, y, 22, colors.text, inner - 34);
  y += 32;
  ui.text(copy.status, x, y, 16, colors[tone], inner);
  y += 24;
  if (waiting) {
    const bar = { x, y: y + 4, w: inner, h: 4 };
    meter(ui, bar, 0);
    // One light that wanders, a step each second: nothing says how far it is.
    const steps = 5,
      at = state.seconds % (2 * steps - 2),
      step = at < steps ? at : 2 * steps - 2 - at;
    c.fillStyle = colors[tone];
    c.fillRect(bar.x + (step * inner) / steps, bar.y, inner / steps, bar.h);
    y += 18;
  } else y += 6;
  y += prose(ui, copy.text, x, y, inner, 14);
  if (copy.reload) {
    const label = "Load again",
      width = ui.phone
        ? inner
        : Math.min(inner, Math.max(140, textWidth(ui, label, 15) + 40));
    ui.button(
      `${id}-reload`,
      label,
      { x: r.x + r.w - 22 - width, y: y + 14, w: width, h: button },
      reload,
      { variant: state.update || state.stopped ? "primary" : "secondary" },
    );
  }
  return r;
}

/**
 * Covers the whole page while the connection is gone, over every screen and
 * window of the game, and takes the keyboard and the pointer. The picture and
 * the HUD stay to be seen below it. Its own canvas, so that it also shows when
 * the game itself draws nothing.
 */
export function mountConnectionLost(options: {
  /** Read every second. */
  read: () => Omit<ConnectionLostState, "seconds">;
  reload: () => void;
}) {
  const canvas = document.createElement("canvas"),
    since = Date.now();
  canvas.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;z-index:9400;display:block;touch-action:none";
  canvas.tabIndex = 0;
  const before = document.activeElement as HTMLElement | null;
  document.body.appendChild(canvas);
  const ui = new CanvasUI(canvas, undefined, { label: "Connection lost" });
  ui.modal = true;
  ui.frameRevision = () => {
    ui.scale = Math.max(1, entryScale(innerWidth, innerHeight));
    return "";
  };
  let said = "";
  ui.draw = () => {
    const state = {
      ...options.read(),
      // The clock of the page: frames may not run in a hidden tab.
      seconds: Math.max(0, Math.floor((Date.now() - since) / 1000)),
    };
    const { title, text } = connectionLostCopy(state);
    if (said !== title + text) {
      said = title + text;
      canvas.setAttribute("aria-label", `${title}. ${text}`);
    }
    drawConnectionLost(
      ui,
      "connection-lost",
      { x: 0, y: 0, w: ui.width, h: ui.height },
      state,
      options.reload,
    );
  };
  ui.invalidate();
  canvas.focus();
  const tick = setInterval(() => ui.invalidate(), 1000);
  let disposed = false;
  return {
    canvas,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(tick);
      const focused = document.activeElement === canvas;
      ui.dispose();
      canvas.remove();
      if (focused && before?.isConnected) before.focus();
    },
  };
}
