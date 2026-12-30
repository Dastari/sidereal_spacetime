/**
 * The buttons of the skills a player has learned (#471). On foot they take the last three places of
 * the action bar, at the helm they stand above the instruments. The server decides what a press
 * does; the wait shown here only follows the accepted time.
 */
import type { AbilitySeat } from "@sidereal/content/progression";
import { abilityOf } from "@sidereal/sim/abilities";
import { drawIcon } from "./kit/display/icon";
import type { KitIcon } from "./kit/display";
import type { ActionId } from "./input/actions";
import { drawInputHint, hintWords } from "./kit/display/input-hint";
import {
  drawRingTimerArc,
  drawRingTimerLabel,
  formatReadyIn,
  sampleRingTimer,
  type RingTimer,
} from "./kit/display/ring-timer";
import { drawSurface } from "./kit/display/card";
import { alpha, drawText, textWidth } from "./kit/display/text";
import type { BarPlace } from "./bar";
import type { Rect } from "./layout";
import type { AbilityState } from "./skills-window";
import { drawSlot } from "./slot-grid";
import { palette, type CanvasUI } from "./toolkit";

/** The places a learned skill can lie on. Their keys are in the action table. */
export const ABILITY_ACTIONS: Readonly<
  Record<AbilitySeat, readonly ActionId[]>
> = Object.freeze({
  foot: ["skill-1", "skill-2", "skill-3"],
  helm: ["helm-skill-1", "helm-skill-2", "helm-skill-3"],
});
export const ABILITY_ICONS: Readonly<Record<string, KitIcon>> = Object.freeze({
  brace: "shield",
  "cover-me": "users",
  "rally-point": "antenna",
  "triage-field": "heart",
  numb: "stamina",
  "throw-medkit": "medkit",
  "slow-dose": "medkit",
  "jury-rig": "wrench",
  "push-it": "power",
  "emergency-restart": "battery-charging",
  "map-swap": "star-map",
  "throw-line": "link",
  "air-cache": "oxygen",
  "shift-shields": "shield",
  "redline+": "flame",
  "called-shot": "crosshair",
  "break-lock": "scan",
  overcharge: "bolt",
  convoy: "warp",
  "shared-air": "oxygen",
  scoop: "users",
  "vent-arc": "flame",
});

/** The ability on this key, if a learned one lies there. */
export const abilityOnKey = (
  abilities: readonly AbilityState[] | undefined,
  seat: AbilitySeat,
  slot: number,
) => abilities?.find((a) => a.slot === slot && abilityOf(a.id)?.seat === seat);

/** Whole seconds until it can be used again. */
export const abilityWait = (state: AbilityState, now = performance.now()) =>
  Math.max(0, Math.ceil((state.readyAt - now) / 1000));

/** Monotonic timer span for an ability cooldown, or undefined when ready with no recent wait. */
export function abilityTimer(state: AbilityState): RingTimer | undefined {
  if (!(state.readyAt > 0)) return undefined;
  const waitMs = abilityOf(state.id)?.waitMs ?? 0;
  const startedAt =
    state.startedAt !== undefined
      ? state.startedAt
      : waitMs > 0
        ? state.readyAt - waitMs
        : 0;
  return state.readyAt > startedAt
    ? { startedAt, readyAt: state.readyAt }
    : undefined;
}

function abilityWords(
  ui: CanvasUI,
  seat: AbilitySeat,
  slot: number,
  state: AbilityState,
) {
  const action = ABILITY_ACTIONS[seat][slot],
    remainingS = Math.max(0, (state.readyAt - ui.now) / 1000),
    readyIn = remainingS > 0 ? formatReadyIn(remainingS) : "";
  return `${hintWords(ui, action ? { action } : "")}: ${abilityOf(state.id)!.name}${readyIn ? `; ${readyIn}` : state.armed ? "; set in advance" : ""}`;
}
/** One button in the look of the action bar: picture, key, wait. */
export function drawAbilitySlot(
  ui: CanvasUI,
  box: Rect,
  seat: AbilitySeat,
  slot: number,
  state: AbilityState,
  use: ((id: string) => void) | undefined,
  narrow = false,
) {
  const action = ABILITY_ACTIONS[seat][slot],
    key = action ? { action } : "",
    id = `ability-${seat}-${slot}`,
    timerState = sampleRingTimer(ui, id, abilityTimer(state)),
    waiting = timerState.phase === "waiting",
    disabled = !use;
  drawSlot(ui, box, {
    disabled,
    selected: !!state.armed,
    hovered: ui.hover === id,
    focused: ui.focus === id,
    empty: false,
  });
  const side = Math.min(box.w - 8, box.h - (narrow ? 24 : 14), 30);
  drawIcon(
    ui,
    {
      x: box.x + (box.w - side) / 2,
      y: box.y + (box.h - side) / 2 + (narrow ? 8 : 4),
      w: side,
      h: side,
    },
    ABILITY_ICONS[state.id] ?? "star",
    // Faint while it waits, so that the seconds stand out.
    { color: waiting ? alpha(palette.muted, 0.3) : palette.blue },
  );
  drawInputHint(ui, box.x + 4, box.y + 3, key, { size: 16, disabled });
  if (timerState.phase !== "idle") {
    const r = Math.min(box.w, box.h) * 0.44;
    drawRingTimerArc(ui, box.x + box.w / 2, box.y + box.h / 2, r, timerState, {
      width: 2.5,
    });
    if (waiting)
      drawRingTimerLabel(
        ui,
        box.x + box.w / 2,
        box.y + box.h / 2,
        r,
        timerState,
      );
    ui.wake(timerState.wakeMs);
  }
  ui.hits.push({
    id,
    label: abilityWords(ui, seat, slot, state),
    rect: box,
    disabled,
    action: () => use?.(state.id),
  });
}

/** The same as a ring in the bar of a wide screen. */
export function abilityPlace(
  ui: CanvasUI,
  seat: AbilitySeat,
  slot: number,
  state: AbilityState,
  use: ((id: string) => void) | undefined,
): BarPlace {
  const action = ABILITY_ACTIONS[seat][slot];
  const def = abilityOf(state.id);
  return {
    ...{ id: `ability-${seat}-${slot}`, hint: action ? { action } : "" },
    label: abilityWords(ui, seat, slot, state),
    icon: ABILITY_ICONS[state.id] ?? "star",
    on: !!state.armed,
    timer: abilityTimer(state),
    disabled: !use,
    tip: def
      ? {
          title: def.name,
          text: state.armed ? "Set in advance" : undefined,
        }
      : undefined,
    action: () => use?.(state.id),
  };
}
const HELM = { size: 48, gap: 6 } as const;
/** The room of a full row, for who lays out the screen. */
export const HELM_ABILITIES = {
  w: ABILITY_ACTIONS.helm.length * (HELM.size + HELM.gap) - HELM.gap,
  h: HELM.size,
} as const;
const helmSlots = (abilities: readonly AbilityState[] | undefined) =>
  ABILITY_ACTIONS.helm.flatMap((_, slot) => {
    const state = abilityOnKey(abilities, "helm", slot);
    return state ? [{ slot, state }] : [];
  });
/** Whether the helm shows a row of skills. */
export const hasHelmAbilities = (
  abilities: readonly AbilityState[] | undefined,
) => helmSlots(abilities).length > 0;
/** The same for the bar of a wide screen. */
export const helmAbilityPlaces = (
  ui: CanvasUI,
  abilities: readonly AbilityState[] | undefined,
  use: ((id: string) => void) | undefined,
) =>
  helmSlots(abilities).map(({ slot, state }) =>
    abilityPlace(ui, "helm", slot, state, use),
  );
/** The helm abilities in a row from `left`, above `bottom`. Returns their box. */
export function drawHelmAbilities(
  ui: CanvasUI,
  left: number,
  bottom: number,
  abilities: readonly AbilityState[] | undefined,
  use: ((id: string) => void) | undefined,
): Rect | undefined {
  const shown = helmSlots(abilities);
  if (!shown.length) return undefined;
  const { size, gap } = HELM,
    w = shown.length * size + (shown.length - 1) * gap,
    r = { x: left, y: bottom - size, w, h: size };
  shown.forEach(({ slot, state }, i) =>
    drawAbilitySlot(
      ui,
      { x: r.x + i * (size + gap), y: r.y, w: size, h: size },
      "helm",
      slot,
      state,
      use,
    ),
  );
  return r;
}
