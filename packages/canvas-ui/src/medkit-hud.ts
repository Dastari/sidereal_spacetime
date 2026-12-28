/**
 * Medkit use on the HUD (#470): a progress panel while it runs, how it ended, and the wait on the
 * item's own slot. The server decides all of it; times here are local clock moments the client
 * derived from accepted rows (`apps/client/src/medkit-use.ts`), only to draw them moving.
 */
import { CONSUMABLE_EFFECTS } from "@sidereal/content/consumables";
import { itemDefinitionOf } from "@sidereal/content/item-presentation";
import {
  MEDKIT_INTERRUPTIONS,
  type MedkitInterruption,
} from "@sidereal/sim/medkit-use";
import { drawProgress } from "./kit/charts/meters";
import { drawCooldownSweep } from "./kit/display/button";
import { drawShade } from "./kit/display/hud";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export interface MedkitHudState {
  /** The running use, in `performance.now()` milliseconds. */
  use?: { itemId: string; startedAt: number; finishAt: number };
  /** The wait after a heal, in `performance.now()` milliseconds. */
  wait?: { startedAt: number; readyAt: number };
  /** The latest end of a use, shown briefly. */
  result?: { at: number; outcome: string; healed: number };
}

const RESULT_MS = 2600;
export const isMedkit = (definitionId: string) =>
  Object.hasOwn(CONSUMABLE_EFFECTS, definitionId) &&
  CONSUMABLE_EFFECTS[definitionId]?.kind === "heal_self";

/** The name of the medkit in use, from the carried item. */
export function medkitName(
  inventory:
    | {
        medkit?: MedkitHudState;
        items: readonly { id: string; definitionId: string }[];
      }
    | undefined,
) {
  const id = inventory?.medkit?.use?.itemId;
  const item = id && inventory.items.find((i) => i.id === id);
  return (item && itemDefinitionOf(item)?.name) || undefined;
}

/** What the panel shows at `now`, or nothing. */
export function medkitPanel(
  state: MedkitHudState | undefined,
  now = performance.now(),
  name = "Medkit",
) {
  const { use, result } = state ?? {};
  if (use)
    return {
      label: "Using " + name.toLowerCase(),
      meta: "Do not sprint or attack",
      value: Math.max(
        0,
        Math.min(
          1,
          (now - use.startedAt) / Math.max(1, use.finishAt - use.startedAt),
        ),
      ),
      state: "running" as const,
    };
  if (!result || now - result.at >= RESULT_MS) return undefined;
  // Triage Field and Slow Dose took it: nobody is healed at once.
  if (result.outcome === "healed" && !result.healed) return undefined;
  if (result.outcome === "healed" || result.outcome === "treated")
    return {
      label:
        result.outcome === "treated"
          ? `You healed them: +${Math.round(result.healed)}`
          : `Health restored: +${Math.round(result.healed)}`,
      meta: undefined,
      value: 1,
      state: "done" as const,
    };
  const text = Object.hasOwn(MEDKIT_INTERRUPTIONS, result.outcome)
    ? MEDKIT_INTERRUPTIONS[result.outcome as MedkitInterruption]
    : "Medkit stopped";
  return {
    label: text,
    meta: "Medkit kept",
    value: 0,
    state: "stopped" as const,
  };
}

/** Draws in place of the weapon panel: the hands are busy. */
export function drawMedkitHud(
  ui: CanvasUI,
  area: Rect,
  state: MedkitHudState | undefined,
  options: {
    cancel?: () => void;
    pending?: boolean;
    name?: string;
    /** Over the rings of the bar it stands without a frame. */
    open?: boolean;
  } = {},
) {
  const panel = medkitPanel(state, undefined, options.name);
  if (!panel) return false;
  const h = panel.state === "done" ? 50 : 72;
  const r = { ...area, y: area.y + area.h - h, h };
  if (options.open) drawShade(ui, r, 0.7);
  else ui.panel(r, true);
  const button = panel.state === "running" && options.cancel ? 78 : 0;
  const inner = {
    x: r.x + 14,
    y: r.y + 11,
    w: r.w - 28 - (button && button + 8),
    h: r.h,
  };
  if (panel.state === "stopped") {
    ui.text(panel.label, inner.x, inner.y + 2, 16, palette.gold, inner.w);
    ui.text(panel.meta, inner.x, inner.y + 26, 14, palette.muted, inner.w);
  } else drawProgress(ui, inner, { ...panel, state: panel.state });
  if (button)
    ui.button(
      "medkit-cancel",
      "Cancel",
      { x: r.x + r.w - button - 10, y: r.y + 14, w: button, h: 44 },
      () => options.cancel?.(),
      { disabled: options.pending },
    );
  // The bar moves; a finished result only has to leave on time.
  ui.wake(state?.use ? 33 : 100);
  return true;
}

/** Sweep and seconds over a slot holding a medkit. Returns the words for its label. */
export function drawMedkitSlot(
  ui: CanvasUI,
  box: Rect,
  definitionId: string,
  state: MedkitHudState | undefined,
  now = performance.now(),
): string | undefined {
  if (!state || !isMedkit(definitionId)) return undefined;
  const { use, wait } = state;
  const until = use?.finishAt ?? wait?.readyAt ?? 0;
  const from = use?.startedAt ?? wait?.startedAt ?? 0;
  const remaining = (until - now) / 1000;
  if (!(remaining > 0)) return undefined;
  drawCooldownSweep(ui, box, remaining, (until - from) / 1000);
  ui.wake(100);
  return use ? "in use" : `ready in ${Math.ceil(remaining)} seconds`;
}
