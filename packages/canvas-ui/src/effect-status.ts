/**
 * What is at work on the player: one plate for each effect, with the time left. The server decides
 * all of it; times are local clock moments derived from accepted rows
 * (`apps/client/src/item-effects.ts`).
 */
import type { ItemEffect, UniqueEffect } from "@sidereal/content/item-effects";
import type { SubstancePhase } from "@sidereal/sim/contraband";
import { drawPlate } from "./kit/display/hud";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import { drawText, textWidth, nameText } from "./kit/display/text";
import { palette, type CanvasUI } from "./toolkit";

export interface EffectStatus {
  effect: ItemEffect | SubstancePhase;
  /** What it is called, when that is not the name of the effect. */
  name?: string;
  /** In `performance.now()` milliseconds. */
  startedAt: number;
  endsAt: number;
  /** What a shield can still take. */
  shieldLeft?: number;
}
/** A discharge around somebody is seen in the world; what it does to the player is a stun. */
type Shown = Exclude<EffectStatus["effect"], UniqueEffect>;
const LOOK: Record<Shown, { icon: KitIcon; color: string; name: string }> = {
  burning: { icon: "flame", color: palette.red, name: "Burning" },
  knockout: { icon: "bolt", color: palette.gold, name: "Stunned" },
  shield: { icon: "shield", color: palette.blue, name: "Shield" },
  boost: { icon: "trend-up", color: palette.green, name: "Boost" },
  comedown: { icon: "trend-down", color: palette.gold, name: "Comedown" },
};
const HEIGHT = 32,
  GAP = 5;

/** The effects at work at `now`, the one that ends first on top. */
export const effectsNow = (
  effects: readonly EffectStatus[] | undefined,
  now = performance.now(),
) =>
  (effects ?? [])
    .filter(
      (e): e is EffectStatus & { effect: Shown } =>
        e.endsAt > now && Object.hasOwn(LOOK, e.effect),
    )
    .sort((a, b) => a.endsAt - b.endsAt);

export function effectLine(
  e: EffectStatus & { effect: Shown },
  now = performance.now(),
) {
  const left = Math.max(0, (e.endsAt - now) / 1000);
  return {
    label:
      e.effect === "shield" && e.shieldLeft
        ? `${LOOK.shield.name} ${Math.ceil(e.shieldLeft)}`
        : (e.name ?? LOOK[e.effect].name),
    time:
      left < 60
        ? left.toFixed(1) + " s"
        : `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}`,
    share: Math.min(1, (left * 1000) / Math.max(1, e.endsAt - e.startedAt)),
  };
}

/** Draws upward from `bottom`, and in another column where it would pass `top`. Returns the top of
 * what it drew. */
export function drawEffectStatus(
  ui: CanvasUI,
  x: number,
  bottom: number,
  effects: readonly EffectStatus[] | undefined,
  now = performance.now(),
  top = 0,
) {
  const list = effectsNow(effects, now);
  let y = bottom,
    highest = bottom,
    widest = 0;
  for (const e of list.reverse()) {
    const { icon, color } = LOOK[e.effect],
      { label, time, share } = effectLine(e, now),
      // The widest time, so that the plate does not change its width as it counts.
      wide = textWidth(ui, "00.0 s", 14),
      w = 36 + textWidth(ui, nameText(label), 15) + 14 + wide + 12;
    if (y - HEIGHT - GAP < top) {
      x += widest + GAP;
      y = bottom;
      widest = 0;
    }
    y -= HEIGHT + GAP;
    highest = Math.min(highest, y);
    widest = Math.max(widest, w);
    drawPlate(ui, { x, y, w, h: HEIGHT }, { accent: color, passive: true });
    drawIcon(ui, { x: x + 10, y: y + 6, w: 18, h: 18 }, icon, { color });
    drawText(ui, label, x + 36, y + 6, { name: true, size: 15 });
    drawText(ui, time, x + w - 12, y + 7, {
      size: 14,
      color: palette.muted,
      align: "right",
    });
    ui.ctx.fillStyle = color;
    ui.ctx.fillRect(x + 6, y + HEIGHT - 4, (w - 12) * share, 2);
  }
  if (list.length) ui.wake(50);
  return highest;
}
