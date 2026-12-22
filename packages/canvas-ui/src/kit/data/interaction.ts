import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";

export type Hit = CanvasUI["hits"][number];

/** Follows the player's system setting unless the host passes its own. */
export const prefersReducedMotion = () =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

export const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, value));

/** The gamepad sends `code` only, so match both. */
export const isSpace = (e: CanvasKey) => e.code === "Space" || e.key === " ";
export const isEnter = (e: CanvasKey) => e.key === "Enter";

/** Typing belongs to a control only while the interface owns the keyboard.
 * Otherwise a clicked row in a HUD panel would swallow movement keys. */
export const ownsKeyboard = (ui: CanvasUI) => ui.keyboard || ui.modal;

export const touching = (ui: CanvasUI) => ui.pointerType === "touch";
/** Comfortable control size for the pointer in use. */
export const targetSize = (ui: CanvasUI, mouse: number) =>
  touching(ui) ? Math.max(44, mouse) : mouse;

const pressed = new WeakMap<CanvasUI, string>();
export const isPressed = (ui: CanvasUI, id: string) => pressed.get(ui) === id;

/** Register a control that paints itself, and track its pressed state. */
export function pushControl(ui: CanvasUI, hit: Hit) {
  const { press, cancel, drop } = hit;
  hit.press = () => {
    pressed.set(ui, hit.id);
    press?.();
  };
  hit.cancel = () => {
    pressed.delete(ui);
    cancel?.();
  };
  if (drop)
    hit.drop = (x, y) => {
      pressed.delete(ui);
      drop(x, y);
    };
  ui.hits.push(hit);
  return hit;
}

/** A keyboard stop that a pointer cannot land on. It must have some area,
 * because clipping drops controls without any, but no pointer reports such a
 * position. */
export const keyboardOnly = (r: Rect): Rect => ({
  x: r.x + Math.min(0.3713579, r.w / 2),
  y: r.y + Math.min(0.3713579, r.h / 2),
  w: 1e-7,
  h: 1e-7,
});
